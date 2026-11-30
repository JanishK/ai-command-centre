import { Badge } from "@/components/ui";

const LABELS: Record<string, [string, "neutral" | "accent" | "success" | "warning" | "danger"]> = {
  CUSTOMER: ["Customer", "accent"],
  LEAD: ["Lead", "success"],
  INVOICE: ["Invoice", "warning"],
  COMPLAINT: ["Complaint", "danger"],
  SUPPLIER: ["Supplier", "neutral"],
  NEWSLETTER: ["Newsletter", "neutral"],
  SPAM: ["Spam", "neutral"],
  PHISHING_SUSPECTED: ["Phishing?", "danger"],
};

export function CategoryBadge({ category }: { category: string }) {
  const l = LABELS[category];
  return l ? <Badge tone={l[1]}>{l[0]}</Badge> : null;
}

export const providerLabel = (p: string) => (p === "GOOGLE" ? "Gmail" : p === "MICROSOFT" ? "Outlook" : p === "DEMO" ? "Demo" : p);
