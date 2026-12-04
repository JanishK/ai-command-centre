import { prisma } from "../../lib/prisma.js";

const DAY = 86_400_000;

/** Invoices past their due date that are still unpaid become OVERDUE. Runs before reads. */
export async function refreshOverdue(businessIds: string[]) {
  const due = await prisma.invoice.findMany({ where: { businessId: { in: businessIds }, status: "SENT", dueAt: { lt: new Date() } }, select: { id: true, businessId: true, direction: true, number: true, counterparty: true } });
  if (!due.length) return;
  // Only rows this call actually moved get a notification, so concurrent reads don't notify twice.
  const moved = (await Promise.all(due.map(async (inv) => ((await prisma.invoice.updateMany({ where: { id: inv.id, status: "SENT" }, data: { status: "OVERDUE" } })).count ? inv : null)))).filter((x) => x !== null);
  for (const inv of moved) {
    const admins = await prisma.membership.findMany({ where: { businessId: inv.businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
    await prisma.notification.createMany({
      data: admins.map((a) => ({
        userId: a.userId, businessId: inv.businessId, type: "INVOICE_OVERDUE" as const,
        title: inv.direction === "RECEIVABLE" ? `Invoice ${inv.number} to ${inv.counterparty} is overdue` : `Bill ${inv.number} from ${inv.counterparty} is past due`,
        link: `/finances?tab=invoices`,
      })),
    });
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/**
 * Flags expenses that are far above what this business usually pays in the same
 * category (or to the same counterparty). A simple, explainable rule: at least
 * 3x the median of the previous 180 days, with at least 3 earlier payments to
 * compare and at least £100. Owners and admins get a notification.
 */
export async function checkUnusual(businessId: string, txIds: string[]) {
  if (!txIds.length) return 0;
  const txs = await prisma.transaction.findMany({ where: { id: { in: txIds }, businessId, type: "EXPENSE", flagged: false } });
  let flagged = 0;
  for (const t of txs) {
    if (t.amountMinor < 100_00) continue;
    const peers = await prisma.transaction.findMany({
      where: {
        businessId, type: "EXPENSE", id: { not: t.id }, flagged: false, currency: t.currency,
        occurredAt: { gte: new Date(t.occurredAt.getTime() - 180 * DAY), lt: t.occurredAt },
        OR: [...(t.categoryId ? [{ categoryId: t.categoryId }] : []), ...(t.counterparty ? [{ counterparty: t.counterparty }] : [])],
      },
      select: { amountMinor: true }, take: 200,
    });
    if (peers.length < 3) continue;
    const med = median(peers.map((p) => p.amountMinor));
    if (med <= 0 || t.amountMinor < med * 3) continue;
    const reason = `About ${Math.round(t.amountMinor / med)}x the usual amount for this ${t.categoryId ? "category" : "payee"}`;
    await prisma.transaction.update({ where: { id: t.id }, data: { flagged: true, flagReason: reason } });
    const admins = await prisma.membership.findMany({ where: { businessId, role: { in: ["OWNER", "ADMIN"] } }, select: { userId: true } });
    await prisma.notification.createMany({
      data: admins.map((a) => ({ userId: a.userId, businessId, type: "UNUSUAL_TRANSACTION" as const, title: `Unusual payment: ${t.description.slice(0, 80)}`, body: reason, link: `/finances?tab=transactions&flagged=1` })),
    });
    flagged++;
  }
  return flagged;
}

export interface ReportRange { from: Date; to: Date }

/** Monthly income/expense, spending by category, and top payees, computed from stored rows only. */
export async function buildReport(businessIds: string[], range: ReportRange) {
  const where = { businessId: { in: businessIds }, occurredAt: { gte: range.from, lt: range.to } };
  const [monthly, byCategory, byCounterparty, totals, uncategorised, currencies] = await Promise.all([
    prisma.$queryRaw<{ month: Date; currency: string; type: "INCOME" | "EXPENSE"; total: bigint; n: bigint }[]>`
      SELECT date_trunc('month', "occurredAt") AS month, currency, type, SUM("amountMinor")::bigint AS total, COUNT(*)::bigint AS n
      FROM "Transaction" WHERE "businessId" = ANY(${businessIds}) AND "occurredAt" >= ${range.from} AND "occurredAt" < ${range.to}
      GROUP BY 1, 2, 3 ORDER BY 1`,
    prisma.transaction.groupBy({ by: ["categoryId", "currency"], where: { ...where, type: "EXPENSE" }, _sum: { amountMinor: true }, _count: true }),
    prisma.transaction.groupBy({ by: ["counterparty", "currency"], where: { ...where, type: "EXPENSE", counterparty: { not: null } }, _sum: { amountMinor: true }, _count: true, orderBy: { _sum: { amountMinor: "desc" } }, take: 10 }),
    prisma.transaction.groupBy({ by: ["type", "currency"], where, _sum: { amountMinor: true }, _count: true }),
    prisma.transaction.count({ where: { ...where, type: "EXPENSE", categoryId: null } }),
    prisma.business.findMany({ where: { id: { in: businessIds } }, select: { currency: true } }),
  ]);
  const cats = await prisma.expenseCategory.findMany({ where: { id: { in: byCategory.map((c) => c.categoryId).filter((x): x is string => !!x) } }, select: { id: true, name: true, taxDeductible: true } });
  const catName = new Map(cats.map((c) => [c.id, c]));

  const months = new Map<string, { month: string; currency: string; income: number; expense: number }>();
  for (const r of monthly) {
    const key = `${r.month.toISOString().slice(0, 7)}|${r.currency}`;
    const m = months.get(key) ?? { month: r.month.toISOString().slice(0, 7), currency: r.currency, income: 0, expense: 0 };
    m[r.type === "INCOME" ? "income" : "expense"] += Number(r.total);
    months.set(key, m);
  }
  const byCur = new Map<string, { currency: string; income: number; expense: number; count: number }>();
  for (const t of totals) {
    const c = byCur.get(t.currency) ?? { currency: t.currency, income: 0, expense: 0, count: 0 };
    c[t.type === "INCOME" ? "income" : "expense"] += t._sum.amountMinor ?? 0;
    c.count += t._count;
    byCur.set(t.currency, c);
  }
  return {
    range: { from: range.from, to: range.to },
    totals: [...byCur.values()].map((c) => ({ ...c, net: c.income - c.expense })),
    monthly: [...months.values()].map((m) => ({ ...m, net: m.income - m.expense })),
    byCategory: byCategory
      .map((c) => ({ categoryId: c.categoryId, name: c.categoryId ? catName.get(c.categoryId)?.name ?? "Deleted category" : "Uncategorised", taxDeductible: c.categoryId ? catName.get(c.categoryId)?.taxDeductible ?? false : false, currency: c.currency, total: c._sum.amountMinor ?? 0, count: c._count }))
      .sort((a, b) => b.total - a.total),
    topPayees: byCounterparty.map((c) => ({ counterparty: c.counterparty!, currency: c.currency, total: c._sum.amountMinor ?? 0, count: c._count })),
    uncategorisedCount: uncategorised,
    mixedCurrencies: new Set(currencies.map((c) => c.currency)).size > 1,
  };
}
