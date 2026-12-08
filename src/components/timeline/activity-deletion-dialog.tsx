"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { HierarchicalDeletionImpact } from "@/features/timeline/activity-deletion";

function formatSummaryLine(impact: HierarchicalDeletionImpact): string {
  const { projects, groups, activities, entries, notes, comments } =
    impact.totals;
  const parts: string[] = [];
  if (projects > 0) {
    parts.push(`${projects} ${projects === 1 ? "project" : "projects"}`);
  }
  if (groups > 0) {
    parts.push(`${groups} ${groups === 1 ? "group" : "groups"}`);
  }
  if (activities > 0 || parts.length === 0) {
    parts.push(
      `${activities} ${activities === 1 ? "activity" : "activities"}`
    );
  }
  return `${parts.join(", ")} · ${entries} timeline entries · ${notes} activity notes · ${comments} weekly comments`;
}

export function ActivityDeletionDialog({
  stage,
  impact,
  busy,
  error,
  onClose,
  onContinue,
  onDelete,
}: {
  stage: "caution" | "confirm" | null;
  impact: HierarchicalDeletionImpact;
  busy: boolean;
  error: string;
  onClose: () => void;
  onContinue: () => void;
  onDelete: () => void;
}) {
  const caution = stage === "caution";

  return (
    <Dialog
      open={stage !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent className="max-w-lg rounded-[10px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <TriangleAlert
              aria-hidden="true"
              size={16}
              className={caution ? "text-warning" : "text-error"}
            />
            {caution ? "Delete Timeline Items" : "Are you sure?"}
          </DialogTitle>
          <DialogDescription>
            {caution
              ? "Select individual activities, activity groups, or entire projects to remove from Master Timeline. Deleting items removes their eligible timeline entries, notes, and comments while keeping project master data, aliases, and integrations intact in Settings."
              : formatSummaryLine(impact)}
          </DialogDescription>
        </DialogHeader>

        {caution ? (
          <p className="rounded-md bg-warning/10 p-2.5 text-xs text-foreground">
            No data will be deleted until you review your selection and confirm
            in the final step.
          </p>
        ) : (
          <>
            {impact.hasBlockers ? (
              <div
                role="alert"
                className="rounded-md border border-error/30 bg-error/10 p-2.5 text-xs text-error"
              >
                Protected records prevent deleting part of this selection. Close
                this dialog to uncheck blocked items, or keep protected items in
                your timeline.
              </div>
            ) : null}

            <div
              className="max-h-[42vh] space-y-3 overflow-y-auto rounded-md border border-border p-2.5 text-xs"
              data-lenis-prevent
            >
              {impact.projects.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Selected Projects ({impact.projects.length}) — Removed from
                    Master Timeline
                  </div>
                  <ul
                    className="space-y-1.5"
                    aria-label="Selected projects for removal"
                  >
                    {impact.projects.map((proj) => (
                      <li
                        key={proj.id}
                        className="rounded border border-border/80 bg-muted/30 p-2"
                      >
                        <p className="font-medium text-foreground">{proj.name}</p>
                        <p className="text-muted-foreground">
                          {proj.groupCount} groups · {proj.activityCount}{" "}
                          activities · {proj.entries} entries (Settings &amp;
                          aliases preserved)
                        </p>
                        {proj.blockers.map((reason) => (
                          <p key={reason} className="mt-0.5 text-error">
                            {reason}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {impact.groups.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Selected Activity Groups ({impact.groups.length})
                  </div>
                  <ul
                    className="space-y-1.5"
                    aria-label="Selected activity groups for deletion"
                  >
                    {impact.groups.map((grp) => (
                      <li
                        key={grp.id}
                        className="rounded border border-border/80 bg-muted/20 p-2"
                      >
                        <p className="font-medium text-foreground">{grp.name}</p>
                        <p className="text-muted-foreground">
                          {grp.projectName} · {grp.activityCount} activities ·{" "}
                          {grp.entries} entries
                        </p>
                        {grp.blockers.map((reason) => (
                          <p key={reason} className="mt-0.5 text-error">
                            {reason}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {impact.activities.length > 0 ? (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Selected Activities ({impact.activities.length})
                  </div>
                  <ul
                    className="space-y-1.5"
                    aria-label="Selected activities"
                  >
                    {impact.activities.map((activity) => (
                      <li
                        key={activity.id}
                        className="border-b border-border pb-1.5 last:border-0 last:pb-0"
                      >
                        <p className="font-medium text-foreground">
                          {activity.name}
                        </p>
                        <p className="text-muted-foreground">
                          {[activity.project, activity.group]
                            .filter(Boolean)
                            .join(" / ")}
                          {activity.entries > 0 ||
                          activity.notes > 0 ||
                          activity.comments > 0
                            ? ` · ${activity.entries} entries · ${activity.notes} notes · ${activity.comments} comments`
                            : ""}
                        </p>
                        {activity.blockers.map((reason) => (
                          <p key={reason} className="text-error">
                            {reason}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            <p className="text-xs font-medium text-error">
              This action permanently deletes the selected timeline records and
              cannot be undone.
            </p>
          </>
        )}

        {error && (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        )}

        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>
            {caution ? "Cancel" : "Adjust Selection"}
          </Button>
          {caution ? (
            <Button size="sm" onClick={onContinue}>
              Continue
            </Button>
          ) : (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy || impact.isEmpty || impact.hasBlockers}
              onClick={onDelete}
            >
              {busy ? "Deleting…" : "Delete Permanently"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
