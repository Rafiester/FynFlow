import { z } from "zod";

export const klaarinScopes = ["profile:read", "projects:read"] as const;
export const klaarinReadTools = ["get_connection_context", "list_projects"] as const;
export const klaarinTaskScope = "tasks:read";
export const klaarinWorkloadScopes = [
  "teams:read",
  "dashboard:read",
  "workload:read",
  "time:read",
  "time:reports:read",
  "holidays:read",
] as const;
export type KlaarinWorkloadScope = (typeof klaarinWorkloadScopes)[number];
export const klaarinWorkloadScopeDescriptions: Record<KlaarinWorkloadScope, string> = {
  "teams:read": "Read workspace team hierarchy and member assignments (list_teams, get_team).",
  "dashboard:read": "Resolve nested descendant teams and deduplicated active member names (get_dashboard_team_members).",
  "workload:read": "Read native Klaarin workload, capacity, and leave/holiday flags (get_dashboard_workload).",
  "time:read": "Enable live time-data availability on native workload snapshots.",
  "time:reports:read": "Read team-wide actual time report entries across active and archived tasks (list_time_report_entries).",
  "holidays:read": "Read persisted Klaarin public holidays without modifying Klaarin calendars (list_persisted_public_holidays).",
};
export const klaarinGrantedScopes = [...klaarinScopes, klaarinTaskScope, ...klaarinWorkloadScopes] as const;
export const klaarinAction = z.enum(["connect", "upgrade", "test", "projects"]);

export const connectionError = z.enum([
  "configuration", "authentication", "expired", "permissions", "workspace",
  "quota", "timeout", "provider", "response", "cancelled", "state", "limit", "storage",
  "task_access", "task_scope", "task_mapping", "task_mapping_conflict", "task_busy", "task_storage", "task_limit",
  "workload_access", "workload_migration_missing", "workload_permission_denied", "workload_storage", "workload_busy", "workload_limit",
]);
export type KlaarinErrorCode = z.infer<typeof connectionError>;
export const klaarinErrorMessage: Record<KlaarinErrorCode, string> = {
  configuration: "Klaarin is not configured on the server. Ask an administrator to check the deployment settings.",
  authentication: "Klaarin authorization is no longer valid. Reconnect to reauthorize access.",
  expired: "Klaarin authorization expired. Reauthorize access to continue.",
  permissions: "Klaarin did not grant the required read-only access. Confirm the consent scopes and workspace API access.",
  workspace: "Klaarin returned a different workspace. Reconnect and select the approved workspace.",
  quota: "Klaarin is rate limiting requests. Check the workspace MCP quota and try again later.",
  timeout: "Klaarin did not respond in time. Try again.",
  provider: "Klaarin could not complete the request. Try again or check the provider status.",
  response: "Klaarin returned an unexpected response. Ask an administrator to check the connection.",
  cancelled: "Klaarin authorization was cancelled.",
  state: "This authorization attempt is no longer valid. Start a new connection.",
  limit: "The project directory exceeded the preview limit. Try again or contact an administrator.",
  storage: "The saved connection is unavailable. Check the Klaarin migration and server encryption key.",
  task_access: "Reconnect with tasks:read using a Klaarin workspace owner or administrator account.",
  task_scope: "Klaarin did not return the requested project-wide task scope. Check workspace permissions and deadline filters.",
  task_mapping: "Choose an active FynFlow project with an approved Klaarin mapping, or verify both projects before approving one.",
  task_mapping_conflict: "One of these projects already has an approved task mapping. Check the current mappings.",
  task_busy: "A task synchronization is already running. Refresh the history before trying again.",
  task_storage: "Task storage could not complete the request. Check the task directory migration and refresh the run history before retrying.",
  task_limit: "The project exceeded the task synchronization size limit. Select a narrower deadline range and try again.",
  workload_access: "Upgrade Klaarin permissions with a workspace administrator or lead account to read teams, time logs, workload, and holidays.",
  workload_migration_missing: "Required Phase 4A database tables are missing on Supabase (migration 20261210155909_klaarin_team_workload_data.sql). Ask an administrator to apply pending migrations.",
  workload_permission_denied: "Database permission denied while reading Klaarin workload tables. Verify RLS and service_role grants before retrying.",
  workload_storage: "Team and workload storage could not complete the request. Check the Phase 4A migration and refresh before retrying.",
  workload_busy: "A team or workload synchronization of this type is already running. Refresh before retrying.",
  workload_limit: "The requested reporting range exceeded the API entry limit. Choose a narrower date range and try again.",
};

export const connectionCheck = z.object({
  at: z.string().datetime(),
  error: connectionError.nullable(),
});
export const connectionDetails = z.object({
  workspaceId: z.string().min(1).max(200),
  workspaceName: z.string().min(1).max(250),
  accountName: z.string().max(250).nullable(),
  workspaceRole: z.string().min(1).max(100),
  tools: z.array(z.enum(klaarinReadTools)).max(klaarinReadTools.length),
  grantedScopes: z.array(z.string().max(100)).max(100).optional(),
  taskAccess: z.boolean().optional(),
  archivedTaskAccess: z.boolean().optional(),
  taskScopeGranted: z.boolean().optional(),
  teamAccess: z.boolean().optional(),
  timeAccess: z.boolean().optional(),
  workloadAccess: z.boolean().optional(),
  holidayAccess: z.boolean().optional(),
  refreshCapable: z.boolean().optional(),
  checkedAt: z.string().datetime(),
  responseTimeMs: z.number().int().nonnegative(),
});
export type KlaarinConnectionDetails = z.infer<typeof connectionDetails>;

export function missingKlaarinWorkloadScopes(details: KlaarinConnectionDetails | null | undefined): KlaarinWorkloadScope[] {
  if (!details) return [...klaarinWorkloadScopes];
  const granted = new Set(details.grantedScopes ?? []);
  if (details.grantedScopes) {
    return klaarinWorkloadScopes.filter((scope) => !granted.has(scope));
  }
  const missing: KlaarinWorkloadScope[] = [];
  if (!details.teamAccess) missing.push("teams:read", "dashboard:read");
  if (!details.workloadAccess) missing.push("workload:read");
  if (!details.timeAccess) missing.push("time:read", "time:reports:read");
  if (!details.holidayAccess) missing.push("holidays:read");
  return missing;
}
export interface KlaarinConnectionSummary {
  details: KlaarinConnectionDetails | null;
  expiresAt: string | null;
  refreshSupported?: boolean;
  accessTokenExpired?: boolean;
  checks: z.infer<typeof connectionCheck>[];
  error: KlaarinErrorCode | null;
}

const optionalDate = z.string().trim().max(100).refine(
  (value) => value === "" || /^\d{4}-\d{2}-\d{2}(?:[T\s]\S+)?$/.test(value),
).transform((value) => (value === "" ? null : value)).nullish().transform((value) => value ?? null);
const project = z.object({
  id: z.number().int().positive().safe(),
  name: z.string().min(1).max(8000),
  status: z.string().max(250).transform((value) => (value === "" ? null : value)).nullish().transform((value) => value ?? null),
  startDate: optionalDate,
  deadline: optionalDate,
  url: z.string().max(2048).nullish(),
  createdAt: z.string().max(100).nullish(),
  updatedAt: z.string().max(100).nullish(),
});
export const projectPage = z.object({
  workspaceId: z.string().min(1).max(200),
  items: z.array(project).max(100),
  hasMore: z.boolean(),
  nextCursor: z.string().max(4096).transform((value) => (value === "" ? null : value)).nullish().transform((value) => value ?? null),
  filters: z.object({
    query: z.string().max(1000).nullable().optional(),
  }).optional(),
});
export type KlaarinPreviewProject = z.infer<typeof project>;
