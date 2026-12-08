import {
  allowsLocalWorkspace,
  loadLocalWorkspaceDataset,
  updateLocalWorkspace,
} from "@/services/local/local-workspace-dataset";
import { z } from "zod";
import {
  hierarchicalDeletionImpact,
  withoutTimelineHierarchy,
  type TimelineDeletionSelection,
} from "@/features/timeline/activity-deletion";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import { loadSharedWorkspaceDataset } from "@/services/supabase/workspace-service";

const idList = z.array(z.string().min(1).max(255)).max(5000);

const payloadSchema = z.union([
  z.object({
    projectIds: idList.default([]),
    groupIds: idList.default([]),
    activityIds: idList.default([]),
    reviewedImpact: z.string(),
  }),
  z.object({
    ids: idList.min(1),
    reviewedImpact: z.string(),
  }),
]);

export async function DELETE(request: Request) {
  const auth = allowsLocalWorkspace(request.headers)
    ? null
    : await requireActiveUser(["administrator", "project_manager"]);
  if (auth && !auth.ok)
    return Response.json({ error: auth.error }, { status: auth.status });

  const input = payloadSchema.safeParse(await request.json().catch(() => null));
  if (!input.success)
    return Response.json(
      { error: "Select valid projects, groups, or activities to delete." },
      { status: 400 }
    );

  const selection: TimelineDeletionSelection =
    "ids" in input.data
      ? { projectIds: [], groupIds: [], activityIds: input.data.ids }
      : {
          projectIds: input.data.projectIds,
          groupIds: input.data.groupIds,
          activityIds: input.data.activityIds,
        };

  if (
    selection.projectIds.length === 0 &&
    selection.groupIds.length === 0 &&
    selection.activityIds.length === 0
  ) {
    return Response.json(
      { error: "Select at least one project, group, or activity to delete." },
      { status: 400 }
    );
  }

  try {
    const admin = auth ? createSupabaseAdminClient() : null;
    const revision = await admin?.rpc("timeline_import_revision");
    if (revision?.error) throw Error("Could not verify the workspace.");
    const dataset = auth
      ? await loadSharedWorkspaceDataset(auth.supabase)
      : await loadLocalWorkspaceDataset();
    if (!dataset) throw Error("Workspace unavailable.");
    const impact = hierarchicalDeletionImpact(dataset, selection);

    if (impact.hasBlockers) {
      const firstProjectBlocker = impact.projects.find((p) => p.blockers.length);
      const firstGroupBlocker = impact.groups.find((g) => g.blockers.length);
      const firstActivityBlocker = impact.activities.find(
        (a) => a.blockers.length
      );
      const msg = firstProjectBlocker
        ? `${firstProjectBlocker.name}: ${firstProjectBlocker.blockers.join(" ")}`
        : firstGroupBlocker
          ? `${firstGroupBlocker.name}: ${firstGroupBlocker.blockers.join(" ")}`
          : firstActivityBlocker
            ? `${firstActivityBlocker.name}: ${firstActivityBlocker.blockers.join(" ")}`
            : "Selection contains protected records.";
      return Response.json({ error: msg }, { status: 409 });
    }

    if (JSON.stringify(impact) !== input.data.reviewedImpact)
      return Response.json(
        { error: "The deletion impact changed. Review the updated selection." },
        { status: 409 }
      );

    if (!admin || !auth) {
      const saved = await updateLocalWorkspace(
        dataset.workspaceUpdatedAt ?? null,
        (base) => withoutTimelineHierarchy(base, selection),
        "delete"
      );
      return Response.json({ workspaceUpdatedAt: saved.workspaceUpdatedAt });
    }
    const result = await admin.rpc("delete_timeline_hierarchy", {
      actor: auth.user.id,
      expected: revision!.data,
      project_ids: impact.projects.map((p) => p.id),
      group_ids: impact.groups.map((g) => g.id),
      activity_ids: impact.activities.map((a) => a.id),
    });

    if (result.error)
      return Response.json(
        {
          error:
            result.error.code === "40001"
              ? "The workspace or dependencies changed. Review the updated selection."
              : "Deletion could not be completed.",
        },
        { status: result.error.code === "40001" ? 409 : 500 }
      );

    return Response.json({ workspaceUpdatedAt: result.data });
  } catch {
    return Response.json(
      { error: "Could not verify or delete the selected timeline records." },
      { status: 500 }
    );
  }
}
