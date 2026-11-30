import { prisma } from "../../lib/prisma.js";
import { notFound } from "../../lib/errors.js";

/** Resolves which businesses the caller may see, optionally narrowed to one. */
export async function scopedBusinessIds(userId: string, businessId?: string, opts: { aiOnly?: boolean } = {}) {
  const memberships = await prisma.membership.findMany({
    where: { userId, business: { archivedAt: null, ...(opts.aiOnly ? { aiAccessEnabled: true } : {}) } },
    select: { businessId: true },
  });
  const ids = memberships.map((m) => m.businessId);
  if (businessId && businessId !== "all") {
    if (!ids.includes(businessId)) throw notFound("Business not found");
    return [businessId];
  }
  return ids;
}

const monthStart = (d: Date, offset = 0) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));

/**
 * Builds the overview from verified records only. Every figure is computed
 * from rows in the database; nothing is estimated. Widgets whose data source
 * isn't connected report `connected: false` instead of a number.
 */
export async function buildOverview(userId: string, businessIds: string[]) {
  const now = new Date();
  const thisMonth = monthStart(now);
  const nextMonth = monthStart(now, 1);
  const sixMonthsAgo = monthStart(now, -5);
  const in14Days = new Date(now.getTime() + 14 * 86_400_000);
  const where = { businessId: { in: businessIds } };

  const [
    businesses, monthTotals, allTimeIncome, receivable, payableUpcoming, overdue, openTasks, dueToday,
    upcomingEvents, unreadNotifications, recentNotifications, series, byBusiness, emailIntegrations, waIntegrations,
    pendingApprovals, unreadEmail, importantEmail, waPending, txCount,
  ] = await Promise.all([
    prisma.business.findMany({ where: { id: { in: businessIds } }, select: { id: true, name: true, brandColor: true, isDemo: true, currency: true } }),
    prisma.transaction.groupBy({ by: ["type"], where: { ...where, occurredAt: { gte: thisMonth, lt: nextMonth } }, _sum: { amountMinor: true } }),
    prisma.transaction.aggregate({ where: { ...where, type: "INCOME" }, _sum: { amountMinor: true } }),
    prisma.invoice.aggregate({ where: { ...where, direction: "RECEIVABLE", status: { in: ["SENT", "OVERDUE"] } }, _sum: { amountMinor: true }, _count: true }),
    prisma.invoice.findMany({
      where: { ...where, direction: "PAYABLE", status: { in: ["SENT", "OVERDUE"] }, dueAt: { lte: in14Days } },
      orderBy: { dueAt: "asc" }, take: 6,
      select: { id: true, number: true, counterparty: true, amountMinor: true, currency: true, dueAt: true, status: true, business: { select: { name: true, isDemo: true } } },
    }),
    prisma.invoice.count({ where: { ...where, status: { in: ["SENT", "OVERDUE"] }, dueAt: { lt: now } } }),
    prisma.task.findMany({
      where: { ...where, status: { not: "DONE" } },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { priority: "desc" }], take: 8,
      select: { id: true, title: true, priority: true, status: true, dueAt: true, businessId: true, business: { select: { name: true, brandColor: true, isDemo: true } } },
    }),
    prisma.task.count({ where: { ...where, status: { not: "DONE" }, dueAt: { lt: new Date(now.getTime() + 86_400_000) } } }),
    prisma.calendarEvent.findMany({
      where: { ...where, startsAt: { gte: now } }, orderBy: { startsAt: "asc" }, take: 5,
      select: { id: true, title: true, startsAt: true, endsAt: true, location: true, business: { select: { name: true, isDemo: true } } },
    }),
    prisma.notification.count({ where: { userId, readAt: null } }),
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, type: true, title: true, body: true, link: true, readAt: true, createdAt: true } }),
    prisma.$queryRaw<{ month: Date; type: "INCOME" | "EXPENSE"; total: bigint }[]>`
      SELECT date_trunc('month', "occurredAt") AS month, "type", SUM("amountMinor")::bigint AS total
      FROM "Transaction"
      WHERE "businessId" = ANY(${businessIds}) AND "occurredAt" >= ${sixMonthsAgo}
      GROUP BY 1, 2 ORDER BY 1`,
    prisma.transaction.groupBy({ by: ["businessId", "type"], where: { ...where, occurredAt: { gte: thisMonth, lt: nextMonth } }, _sum: { amountMinor: true } }),
    prisma.emailAccount.count({ where: { ...where, integration: { status: "CONNECTED" } } }),
    prisma.whatsAppNumber.count({ where: { ...where, integration: { status: "CONNECTED" } } }),
    prisma.pendingApproval.count({ where: { ...where, status: "PENDING" } }),
    prisma.emailThread.count({ where: { ...where, isUnread: true, isArchived: false, folder: "INBOX" } }),
    prisma.emailThread.count({ where: { ...where, isImportant: true, isUnread: true } }),
    prisma.whatsAppConversation.count({ where: { ...where, unreadCount: { gt: 0 } } }),
    prisma.transaction.count({ where }),
  ]);
  const attentionEmails = emailIntegrations > 0
    ? await prisma.emailThread.findMany({
        where: { ...where, isArchived: false, folder: "INBOX", OR: [{ needsReply: true }, { isImportant: true, isUnread: true }], NOT: { category: { in: ["SPAM", "PHISHING_SUSPECTED"] } } },
        orderBy: { lastMessageAt: "desc" }, take: 5,
        select: { id: true, subject: true, participants: true, lastMessageAt: true, category: true, isUnread: true, business: { select: { name: true, isDemo: true } } },
      })
    : [];
  const needsReplyCount = emailIntegrations > 0 ? await prisma.emailThread.count({ where: { ...where, needsReply: true, isArchived: false } }) : 0;

  const sum = (type: "INCOME" | "EXPENSE") => monthTotals.find((t) => t.type === type)?._sum.amountMinor ?? 0;
  const months = Array.from({ length: 6 }, (_, i) => monthStart(now, i - 5));
  const cashflow = months.map((m) => {
    const pick = (type: string) => Number(series.find((s) => s.type === type && new Date(s.month).getTime() === m.getTime())?.total ?? 0);
    const income = pick("INCOME");
    const expense = pick("EXPENSE");
    return { month: m.toISOString().slice(0, 7), incomeMinor: income, expenseMinor: expense, netMinor: income - expense };
  });
  const revenueByBusiness = businesses.map((b) => ({
    businessId: b.id, name: b.name, color: b.brandColor, isDemo: b.isDemo,
    incomeMinor: byBusiness.find((x) => x.businessId === b.id && x.type === "INCOME")?._sum.amountMinor ?? 0,
    expenseMinor: byBusiness.find((x) => x.businessId === b.id && x.type === "EXPENSE")?._sum.amountMinor ?? 0,
  }));
  const currencies = [...new Set(businesses.map((b) => b.currency))];

  return {
    generatedAt: now,
    containsDemoData: businesses.some((b) => b.isDemo),
    // Totals across businesses are only meaningful in a single currency.
    currency: currencies.length === 1 ? currencies[0] : null,
    mixedCurrencies: currencies.length > 1,
    hasFinancialData: txCount > 0,
    businesses: { count: businesses.length, list: businesses },
    finance: {
      monthIncomeMinor: sum("INCOME"),
      monthExpenseMinor: sum("EXPENSE"),
      monthNetMinor: sum("INCOME") - sum("EXPENSE"),
      totalRecordedIncomeMinor: allTimeIncome._sum.amountMinor ?? 0,
      outstandingReceivableMinor: receivable._sum.amountMinor ?? 0,
      outstandingReceivableCount: receivable._count,
      overdueInvoiceCount: overdue,
      upcomingPayments: payableUpcoming,
      cashflow,
      revenueByBusiness,
    },
    tasks: { open: openTasks, dueTodayOrOverdue: dueToday },
    calendar: { upcoming: upcomingEvents, connected: false },
    email: emailIntegrations > 0 ? { connected: true, unread: unreadEmail, important: importantEmail, needsReply: needsReplyCount, attention: attentionEmails } : { connected: false },
    whatsapp: waIntegrations > 0 ? { connected: true, pending: waPending, needsReply: await prisma.whatsAppConversation.count({ where: { ...where, needsReply: true } }) } : { connected: false },
    approvals: { pending: pendingApprovals },
    notifications: { unread: unreadNotifications, recent: recentNotifications },
  };
}
