import { NextResponse, type NextRequest } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinAction, klaarinErrorMessage, klaarinGrantedScopes, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import {
  authorizationCookie, callbackPath, getKlaarinConfiguration,
  publicKlaarinConnection, recordKlaarinCheck, savedKlaarinConnection, sealKlaarin, withKlaarinAccess,
} from "@/services/klaarin/connection";
import { readKlaarin } from "@/services/klaarin/mcp";
import { beginAuthorization, KlaarinFailure } from "@/services/klaarin/oauth";

export const runtime = "nodejs";
export const maxDuration = 40;
const headers = { "Cache-Control": "private, no-store" };
const connectionInvalidatingErrors = new Set<KlaarinErrorCode>([
  "authentication", "expired", "workspace", "permissions",
]);
const failure = (code: KlaarinErrorCode, status = 503) =>
  NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status, headers });

export async function GET() {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  try {
    const { workspaceId } = getKlaarinConfiguration();
    const saved = await savedKlaarinConnection();
    return NextResponse.json(publicKlaarinConnection(saved, workspaceId), { headers });
  } catch (error) {
    return failure(error instanceof KlaarinFailure ? error.code : "storage");
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });
  try {
    const origin = getAppOrigin(request);
    if (request.headers.get("origin") !== origin)
      return failure("state", 403);
    const action = klaarinAction.safeParse(await request.json().catch(() => null));
    if (!action.success) return NextResponse.json({ error: "Select a valid Klaarin action." }, { status: 400, headers });
    const configuration = getKlaarinConfiguration();
    const saved = await savedKlaarinConnection();
    if (action.data === "connect" || action.data === "upgrade") {
      const redirectUri = origin + callbackPath;
      const hasAllScopes = klaarinGrantedScopes.every((scope) =>
        saved.last_success?.grantedScopes?.includes(scope));
      const clientId = action.data === "connect" &&
        saved.redirect_uri === redirectUri &&
        saved.last_success?.taskScopeGranted &&
        saved.last_success?.refreshCapable &&
        hasAllScopes
        ? saved.client_id : null;
      const { pending, url } = await beginAuthorization(redirectUri, saved.grant_id, clientId);
      const response = NextResponse.json({ url }, { headers });
      response.cookies.set(authorizationCookie, sealKlaarin(JSON.stringify(pending), `oauth:${auth.user.id}:${origin}`, configuration), {
        httpOnly: true, secure: origin.startsWith("https:"), sameSite: "lax", maxAge: 600, path: callbackPath,
      });
      return response;
    }

    const mode: "test" | "projects" = action.data;
    const { workspaceId } = configuration;
    let activeSaved = saved;
    let result;
    try {
      const completed = await withKlaarinAccess(
        saved,
        configuration,
        (token) => readKlaarin(token, workspaceId, mode),
        (next) => { activeSaved = next; },
      );
      result = completed.result;
      activeSaved = completed.saved;
    } catch (error) {
      const code = error instanceof KlaarinFailure ? error.code : "provider";
      const shouldInvalidateConnection = mode === "test" || connectionInvalidatingErrors.has(code);
      const connection = shouldInvalidateConnection
        ? await recordKlaarinCheck(activeSaved, { error: code }, workspaceId)
        : publicKlaarinConnection(activeSaved, workspaceId);
      return NextResponse.json({ code, error: klaarinErrorMessage[code], connection }, { status: 503, headers });
    }
    const connection = await recordKlaarinCheck(activeSaved, { details: result.details, error: null }, workspaceId);
    return NextResponse.json({ connection, projects: result.projects }, { headers });
  } catch (error) {
    return failure(error instanceof KlaarinFailure ? error.code : "storage");
  }
}
