import { NextRequest, NextResponse } from "next/server";
import { getAppOrigin } from "@/lib/auth/app-origin";
import { requireActiveUser } from "@/lib/supabase/server";
import { klaarinErrorMessage, type KlaarinErrorCode } from "@/features/klaarin/connection-model";
import { projectDirectoryActionSchema } from "@/features/klaarin/project-directory-model";
import { KlaarinFailure } from "@/services/klaarin/oauth";
import {
  linkKlaarinProject,
  readKlaarinProjectDirectory,
  registerKlaarinProject,
  setKlaarinProjectIgnored,
  syncKlaarinProjectDirectory,
  unlinkKlaarinProject,
} from "@/services/klaarin/project-directory";

export const runtime = "nodejs";
export const maxDuration = 40;
const headers = { "Cache-Control": "private, no-store" };

const failureCode = (error: unknown): KlaarinErrorCode =>
  error instanceof KlaarinFailure ? error.code : "task_storage";

export async function GET() {
  const auth = await requireActiveUser(["administrator", "project_manager", "management_viewer"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  try {
    const directory = await readKlaarinProjectDirectory();
    if (auth.user.role !== "administrator") {
      return NextResponse.json({
        total: directory.total,
        linked: directory.linked,
        unlinked: directory.unlinked,
        suggested: directory.suggested,
        ignored: directory.ignored,
        unavailableOrArchived: directory.unavailableOrArchived,
        lastSyncedAt: directory.lastSyncedAt,
        items: [],
        workspaceProjects: directory.workspaceProjects,
        history: [],
      }, { headers });
    }
    return NextResponse.json(directory, { headers });
  } catch (error) {
    const code = failureCode(error);
    return NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status: 503, headers });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireActiveUser(["administrator"]);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status, headers });

  try {
    if (request.headers.get("origin") !== getAppOrigin(request)) {
      return NextResponse.json({ code: "state", error: klaarinErrorMessage.state }, { status: 403, headers });
    }
    const parsed = projectDirectoryActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ error: "Provide a valid Klaarin project directory action." }, { status: 400, headers });
    }

    const input = parsed.data;
    if (input.action === "sync") {
      await syncKlaarinProjectDirectory(auth.user.id);
    } else if (input.action === "link") {
      await linkKlaarinProject({
        projectId: input.projectId,
        externalProjectId: input.externalProjectId,
        userId: auth.user.id,
        confirmReplaceExternalId: input.confirmReplaceExternalId,
      });
    } else if (input.action === "register") {
      await registerKlaarinProject({
        externalProjectId: input.externalProjectId,
        userId: auth.user.id,
        name: input.name,
        code: input.code,
        inMasterTimeline: input.inMasterTimeline,
      });
    } else if (input.action === "unlink") {
      await unlinkKlaarinProject({
        projectId: input.projectId,
        externalProjectId: input.externalProjectId,
      });
    } else if (input.action === "ignore") {
      await setKlaarinProjectIgnored({
        externalProjectId: input.externalProjectId,
        ignored: input.ignored,
        userId: auth.user.id,
      });
    }

    const directory = await readKlaarinProjectDirectory();
    return NextResponse.json(directory, { headers });
  } catch (error) {
    const code = failureCode(error);
    const status = code === "task_mapping" || code === "task_mapping_conflict" ? 409 : 503;
    return NextResponse.json({ code, error: klaarinErrorMessage[code] }, { status, headers });
  }
}
