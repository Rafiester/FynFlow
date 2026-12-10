import { z } from "zod";

export const klaarinScopes = ["profile:read", "projects:read"] as const;
export const klaarinReadTools = ["get_connection_context", "list_projects"] as const;
export const klaarinAction = z.enum(["connect", "test", "projects"]);

export const connectionError = z.enum([
  "configuration", "authentication", "expired", "permissions", "workspace",
  "quota", "timeout", "provider", "response", "cancelled", "state", "limit", "storage",
]);
export type KlaarinErrorCode = z.infer<typeof connectionError>;
export const klaarinErrorMessage: Record<KlaarinErrorCode, string> = {
  configuration: "Klaarin is not configured on the server. Ask an administrator to check the deployment settings.",
  authentication: "Klaarin rejected the authorization. Reconnect and approve access again.",
  expired: "Klaarin authorization expired. Reconnect to continue.",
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
  checkedAt: z.string().datetime(),
  responseTimeMs: z.number().int().nonnegative(),
});
export type KlaarinConnectionDetails = z.infer<typeof connectionDetails>;
export interface KlaarinConnectionSummary {
  details: KlaarinConnectionDetails | null;
  expiresAt: string | null;
  checks: z.infer<typeof connectionCheck>[];
  error: KlaarinErrorCode | null;
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}(?:T\S+)?$/).nullish();
const project = z.object({
  id: z.number().int().positive().safe(),
  name: z.string().min(1).max(8000),
  status: z.string().max(250).nullish(),
  startDate: date,
  deadline: date,
});
export const projectPage = z.object({
  workspaceId: z.string().min(1).max(200),
  items: z.array(project).max(100),
  hasMore: z.boolean(),
  nextCursor: z.string().min(1).max(4096).nullable(),
});
export type KlaarinPreviewProject = z.infer<typeof project>;
