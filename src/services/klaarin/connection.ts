import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { getSupabaseSecretKey } from "@/lib/supabase/secret";
import {
  connectionCheck, connectionDetails, type KlaarinConnectionDetails,
  type KlaarinConnectionSummary, type KlaarinErrorCode,
} from "@/features/klaarin/connection-model";
import { KlaarinFailure, refreshAccessToken } from "./oauth";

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

const storedSecret = z.object({
  v: z.literal(1),
  token: z.string().min(1),
  refreshToken: z.string().min(1).optional(),
  refreshCapable: z.boolean().optional(),
});
type StoredSecret = z.infer<typeof storedSecret>;
const refreshMarginMs = 300_000;
const refreshInFlight = new Map<string, Promise<SavedConnection>>();

function parseGrantSecret(raw: string): StoredSecret {
  try {
    const parsed = storedSecret.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // Legacy grants stored the plaintext access token directly.
  }
  return { v: 1, token: raw, refreshCapable: false };
}

function packGrantSecret(secret: { token: string; refreshToken?: string }) {
  if (!secret.refreshToken) return secret.token;
  return JSON.stringify({
    v: 1,
    token: secret.token,
    refreshToken: secret.refreshToken,
    refreshCapable: true,
  });
}

function openGrantSecret(saved: SavedConnection, configuration: Configuration): StoredSecret {
  if (!saved.access_ciphertext || !saved.expires_at) throw new KlaarinFailure("authentication");
  return parseGrantSecret(openKlaarin(saved.access_ciphertext, `grant:${saved.grant_id}`, configuration));
}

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
  const accessTokenExpired = Boolean(saved.expires_at && Date.parse(saved.expires_at) <= Date.now());
  const refreshSupported = Boolean(saved.last_success?.refreshCapable);
  const latestError = saved.checks[0]?.error ?? null;
  const error = wrongWorkspace
    ? "workspace"
    : latestError ?? (accessTokenExpired && !refreshSupported ? "expired" : null);
  return {
    details: wrongWorkspace ? null : saved.last_success,
    expiresAt: saved.expires_at,
    refreshSupported,
    accessTokenExpired,
    checks: saved.checks,
    error,
  };
}

export function currentKlaarinToken(saved: SavedConnection, configuration: Configuration) {
  const secret = openGrantSecret(saved, configuration);
  if (!saved.expires_at || Date.parse(saved.expires_at) <= Date.now()) throw new KlaarinFailure("expired");
  return secret.token;
}

async function clearRefreshCapability(saved: SavedConnection, secret: StoredSecret, configuration: Configuration) {
  const nextDetails = saved.last_success ? { ...saved.last_success, refreshCapable: false } : null;
  await createSupabaseAdminClient().from(table).update({
    access_ciphertext: sealKlaarin(secret.token, `grant:${saved.grant_id}`, configuration),
    last_success: nextDetails,
  }).eq("workspace_id", "default").eq("grant_id", saved.grant_id);
}

async function rotateKlaarinGrant(saved: SavedConnection, configuration: Configuration): Promise<SavedConnection> {
  const pending = refreshInFlight.get(saved.grant_id);
  if (pending) return pending;

  const task = (async (): Promise<SavedConnection> => {
    const latest = await savedKlaarinConnection();
    if (latest.grant_id !== saved.grant_id) return latest;

    const secret = openGrantSecret(latest, configuration);
    if (!secret.refreshToken || !latest.client_id) {
      throw new KlaarinFailure(latest.expires_at && Date.parse(latest.expires_at) <= Date.now() ? "expired" : "authentication");
    }

    let refreshed: Awaited<ReturnType<typeof refreshAccessToken>>;
    try {
      refreshed = await refreshAccessToken(secret.refreshToken, latest.client_id);
    } catch (error) {
      if (error instanceof KlaarinFailure && (error.code === "expired" || error.code === "authentication")) {
        await clearRefreshCapability(latest, secret, configuration).catch(() => {});
      }
      throw error;
    }

    const grantId = randomUUID();
    const nextDetails = latest.last_success
      ? { ...latest.last_success, refreshCapable: Boolean(refreshed.refreshToken) }
      : null;
    const patch = {
      grant_id: grantId,
      access_ciphertext: sealKlaarin(
        packGrantSecret({ token: refreshed.token, refreshToken: refreshed.refreshToken }),
        `grant:${grantId}`,
        configuration,
      ),
      expires_at: refreshed.expiresAt,
      last_success: nextDetails,
    };

    const { data, error } = await createSupabaseAdminClient().from(table)
      .update(patch)
      .eq("workspace_id", "default")
      .eq("grant_id", latest.grant_id)
      .select("grant_id")
      .maybeSingle();
    if (error) throw new KlaarinFailure("storage");
    if (!data) {
      const concurrent = await savedKlaarinConnection();
      if (concurrent.grant_id !== latest.grant_id) return concurrent;
      throw new KlaarinFailure("state");
    }
    return {
      ...latest,
      grant_id: grantId,
      access_ciphertext: patch.access_ciphertext,
      expires_at: patch.expires_at,
      last_success: nextDetails,
    };
  })().finally(() => {
    refreshInFlight.delete(saved.grant_id);
  });

  refreshInFlight.set(saved.grant_id, task);
  return task;
}

export async function resolveKlaarinAccess(
  saved: SavedConnection,
  configuration: Configuration,
): Promise<{ token: string; saved: SavedConnection; refreshed: boolean }> {
  const secret = openGrantSecret(saved, configuration);
  const remainingMs = Date.parse(saved.expires_at ?? "") - Date.now();
  if (remainingMs <= refreshMarginMs) {
    if (secret.refreshToken && saved.client_id) {
      const next = await rotateKlaarinGrant(saved, configuration);
      return { token: openGrantSecret(next, configuration).token, saved: next, refreshed: true };
    }
    if (remainingMs <= 0) throw new KlaarinFailure("expired");
  }
  return { token: secret.token, saved, refreshed: false };
}

export async function withKlaarinAccess<T>(
  saved: SavedConnection,
  configuration: Configuration,
  run: (token: string) => Promise<T>,
  onSavedChange?: (next: SavedConnection) => void,
): Promise<{ result: T; saved: SavedConnection }> {
  const initial = await resolveKlaarinAccess(saved, configuration);
  let activeSaved = initial.saved;
  if (initial.refreshed) onSavedChange?.(activeSaved);

  try {
    return { result: await run(initial.token), saved: activeSaved };
  } catch (error) {
    if (error instanceof KlaarinFailure && error.code === "authentication" && !initial.refreshed) {
      const secret = openGrantSecret(activeSaved, configuration);
      if (secret.refreshToken && activeSaved.client_id) {
        activeSaved = await rotateKlaarinGrant(activeSaved, configuration);
        onSavedChange?.(activeSaved);
        return { result: await run(openGrantSecret(activeSaved, configuration).token), saved: activeSaved };
      }
    }
    throw error;
  }
}

export async function saveKlaarinGrant(
  previousGrant: string,
  grant: { clientId: string; redirectUri: string; token: string; refreshToken?: string; expiresAt: string },
  details: KlaarinConnectionDetails,
  configuration: Configuration,
) {
  const grantId = randomUUID();
  const { data, error } = await createSupabaseAdminClient().from(table).update({
    grant_id: grantId,
    client_id: grant.clientId,
    redirect_uri: grant.redirectUri,
    access_ciphertext: sealKlaarin(packGrantSecret({ token: grant.token, refreshToken: grant.refreshToken }), `grant:${grantId}`, configuration),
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
