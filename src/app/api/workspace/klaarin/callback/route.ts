import { NextResponse, type NextRequest } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import {
  authorizationCookie, callbackPath, getKlaarinConfiguration, openKlaarin, saveKlaarinGrant,
} from "@/services/klaarin/connection";
import { readKlaarin } from "@/services/klaarin/mcp";
import { exchangeAuthorizationCode, KlaarinFailure, pendingAuthorization } from "@/services/klaarin/oauth";

export const runtime = "nodejs";
export const maxDuration = 40;
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  let origin: string;
  try {
    origin = getAppOrigin(request);
  } catch {
    return NextResponse.json({ error: "Configure the production application origin." }, { status: 503, headers });
  }
  const destination = new URL("/integration", origin);
  function finish(status: KlaarinErrorCode | "connected") {
    destination.searchParams.set("klaarin", status);
    const response = NextResponse.redirect(destination, { status: 303, headers });
    response.cookies.set(authorizationCookie, "", {
      httpOnly: true, secure: origin.startsWith("https:"), sameSite: "lax", maxAge: 0, path: callbackPath,
    });
    return response;
  }
  const stored = request.cookies.get(authorizationCookie)?.value;
  if (!stored) return finish("state");
  try {
    const configuration = getKlaarinConfiguration();
    const params = request.nextUrl.searchParams;
    let pending;
    try {
      pending = pendingAuthorization.parse(JSON.parse(openKlaarin(stored, `oauth:${auth.user.id}:${origin}`, configuration)));
    } catch {
      return finish("state");
    }
    if (pending.expiresAt <= Date.now() || params.get("state") !== pending.state) return finish("state");
    if (params.has("error")) return finish(params.get("error") === "access_denied" ? "cancelled" : "authentication");
    const code = params.get("code");
    if (!code || code.length > 8192) return finish("authentication");
    const redirectUri = origin + callbackPath;
    const grant = await exchangeAuthorizationCode(code, pending, redirectUri);
    const { details } = await readKlaarin(grant.token, configuration.workspaceId, "test");
    const enrichedDetails = grant.refreshToken ? { ...details, refreshCapable: true } : details;
    await saveKlaarinGrant(pending.grantId, { ...grant, clientId: pending.clientId, redirectUri }, enrichedDetails, configuration);
    return finish("connected");
  } catch (error) {
    return finish(error instanceof KlaarinFailure ? error.code : "storage");
  }
}
