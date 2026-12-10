import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { getSupabaseSecretKey } from "@/lib/supabase/secret";
import {
  connectionCheck, connectionDetails, type KlaarinConnectionDetails,
  type KlaarinConnectionSummary, type KlaarinErrorCode,
} from "@/features/klaarin/connection-model";
import { KlaarinFailure } from "./oauth";

export const authorizationCookie = "fynflow-klaarin-oauth";
export const callbackPath = "/api/workspace/klaarin/callback";
const table = "klaarin_mcp_connection";
const fields = "grant_id,client_id,redirect_uri,access_ciphertext,expires_at,last_success,checks";
const record = z.object({
  grant_id: z.string().uuid(),
  client_id: z.string().nullable(),
  redirect_uri: z.string().nullable(),
  access_ciphertext: z.string().nullable(),
  expires_at: z.string().datetime({ offset: true }).nullable(),
  last_success: connectionDetails.nullable(),
  checks: z.array(connectionCheck).max(5),
});
type SavedConnection = z.infer<typeof record>;
type Configuration = { workspaceId: string; encryptionKey: Buffer };

export function getKlaarinConfiguration(): Configuration {
  const workspaceId = process.env.KLAARIN_MCP_WORKSPACE_ID?.trim();
  const value = process.env.KLAARIN_MCP_ENCRYPTION_KEY?.trim() ?? "";
  if (!workspaceId || workspaceId.length > 200 || !/^[A-Za-z0-9+/]{43}=$/.test(value) ||
      !getSupabaseSecretKey() || typeof window !== "undefined") {
    throw new KlaarinFailure("configuration");
  }
  return { workspaceId, encryptionKey: Buffer.from(value, "base64") };
}

function aad(scope: string, configuration: Configuration) {
  return Buffer.from(JSON.stringify(["fynflow:klaarin:v1", configuration.workspaceId, scope]));
}

// AES-256-GCM, with separate authentication contexts for OAuth state and saved grants.
export function sealKlaarin(value: string, scope: string, configuration: Configuration) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", configuration.encryptionKey, iv);
  cipher.setAAD(aad(scope, configuration));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", ...[iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url"))].join(".");
}

export function openKlaarin(value: string, scope: string, configuration: Configuration) {
  const [version, iv, tag, ciphertext, extra] = value.split(".");
  if (version !== "v1" || !iv || !tag || !ciphertext || extra !== undefined) throw new KlaarinFailure("storage");
  try {
    const decipher = createDecipheriv("aes-256-gcm", configuration.encryptionKey, Buffer.from(iv, "base64url"), { authTagLength: 16 });
    decipher.setAAD(aad(scope, configuration));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    throw new KlaarinFailure("storage");
  }
}

export async function savedKlaarinConnection() {
  const { data, error } = await createSupabaseAdminClient().from(table)
    .select(fields).eq("workspace_id", "default").single();
  const parsed = record.safeParse(data);
  if (error || !parsed.success) throw new KlaarinFailure("storage");
  return parsed.data;
}

export function publicKlaarinConnection(saved: SavedConnection, workspaceId: string): KlaarinConnectionSummary {
  const wrongWorkspace = saved.last_success && saved.last_success.workspaceId !== workspaceId;
  const expired = saved.expires_at && Date.parse(saved.expires_at) <= Date.now();
  return {
    details: wrongWorkspace ? null : saved.last_success,
    expiresAt: saved.expires_at,
    checks: saved.checks,
    error: wrongWorkspace ? "workspace" : expired ? "expired" : saved.checks[0]?.error ?? null,
  };
}

export function currentKlaarinToken(saved: SavedConnection, configuration: Configuration) {
  if (!saved.access_ciphertext || !saved.expires_at) throw new KlaarinFailure("authentication");
  if (Date.parse(saved.expires_at) <= Date.now()) throw new KlaarinFailure("expired");
  return openKlaarin(saved.access_ciphertext, `grant:${saved.grant_id}`, configuration);
}

export async function saveKlaarinGrant(
  previousGrant: string,
  grant: { clientId: string; redirectUri: string; token: string; expiresAt: string },
  details: KlaarinConnectionDetails,
  configuration: Configuration,
) {
  const grantId = randomUUID();
  const { data, error } = await createSupabaseAdminClient().from(table).update({
    grant_id: grantId,
    client_id: grant.clientId,
    redirect_uri: grant.redirectUri,
    access_ciphertext: sealKlaarin(grant.token, `grant:${grantId}`, configuration),
    expires_at: grant.expiresAt,
    last_success: details,
    checks: [{ at: details.checkedAt, error: null }],
  }).eq("workspace_id", "default").eq("grant_id", previousGrant).select("grant_id").maybeSingle();
  if (error) throw new KlaarinFailure("storage");
  if (!data) throw new KlaarinFailure("state");
}

export async function recordKlaarinCheck(
  saved: SavedConnection,
  result: { details: KlaarinConnectionDetails; error: null } | { error: KlaarinErrorCode },
  workspaceId: string,
) {
  const lastSuccess = "details" in result ? result.details : saved.last_success;
  const at = "details" in result ? result.details.checkedAt : new Date().toISOString();
  const checks = [{ at, error: result.error }, ...saved.checks.slice(0, 4)];
  const { data, error } = await createSupabaseAdminClient().from(table)
    .update({ last_success: lastSuccess, checks }).eq("workspace_id", "default")
    .eq("grant_id", saved.grant_id).eq("checks", JSON.stringify(saved.checks))
    .select("grant_id").maybeSingle();
  if (error) throw new KlaarinFailure("storage");
  if (!data) throw new KlaarinFailure("state");
  return publicKlaarinConnection({ ...saved, checks, last_success: lastSuccess }, workspaceId);
}
