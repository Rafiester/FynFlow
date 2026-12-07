import { Suspense } from "react";
import type { Metadata } from "next";
import { MasterTimelineView } from "@/components/timeline/master-timeline-view";

export const metadata: Metadata = {
  title: "Master Timeline",
};

export default function TimelinePage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-md border border-border bg-surface p-6 text-xs text-muted-foreground">
          Loading Master Timeline…
        </div>
      }
    >
      <MasterTimelineView />
    </Suspense>
  );
}
