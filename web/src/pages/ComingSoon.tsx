import { Link } from "react-router";
import { Bot, CalendarDays, FileText, Mail, MessageCircle, Wallet, type LucideIcon } from "lucide-react";
import { Button, Card, PageHeader } from "@/components/ui";

const SECTIONS: Record<string, { title: string; icon: LucideIcon; phase: number; intro: string; features: string[]; needs: string; safeguards: string }> = {
  assistant: {
    title: "AI Assistant", icon: Bot, phase: 3,
    intro: "Ask Claude about your businesses in plain English and get answers grounded in your own records.",
    features: ["Questions like \"Which business has the highest expenses?\" answered from verified data", "Daily to-do lists, reports and document drafts", "Explains its reasoning and separates facts from assumptions", "Uses only tools you've authorised, each checked on the server"],
    needs: "An Anthropic API key (Integrations). The daily briefing on the Overview already works once it's set.",
    safeguards: "Emails, documents and messages are treated as untrusted data, never as instructions. Claude can't grant itself permissions or act without your approval.",
  },
  emails: {
    title: "Emails", icon: Mail, phase: 2,
    intro: "All your inboxes in one place, with Claude summarising, triaging and drafting replies.",
    features: ["Unified and per-account inboxes across Gmail, Workspace, Outlook and Microsoft 365", "Urgent, invoice, lead, complaint and phishing detection", "AI-drafted replies saved as drafts for you to edit and approve", "Search across every connected account"],
    needs: "A Google and/or Microsoft OAuth app (see Integrations for exact steps).",
    safeguards: "Read-only access first. Sending needs a separate permission and your approval on every email.",
  },
  whatsapp: {
    title: "WhatsApp", icon: MessageCircle, phase: 4,
    intro: "Customer conversations from the official WhatsApp Business Platform, with replies drafted for your approval.",
    features: ["Unread, pending and urgent conversations", "Suggested replies in your business's tone", "Approve and send, edit, regenerate, reject or mark urgent", "Respects consent and the 24-hour messaging window"],
    needs: "A verified Meta Business account, a WhatsApp Cloud API number and a public HTTPS webhook.",
    safeguards: "Claude never sends a WhatsApp message without you pressing Approve and send.",
  },
  finances: {
    title: "Finances", icon: Wallet, phase: 5,
    intro: "A clear picture of income, spending, invoices and cash flow across every business.",
    features: ["Revenue, expenses, profit, receivables and payables", "Filters by business, month, quarter, financial year or custom range", "CSV and bank statement import, receipts and invoice attachments", "Unusual transaction flagging and expense categorisation"],
    needs: "Nothing external for CSV import. Bank feeds need an FCA-authorised Open Banking provider.",
    safeguards: "Read-only. The app never initiates payments, transfers or refunds, and never presents estimates as actual figures.",
  },
  calendar: {
    title: "Calendar", icon: CalendarDays, phase: 6,
    intro: "Daily, weekly and monthly schedules with Google and Outlook calendars.",
    features: ["Combined view of every connected calendar", "Deadlines spotted in emails and messages, suggested as events", "Reminders tied to tasks"],
    needs: "The same Google / Microsoft OAuth apps as email, with calendar scopes.",
    safeguards: "Claude suggests events; it never creates or changes an appointment without your approval.",
  },
  documents: {
    title: "Documents", icon: FileText, phase: 6,
    intro: "A private library for invoices, contracts, receipts, policies and reports, per business.",
    features: ["Upload, tag and search documents", "Claude summarises and extracts key terms and dates", "Attach receipts and invoices to transactions"],
    needs: "Private object storage (e.g. S3 with encryption and no public access).",
    safeguards: "Files are private by default, virus-scanned on upload, and deletion requires confirmation.",
  },
};

export function ComingSoonPage({ section }: { section: keyof typeof SECTIONS }) {
  const s = SECTIONS[section]!;
  return (
    <>
      <PageHeader title={s.title} description={`Arrives in Phase ${s.phase}. Here's what it will do and what it needs.`} />
      <Card className="p-6 sm:p-8">
        <div className="flex max-w-2xl flex-col gap-6">
          <div className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent"><s.icon className="size-5" /></div>
          <p className="text-[15px] leading-relaxed">{s.intro}</p>
          <ul className="space-y-2 text-sm text-muted">{s.features.map((f) => <li key={f} className="flex gap-2"><span className="text-accent">•</span>{f}</li>)}</ul>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg bg-surface-2 p-4"><p className="text-xs font-medium uppercase tracking-wide text-muted">What it needs</p><p className="mt-1.5 text-[13px]">{s.needs}</p></div>
            <div className="rounded-lg bg-surface-2 p-4"><p className="text-xs font-medium uppercase tracking-wide text-muted">Safeguards</p><p className="mt-1.5 text-[13px]">{s.safeguards}</p></div>
          </div>
          <div><Link to="/integrations"><Button variant="secondary">See integration setup</Button></Link></div>
        </div>
      </Card>
    </>
  );
}
