import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getAuthenticatedUserContext } from "@/lib/supabase/server";
import { UserManagementView } from "@/components/users/user-management-view";

export const metadata: Metadata = {
  title: "User Management",
};

export default async function UsersPage() {
  const session = await getAuthenticatedUserContext();
  if (
    session.supabaseConfigured &&
    (!session.authenticated || session.user?.role !== "administrator")
  ) {
    redirect("/overview");
  }

  return <UserManagementView />;
}
