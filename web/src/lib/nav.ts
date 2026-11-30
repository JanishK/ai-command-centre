import {
  Bell, Bot, Building2, CalendarDays, CheckSquare, FileText, LayoutDashboard, Mail, MessageCircle, Plug, ShieldCheck, Wallet, type LucideIcon,
} from "lucide-react";

export interface NavItem { to: string; label: string; icon: LucideIcon; phase?: number }

// Sidebar order follows the brief. `phase` marks sections whose functionality
// arrives in a later build phase; they open an honest "what's coming" page.
export const NAV: NavItem[] = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/assistant", label: "AI Assistant", icon: Bot, phase: 3 },
  { to: "/emails", label: "Emails", icon: Mail, phase: 2 },
  { to: "/whatsapp", label: "WhatsApp", icon: MessageCircle, phase: 4 },
  { to: "/finances", label: "Finances", icon: Wallet, phase: 5 },
  { to: "/businesses", label: "Businesses", icon: Building2 },
  { to: "/tasks", label: "Tasks", icon: CheckSquare },
  { to: "/calendar", label: "Calendar", icon: CalendarDays, phase: 6 },
  { to: "/documents", label: "Documents", icon: FileText, phase: 6 },
  { to: "/notifications", label: "Notifications", icon: Bell },
  { to: "/integrations", label: "Integrations", icon: Plug },
  { to: "/security", label: "Security & Settings", icon: ShieldCheck },
];
