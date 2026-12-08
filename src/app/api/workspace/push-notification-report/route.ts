import { allowsLocalWorkspace } from "@/services/local/local-workspace-dataset";
import { loadPushReport, savePushReport } from "@/services/local/push-reports";
import { WorkspaceConflict } from "@/services/local/private-file";
import { NextResponse, type NextRequest } from "next/server";
import {
  draftSchema,
  periodSchema,
  saveSchema,
} from "@/features/push-notifications/model";
import { requireActiveUser } from "@/lib/supabase/server";

const TABLE = "push_notification_reports";
const WORKSPACE = "default";
const fail = (error: string, status: number) =>
  NextResponse.json({ error }, { status });

export async function GET(request: NextRequest) {
  const local = allowsLocalWorkspace(request.headers);
  const auth = local ? null : await requireActiveUser();
  if (auth && !auth.ok) return fail(auth.error, auth.status);
  if (auth && auth.user.status !== "active")
    return fail("An active account is required.", 403);
  const period = periodSchema.safeParse(
    request.nextUrl.searchParams.get("period")
  );
  if (!period.success) return fail("Choose a valid report period.", 400);
  if (!auth) {
    try {
      return NextResponse.json(await loadPushReport(period.data), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (e) {
      return fail(
        "Could not access the saved report. Reload before retrying.",
        e instanceof WorkspaceConflict ? 409 : 500
      );
    }
  }


  const { data, error } = await auth.supabase
    .from(TABLE)
    .select("rows,revision")
    .eq("workspace_id", WORKSPACE)
    .eq("period", period.data)
    .maybeSingle();
  const draft = draftSchema.safeParse(data ?? { rows: [], revision: null });
  if (error || !draft.success)
    return fail("Could not load the shared report.", 500);
  return NextResponse.json(draft.data, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function PUT(request: NextRequest) {
  const local = allowsLocalWorkspace(request.headers);
  const auth = local ? null : await requireActiveUser(["administrator", "project_manager"]);
  if (auth && !auth.ok) return fail(auth.error, auth.status);
  if (auth && auth.user.status !== "active")
    return fail("An active account is required.", 403);
  const period = periodSchema.safeParse(
    request.nextUrl.searchParams.get("period")
  );
  const payload = saveSchema.safeParse(await request.json().catch(() => null));
  if (!period.success || !payload.success)
    return fail("Invalid report draft.", 400);

  if (!auth) {
    try {
      return NextResponse.json(
        await savePushReport(period.data, payload.data),
        { headers: { "Cache-Control": "no-store" } }
      );
    } catch (e) {
      return fail(
        "Could not access the saved report. Reload before retrying.",
        e instanceof WorkspaceConflict ? 409 : 500
      );
    }
  }


  const { rows, revision, nextRevision } = payload.data;
  const table = auth.supabase.from(TABLE);
  const write = revision
    ? await table
        .update({ rows, revision: nextRevision })
        .eq("workspace_id", WORKSPACE)
        .eq("period", period.data)
        .eq("revision", revision)
        .select("revision")
        .maybeSingle()
    : await table
        .insert({
          workspace_id: WORKSPACE,
          period: period.data,
          rows,
          revision: nextRevision,
        })
        .select("revision")
        .single();
  if (write.data) return NextResponse.json(write.data);
  if (write.error && write.error.code !== "23505")
    return fail("Could not save the shared report.", 500);

  // A previous request may have committed before its response was lost.
  const current = await auth.supabase
    .from(TABLE)
    .select("revision")
    .eq("workspace_id", WORKSPACE)
    .eq("period", period.data)
    .maybeSingle();
  if (current.error) return fail("Could not verify the shared report.", 500);
  if (current.data?.revision === nextRevision)
    return NextResponse.json(current.data);
  return fail(
    "This period changed in another session. Copy any edits you need before loading the latest report.",
    409
  );
}
