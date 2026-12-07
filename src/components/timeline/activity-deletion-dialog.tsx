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
import type { activityDeletionImpact } from "@/features/timeline/activity-deletion";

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
  impact: ReturnType<typeof activityDeletionImpact>;
  busy: boolean;
  error: string;
  onClose: () => void;
  onContinue: () => void;
  onDelete: () => void;
}) {
  const caution = stage === "caution";
  const totals = impact.reduce(
    (sum, activity) => ({
      entries: sum.entries + activity.entries,
      notes: sum.notes + activity.notes,
      comments: sum.comments + activity.comments,
    }),
    { entries: 0, notes: 0, comments: 0 },
  );

  return (
    <Dialog
      open={stage !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <TriangleAlert
              aria-hidden="true"
              size={16}
              className={caution ? "text-warning" : "text-error"}
            />
            {caution ? "Delete Activities" : "Are you sure?"}
          </DialogTitle>
          <DialogDescription>
            {caution
              ? "You are about to enter activity deletion mode. Deleting an activity may permanently remove its associated timeline entries, notes, and comments."
              : `${impact.length} selected ${impact.length === 1 ? "activity" : "activities"} · ${totals.entries} timeline entries · ${totals.notes} activity notes · ${totals.comments} weekly comments`}
          </DialogDescription>
        </DialogHeader>
        {caution ? (
          <p className="rounded-md bg-warning/10 p-2 text-xs">
            No data will be deleted until you select activities and confirm your
            selection.
          </p>
        ) : (
          <>
            <ul
              className="max-h-[40vh] space-y-2 overflow-y-auto rounded-md border border-border p-2 text-xs"
              aria-label="Selected activities"
            >
              {impact.map((activity) => (
                <li
                  key={activity.id}
                  className="border-b border-border pb-2 last:border-0 last:pb-0"
                >
                  <p className="font-medium">{activity.name}</p>
                  <p className="text-muted-foreground">
                    {[activity.project, activity.group]
                      .filter(Boolean)
                      .join(" / ")}
                  </p>
                  {activity.blockers.map((reason) => (
                    <p key={reason} className="text-error">
                      {reason}
                    </p>
                  ))}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs font-medium text-error">
              This action cannot be undone.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="mt-2 text-xs text-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button size="sm" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          {caution ? (
            <Button size="sm" onClick={onContinue}>
              Continue
            </Button>
          ) : (
            <Button
              size="sm"
              variant="destructive"
              disabled={
                busy ||
                !impact.length ||
                impact.some((activity) => activity.blockers.length)
              }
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
