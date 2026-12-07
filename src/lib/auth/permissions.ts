import type { UserRole } from "@/types/domain";

export type AppPermission =
  | "view_reporting"
  | "edit_timeline"
  | "trigger_sync"
  | "manage_master_data"
  | "configure_integrations"
  | "manage_users"
  | "export_excel";

export function isValidUserRole(value: unknown): value is UserRole {
  return (
    value === "administrator" ||
    value === "project_manager" ||
    value === "management_viewer"
  );
}

export function getRoleDisplayLabel(role: UserRole): string {
  switch (role) {
    case "administrator":
      return "Administrator";
    case "project_manager":
      return "Project Manager";
    case "management_viewer":
      return "Viewer";
  }
}

export function canManageUsers(role: UserRole): boolean {
  return role === "administrator";
}

export function canEditMasterData(role: UserRole): boolean {
  return role === "administrator";
}

export function canConfigureIntegrations(role: UserRole): boolean {
  return role === "administrator";
}

export function canEditTimeline(role: UserRole): boolean {
  return role === "administrator" || role === "project_manager";
}

export function canTriggerSync(role: UserRole): boolean {
  return role === "administrator" || role === "project_manager";
}

export function canExportExcel(role: UserRole): boolean {
  return (
    role === "administrator" ||
    role === "project_manager" ||
    role === "management_viewer"
  );
}

export function isReadOnlyViewer(role: UserRole): boolean {
  return role === "management_viewer";
}
