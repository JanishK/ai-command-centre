import { Navigate, Route, Routes } from "react-router";
import { Loader2 } from "lucide-react";
import { useMe } from "@/hooks/useAuth";
import { AppShell } from "@/components/layout/AppShell";
import { LoginPage, RegisterPage } from "@/pages/Auth";
import { OverviewPage } from "@/pages/Overview";
import { BusinessesPage } from "@/pages/Businesses";
import { BusinessDetailPage } from "@/pages/BusinessDetail";
import { TasksPage } from "@/pages/Tasks";
import { NotificationsPage } from "@/pages/Notifications";
import { IntegrationsPage } from "@/pages/Integrations";
import { SecurityPage } from "@/pages/Security";
import { EmailsPage } from "@/pages/Emails";
import { AssistantPage } from "@/pages/Assistant";
import { FinancesPage } from "@/pages/Finances";
import { CalendarPage } from "@/pages/Calendar";
import { DocumentsPage } from "@/pages/Documents";
import { WhatsAppPage } from "@/pages/WhatsApp";
import { OAuthCallbackPage } from "@/pages/OAuthCallback";
import { InvitePage } from "@/pages/Invite";
import { NotFoundPage } from "@/pages/NotFound";

function Protected() {
  const { data, isLoading } = useMe();
  if (isLoading) return <div className="grid h-full place-items-center"><Loader2 className="size-5 animate-spin text-muted" /></div>;
  if (!data?.user) return <Navigate to="/login" replace />;
  return <AppShell />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/invite" element={<InvitePage />} />
      <Route element={<Protected />}>
        <Route index element={<OverviewPage />} />
        <Route path="businesses" element={<BusinessesPage />} />
        <Route path="businesses/:id" element={<BusinessDetailPage />} />
        <Route path="tasks" element={<TasksPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="integrations" element={<IntegrationsPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="assistant" element={<AssistantPage />} />
        <Route path="emails" element={<EmailsPage />} />
        <Route path="oauth/callback/:provider" element={<OAuthCallbackPage />} />
        <Route path="whatsapp" element={<WhatsAppPage />} />
        <Route path="finances" element={<FinancesPage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="documents" element={<DocumentsPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
