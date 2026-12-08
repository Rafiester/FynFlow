"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import type { RankedNotification } from "@/lib/calculations/push-notification-report";
import { RankingPanel } from "./ranking-panel";
import { getRankingVisual, type RankingVisual } from "./ranking-visual-data";

export function PerformanceHighlights({
  top,
  bottom,
  period,
}: {
  top: RankedNotification[];
  bottom: RankedNotification[];
  period: string;
}) {
  const topRanking = getRankingVisual("top", top);
  const bottomRanking = getRankingVisual("bottom", bottom);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);

  async function exportVisuals(rankings: RankingVisual[]) {
    setExportError(false);
    setExporting(true);
    try {
      const { downloadRankingVisuals } =
        await import("./export-ranking-visuals");
      await downloadRankingVisuals(rankings, period);
    } catch {
      setExportError(true);
    } finally {
      setExporting(false);
    }
  }

  return (
    <section
      aria-labelledby="push-performance-heading"
      className="space-y-3 pt-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="push-performance-heading"
          className="text-lg font-semibold tracking-tight"
        >
          Performance Highlights
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="xs"
              disabled={exporting || (!top.length && !bottom.length)}
            >
              <Download className="size-3.5" aria-hidden="true" />
              {exporting ? "Exporting…" : "Export Visuals"}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void exportVisuals([topRanking])}>
              Download Top 3 as PNG
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void exportVisuals([bottomRanking])}
            >
              Download Bottom 3 as PNG
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void exportVisuals([topRanking, bottomRanking])}
            >
              Download Both Charts as PNG
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {exportError ? (
        <p role="alert" className="text-xs text-error">
          Could not export the PNG. Try downloading again.
        </p>
      ) : null}
      <div className="grid min-w-0 gap-4 @[44rem]:grid-cols-2 @[44rem]:auto-rows-fr">
        <RankingPanel ranking={topRanking} />
        <RankingPanel ranking={bottomRanking} />
      </div>
    </section>
  );
}
