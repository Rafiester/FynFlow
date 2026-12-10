import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { klaarinGrantedScopes, type KlaarinErrorCode } from "@/features/klaarin/connection-model";

const issuer = "https://api.klaarin.com";
export const klaarinResource = `${issuer}/mcp`;
const consent = "https://klaarin.com/oauth/authorize";
const registration = `${issuer}/api/oauth/register`;
const tokenEndpoint = `${issuer}/api/oauth/token`;
const scope = klaarinGrantedScopes.join(" ");

export class KlaarinFailure extends Error {
  constructor(readonly code: KlaarinErrorCode) {
    super(code);
  }
}

export function providerFailure(status: number | undefined) {
  switch (status) {
    case 401: return new KlaarinFailure("authentication");
    case 403: return new KlaarinFailure("permissions");
    case 429: return new KlaarinFailure("quota");
    default: return new KlaarinFailure("provider");
  }
}

const random = () => randomBytes(32).toString("base64url");
export const pendingAuthorization = z.object({
  state: z.string().length(43),
  verifier: z.string().length(43),
  clientId: z.string().min(1).max(200),
  grantId: z.string().uuid(),
  expiresAt: z.number().int(),
});
export type PendingAuthorization = z.infer<typeof pendingAuthorization>;

const oauthErrorBody = z.object({ error: z.string().optional() });

async function oauthRequest(url: string, options?: RequestInit) {
  const signal = AbortSignal.timeout(5_000);
  try {
    const response = await fetch(url, { ...options, signal, redirect: "error", cache: "no-store" });
    if (!response.ok) {
      if (url === tokenEndpoint && (response.status === 400 || response.status === 401)) {
        const body = oauthErrorBody.safeParse(await response.json().catch(() => null)).data;
        console.error("[klaarin-oauth] token endpoint rejected request", {
          status: response.status,
          error: body?.error ?? "unknown",
        });
        throw new KlaarinFailure(body?.error === "invalid_grant" ? "expired" : "authentication");
      }
      throw providerFailure(response.status);
    }
    return await response.json() as unknown;
  } catch (error) {
    if (error instanceof KlaarinFailure) throw error;
    throw new KlaarinFailure(signal.aborted ? "timeout" : "provider");
  }
}

const resourceMetadata = z.object({
  resource: z.literal(klaarinResource),
  authorization_servers: z.array(z.string()).refine((urls) => urls.includes(issuer)),
});
const issuerMetadata = z.object({
  issuer: z.literal(issuer),
  authorization_endpoint: z.literal(consent),
  token_endpoint: z.literal(tokenEndpoint),
  registration_endpoint: z.literal(registration),
  code_challenge_methods_supported: z.array(z.string()).refine((methods) => methods.includes("S256")),
  grant_types_supported: z.array(z.string()).refine((grants) => grants.includes("authorization_code")),
  token_endpoint_auth_methods_supported: z.array(z.string()).refine((methods) => methods.includes("none")),
});
const clientRegistration = z.object({ client_id: pendingAuthorization.shape.clientId });
const accessToken = z.object({
  access_token: z.string().regex(/^[A-Za-z0-9._~+\/=-]{1,8192}$/),
  token_type: z.string().refine((type) => type.toLowerCase() === "bearer"),
  expires_in: z.number().int().positive().max(86400),
  refresh_token: z.string().regex(/^[A-Za-z0-9._~+\/=-]{1,8192}$/).optional(),
});

export async function beginAuthorization(redirectUri: string, grantId: string, existingClientId: string | null) {
  const [resource, server] = await Promise.all([
    oauthRequest(`${issuer}/.well-known/oauth-protected-resource`),
    oauthRequest(`${issuer}/.well-known/oauth-authorization-server`),
  ]);
  const parsedServer = issuerMetadata.safeParse(server);
  if (!resourceMetadata.safeParse(resource).success || !parsedServer.success)
    throw new KlaarinFailure("response");

  const supportsRefresh = parsedServer.data.grant_types_supported.includes("refresh_token");
  let clientId = existingClientId;
  if (!clientId) {
    const registered = clientRegistration.safeParse(await oauthRequest(registration, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "FynFlow",
        redirect_uris: [redirectUri],
        grant_types: supportsRefresh ? ["authorization_code", "refresh_token"] : ["authorization_code"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope,
      }),
    }));
    if (!registered.success) throw new KlaarinFailure("response");
    clientId = registered.data.client_id;
  }
  const pending: PendingAuthorization = {
    state: random(), verifier: random(), clientId, grantId, expiresAt: Date.now() + 600_000,
  };
  const url = new URL(consent);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    resource: klaarinResource,
    state: pending.state,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(pending.verifier).digest("base64url"),
  }).toString();
  return { pending, url: url.toString() };
}

export async function exchangeAuthorizationCode(code: string, pending: PendingAuthorization, redirectUri: string) {
  const token = accessToken.safeParse(await oauthRequest(tokenEndpoint, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code, client_id: pending.clientId, code_verifier: pending.verifier,
      redirect_uri: redirectUri, resource: klaarinResource,
    }),
  }));
  if (!token.success) throw new KlaarinFailure("response");
  return {
    token: token.data.access_token,
    refreshToken: token.data.refresh_token,
    expiresAt: new Date(Date.now() + token.data.expires_in * 1_000).toISOString(),
  };
}

export async function refreshAccessToken(refreshToken: string, clientId: string) {
  const token = accessToken.safeParse(await oauthRequest(tokenEndpoint, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: refreshToken,
      resource: klaarinResource,
    }),
  }));
  if (!token.success) throw new KlaarinFailure("response");
  return {
    token: token.data.access_token,
    refreshToken: token.data.refresh_token,
    expiresAt: new Date(Date.now() + token.data.expires_in * 1_000).toISOString(),
  };
}
