"use client";

import { ChevronDown, Download } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import { ReportSectionHeader } from "@/components/shared/reporting-tools";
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
      className="space-y-3.5"
    >
      <ReportSectionHeader
        headingId="push-performance-heading"
        title="Performance Highlights"
        description="Highest and lowest performing notifications ranked by total clicks."
        actions={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                disabled={exporting || (!top.length && !bottom.length)}
              >
                <Download className="size-3.5" aria-hidden="true" />
                <span>{exporting ? "Exporting…" : "Export Visuals"}</span>
                <ChevronDown
                  className="size-3.5 opacity-75"
                  aria-hidden="true"
                />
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
        }
      />
      {exportError ? (
        <p role="alert" className="text-xs text-error">
          Could not export the PNG. Try downloading again.
        </p>
      ) : null}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
        <RankingPanel ranking={topRanking} />
        <RankingPanel ranking={bottomRanking} />
      </div>
    </section>
  );
}
