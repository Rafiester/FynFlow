import { ReportingStoreProvider } from "@/hooks/use-reporting-store";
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
  const session = await getAuthenticatedUserContext();

  if (session.supabaseConfigured && !session.authenticated) {
    if (session.user?.status === "deactivated") {
      redirect("/login?error=deactivated");
    }
    redirect("/login");
  }

  return (
    <AuthProvider session={session}>
      <ReportingStoreProvider>
        <AppShell>{children}</AppShell>
      </ReportingStoreProvider>
    </AuthProvider>
  );
}
