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
  email: { connected: false } | { connected: true; unread: number; important: number };
  whatsapp: { connected: false } | { connected: true; pending: number };
  approvals: { pending: number };
  notifications: { unread: number; recent: Notification[] };
}
