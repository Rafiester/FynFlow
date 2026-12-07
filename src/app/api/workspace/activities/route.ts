import { z } from "zod";
import { activityDeletionImpact } from "@/features/timeline/activity-deletion";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import { loadSharedWorkspaceDataset } from "@/services/supabase/workspace-service";

const selection = z.object({
  ids: z.array(z.string().min(1).max(255)).min(1).max(5000),
  reviewedImpact: z.string(),
});

export async function DELETE(request: Request) {
  const auth = await requireActiveUser(["administrator", "project_manager"]);
  if (!auth.ok)
    return Response.json({ error: auth.error }, { status: auth.status });
  const input = selection.safeParse(await request.json().catch(() => null));
  if (!input.success)
    return Response.json(
      { error: "Select valid activities to delete." },
      { status: 400 },
    );
  try {
    const admin = createSupabaseAdminClient();
    const revision = await admin.rpc("timeline_import_revision");
    if (revision.error) throw Error("Could not verify the workspace.");
    const dataset = await loadSharedWorkspaceDataset(auth.supabase);
    const impact = activityDeletionImpact(dataset, input.data.ids);
    const blocker = impact.find((activity) => activity.blockers.length);
    if (blocker)
      return Response.json(
        { error: `${blocker.name}: ${blocker.blockers.join(" ")}` },
        { status: 409 },
      );
    if (JSON.stringify(impact) !== input.data.reviewedImpact)
      return Response.json(
        { error: "The deletion impact changed. Review the updated selection." },
        { status: 409 },
      );
    const result = await admin.rpc("delete_timeline_activities", {
      actor: auth.user.id,
      expected: revision.data,
      activity_ids: impact.map((activity) => activity.id),
    });
    if (result.error)
      return Response.json(
        {
          error:
            result.error.code === "40001"
              ? "The workspace or dependencies changed. Review the updated selection."
              : "Activity deletion could not be completed.",
        },
        { status: result.error.code === "40001" ? 409 : 500 },
      );
    return Response.json({ workspaceUpdatedAt: result.data });
  } catch {
    return Response.json(
      { error: "Could not verify or delete the selected activities." },
      { status: 500 },
    );
  }
}
