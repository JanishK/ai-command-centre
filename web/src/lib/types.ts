export type Role = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";
export interface User { id: string; email: string; name: string; mfaEnabled: boolean; createdAt: string }
export interface Business {
  id: string; name: string; legalName: string | null; registrationNumber: string | null; vatNumber: string | null;
  industry: string | null; country: string; currency: string; brandColor: string; logoUrl: string | null;
  contactEmail: string | null; contactPhone: string | null; website: string | null; addressLine1: string | null;
  addressLine2: string | null; city: string | null; postcode: string | null; financialYearStartMonth: number;
  notes: string | null; isDemo: boolean; aiAccessEnabled: boolean; createdAt: string; updatedAt: string; role: Role;
  _count?: { tasks: number; memberships: number };
}
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";
export type TaskStatus = "TODO" | "IN_PROGRESS" | "DONE";
export interface Task {
  id: string; title: string; description: string | null; priority: Priority; status: TaskStatus; dueAt: string | null;
  completedAt: string | null; source: string; businessId: string; business: { name: string; brandColor: string; isDemo: boolean };
}
export interface Notification { id: string; type: string; title: string; body: string | null; link: string | null; readAt: string | null; createdAt: string; business?: { name: string; isDemo: boolean } | null }
export interface Overview {
  generatedAt: string; containsDemoData: boolean; currency: string | null; mixedCurrencies: boolean; hasFinancialData: boolean;
  businesses: { count: number; list: { id: string; name: string; brandColor: string; isDemo: boolean; currency: string }[] };
  finance: {
    monthIncomeMinor: number; monthExpenseMinor: number; monthNetMinor: number; totalRecordedIncomeMinor: number;
    outstandingReceivableMinor: number; outstandingReceivableCount: number; overdueInvoiceCount: number;
    upcomingPayments: { id: string; number: string; counterparty: string; amountMinor: number; currency: string; dueAt: string; status: string; business: { name: string; isDemo: boolean } }[];
    cashflow: { month: string; incomeMinor: number; expenseMinor: number; netMinor: number }[];
    revenueByBusiness: { businessId: string; name: string; color: string; isDemo: boolean; incomeMinor: number; expenseMinor: number }[];
  };
  tasks: { open: (Omit<Task, "description" | "completedAt" | "source">)[]; dueTodayOrOverdue: number };
  calendar: { upcoming: { id: string; title: string; startsAt: string; endsAt: string; location: string | null; business: { name: string; isDemo: boolean } }[]; connected: boolean };
  email: { connected: false } | { connected: true; unread: number; important: number; needsReply: number; attention: { id: string; subject: string; participants: string; lastMessageAt: string; category: string; isUnread: boolean; business: { name: string; isDemo: boolean } }[] };
  whatsapp: { connected: false } | { connected: true; pending: number; needsReply: number };
  approvals: { pending: number };
  notifications: { unread: number; recent: Notification[] };
}

export type EmailProvider = "GOOGLE" | "MICROSOFT" | "DEMO" | "IMAP";
export interface EmailAccount {
  id: string; address: string; provider: EmailProvider; canSend: boolean; canReadCalendar: boolean; calendarSyncedAt: string | null; calendarError: string | null; lastSyncAt: string | null; syncError: string | null; businessId: string;
  business: { name: string; brandColor: string; isDemo: boolean }; integration: { status: string; scopes: string }; _count: { threads: number };
}
export interface PhishingSignals { score: number; reasons: string[] }
export interface EmailThreadSummary {
  id: string; subject: string; snippet: string | null; category: string; isImportant: boolean; isUnread: boolean; needsReply: boolean; folder: string; isArchived: boolean;
  participants: string; lastMessageAt: string; aiSummary: string | null; injectionSuspected: boolean; phishingSignals: PhishingSignals | null; businessId: string;
  emailAccount: { id: string; address: string; provider: EmailProvider }; business: { name: string; brandColor: string; isDemo: boolean }; _count: { messages: number };
}
export interface EmailAnalysis {
  summary: string; category: string; isUrgent: boolean; needsReply: boolean; senderImportance: "low" | "normal" | "high"; senderDescription: string;
  phishingRisk: "none" | "low" | "medium" | "high"; phishingReasons: string[]; injectionAttempt: boolean; actionItems: string[];
  deadlines: { description: string; date: string; quote: string }[]; isPaymentRequest: boolean; isOpportunity: boolean;
}
export interface EmailMessage { id: string; direction: "INBOUND" | "OUTBOUND"; fromName: string | null; fromAddress: string | null; toAddresses: string | null; ccAddresses: string | null; subject: string | null; bodyText: string; sentAt: string }
export interface EmailThreadDetail extends Omit<EmailThreadSummary, "_count" | "emailAccount"> {
  aiAnalysis: EmailAnalysis | null; aiAnalysedAt: string | null; messages: EmailMessage[];
  emailAccount: { id: string; address: string; provider: EmailProvider; canSend: boolean };
}
export interface EmailDraftPayload { emailAccountId: string; to: string[]; cc: string[]; subject: string; body: string; assumptions?: string[] }
export interface Approval {
  id: string; businessId: string; action: string; status: string; isUrgent: boolean; createdAt: string; failureReason: string | null; providerDraftId: string | null;
  emailThreadId: string | null; effective: EmailDraftPayload | null; editedPayload: unknown;
  business?: { name: string; brandColor: string; isDemo: boolean };
  thread?: { id: string; subject: string; emailAccount: { address: string; provider: EmailProvider; canSend: boolean } } | null;
  aiResponse?: { model: string; createdAt: string } | null;
}

// ── Finances (Phase 5) ──
type BizRef = { name: string; brandColor: string; isDemo: boolean };
export interface Transaction {
  id: string; type: "INCOME" | "EXPENSE"; amountMinor: number; currency: string; description: string; counterparty: string | null; occurredAt: string;
  source: "MANUAL" | "CSV_IMPORT" | "BANK_FEED" | "DEMO"; notes: string | null; flagged: boolean; flagReason: string | null; categoryId: string | null;
  importBatchId: string | null; businessId: string; createdAt: string; category: { id: string; name: string } | null; business: BizRef;
}
export interface Category { id: string; name: string; taxDeductible: boolean; _count: { transactions: number } }
export interface Invoice {
  id: string; direction: "RECEIVABLE" | "PAYABLE"; number: string; counterparty: string; amountMinor: number; currency: string; issuedAt: string; dueAt: string;
  paidAt: string | null; status: "DRAFT" | "SENT" | "PAID" | "OVERDUE" | "VOID"; notes: string | null; businessId: string; createdAt: string; business: BizRef;
}
export interface ImportBatch { id: string; fileName: string; rowCount: number; importedCount: number; duplicateCount: number; createdAt: string; undoneAt: string | null }
export interface ImportMapping { date?: number; description?: number; amount?: number; moneyOut?: number; moneyIn?: number; counterparty?: number; dateFormat: "DMY" | "MDY" | "YMD"; invertAmount: boolean }
export interface ImportPreview {
  header: string[]; mapping: ImportMapping; needsMapping: boolean; sampleRows: string[][];
  stats: { rows: number; valid: number; errors: number; duplicates: number; newRows: number; moneyIn: number; moneyOut: number };
  preview: { line: number; occurredAt: string | null; description: string; counterparty: string | null; amountMinor: number | null; error: string | null; duplicate: boolean }[];
  errors: { line: number; error: string }[];
}
type CurTotal = { currency: string; total: number; count: number; status: string };
export interface FinanceReport {
  range: { from: string; to: string };
  totals: { currency: string; income: number; expense: number; net: number; count: number }[];
  monthly: { month: string; currency: string; income: number; expense: number; net: number }[];
  byCategory: { categoryId: string | null; name: string; taxDeductible: boolean; currency: string; total: number; count: number }[];
  topPayees: { counterparty: string; currency: string; total: number; count: number }[];
  uncategorisedCount: number; mixedCurrencies: boolean; flaggedCount: number; receivable: CurTotal[]; payable: CurTotal[]; businessCount: number;
}
export interface CategorySuggestion { transactionId: string; description: string; amountMinor: number; currency: string; categoryId: string; categoryName: string; confidence: "high" | "medium" | "low" }

// ── Calendar & documents (Phase 6) ──
export interface CalendarEvent {
  id: string; title: string; description: string | null; location: string | null; startsAt: string; endsAt: string; allDay: boolean; isImportant: boolean;
  provider: string | null; htmlLink: string | null; emailAccountId: string | null; businessId: string; createdAt: string;
  business: { name: string; brandColor: string; isDemo: boolean }; emailAccount: { address: string } | null;
}
export interface ConnectedCalendar { id: string; address: string; provider: string; calendarSyncedAt: string | null; calendarError: string | null; businessId: string }
export type DocumentKind = "INVOICE" | "CONTRACT" | "RECEIPT" | "AGREEMENT" | "REPORT" | "POLICY" | "CORRESPONDENCE" | "OTHER";
export interface DocumentItem {
  id: string; kind: DocumentKind; title: string; originalName: string; mimeType: string; sizeBytes: number; notes: string | null; createdAt: string; deletedAt: string | null;
  aiSummarisedAt: string | null; businessId: string; business: { name: string; brandColor: string; isDemo: boolean };
}
export interface DocAnalysis {
  summary: string; documentType: string; parties: string[]; keyDates: { date: string; label: string }[];
  amounts: { label: string; amount: string; currency: string }[]; actionItems: string[]; risks: string[]; injectionAttempt: boolean;
}
