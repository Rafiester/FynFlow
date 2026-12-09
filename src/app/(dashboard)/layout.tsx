import { Suspense } from "react";
import { WorkspaceLoading } from "@/components/layout/workspace-loading";
import { ReportingStoreProvider, WorkspaceRouteContent } from "@/hooks/use-reporting-store";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { AuthProvider } from "@/hooks/use-auth-context";
import { getAuthenticatedUserContext } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <Suspense fallback={<WorkspaceLoading stage="authenticating" />}>
      <AuthenticatedDashboard>{children}</AuthenticatedDashboard>
    </Suspense>
  );
}

async function AuthenticatedDashboard({ children }: { children: React.ReactNode }) {
  const session = await getAuthenticatedUserContext();

  if (session.supabaseConfigured && !session.authenticated) {
    if (session.user?.status === "deactivated") {
      redirect("/login?error=deactivated");
    }
    redirect("/login");
  }

  return (
    <AuthProvider session={session}>
      <ReportingStoreProvider key={session.user?.id ?? "local"} accountId={session.user?.id}>
        <AppShell><WorkspaceRouteContent>{children}</WorkspaceRouteContent></AppShell>
      </ReportingStoreProvider>
    </AuthProvider>
  );
}
