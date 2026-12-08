"use client";

import {
  Pie,
  PieChart,
  ResponsiveContainer,
  type PieLabelRenderProps,
} from "recharts";
import { Card } from "@/components/ui/card";
import {
  CLICK_SHARE_LABEL,
  formatCount,
  NO_RANKINGS,
  rankingItemCaption,
  rankingTotalFontSize,
  ZERO_CLICKS,
  type RankingItem,
  type RankingVisual,
} from "./ranking-visual-data";
import styles from "./ranking-panel.module.css";

function ShareLabel({
  cx,
  cy,
  midAngle,
  innerRadius,
  outerRadius,
  payload,
}: PieLabelRenderProps) {
  const item = payload as RankingItem | undefined;
  if (!item?.labelOnSegment || typeof midAngle !== "number") return null;
  const radius = (Number(innerRadius) + Number(outerRadius)) / 2;
  const angle = (-midAngle * Math.PI) / 180;
  return (
    <text
      x={Number(cx) + radius * Math.cos(angle)}
      y={Number(cy) + radius * Math.sin(angle)}
      fill={item.ink}
      textAnchor="middle"
      dominantBaseline="central"
      className="font-sans text-[12px] font-semibold tabular-nums"
    >
      {item.shareLabel}
    </text>
  );
}

export function RankingPanel({ ranking }: { ranking: RankingVisual }) {
  const { title, description, total, totalLabel, items } = ranking;
  const hasClicks = total > 0;

  return (
    <Card className="flex min-w-0 flex-col rounded-[10px] px-5 py-5 shadow-xs @md:px-6">
      <header>
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
      </header>

      <figure className="my-4 space-y-1.5">
        <div className="relative mx-auto aspect-square w-full max-w-68">
          {hasClicks ? (
            <div
              role="img"
              aria-label={`${title} share of clicks chart, ${totalLabel} total clicks`}
              className={`absolute inset-0 ${styles.entrance}`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <PieChart accessibilityLayer={false}>
                  <Pie
                    data={items}
                    nameKey="name"
                    dataKey="clicked"
                    startAngle={90}
                    endAngle={-270}
                    innerRadius="62%"
                    outerRadius="97%"
                    cornerRadius={3}
                    stroke="var(--surface)"
                    strokeWidth={2.5}
                    label={ShareLabel}
                    labelLine={false}
                    isAnimationActive={false}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div
              aria-hidden="true"
              className="absolute inset-[1.5%] rounded-full bg-muted"
            >
              <div className="absolute inset-[18%] rounded-full bg-surface" />
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span
              className="tabular-nums-mono font-semibold leading-tight"
              style={{ fontSize: rankingTotalFontSize(totalLabel) }}
            >
              {totalLabel}
            </span>
            <span className="text-[11px] font-medium text-muted-foreground">
              Total Clicks
            </span>
          </div>
        </div>
        <figcaption className="text-center text-[11px] text-muted-foreground">
          {hasClicks
            ? CLICK_SHARE_LABEL
            : items.length
              ? ZERO_CLICKS
              : NO_RANKINGS}
        </figcaption>
      </figure>

      {items.length ? (
        <ol
          aria-label={`${title} ranked by clicks`}
          className="divide-y divide-border border-t border-border"
        >
          {items.map((item) => (
            <li
              key={item.id}
              className="grid grid-cols-[1.375rem_minmax(0,1fr)_minmax(3.375rem,auto)] items-start gap-2.5 py-2.5 last:pb-0"
            >
              <span
                aria-hidden="true"
                className="tabular-nums-mono inline-flex size-[1.375rem] items-center justify-center rounded-sm text-[11px] font-semibold"
                style={{ backgroundColor: item.fill, color: item.ink }}
              >
                {item.rank}
              </span>
              <div className="min-w-0 space-y-2">
                <p className="whitespace-pre-wrap wrap-anywhere text-sm leading-5">
                  {item.name}
                </p>
                <div
                  aria-hidden="true"
                  className="h-1 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${item.comparison * 100}%`,
                      backgroundColor: item.fill,
                    }}
                  />
                </div>
              </div>
              <div className="min-w-0 max-w-28 text-right">
                <p className="tabular-nums-mono font-semibold wrap-anywhere text-sm leading-5">
                  {formatCount.format(item.clicked)}
                </p>
                <p className="text-[10px] leading-4 text-muted-foreground">
                  {rankingItemCaption(item, hasClicks)}
                  {item.labelOnSegment ? (
                    <span className="sr-only"> · {item.shareLabel}</span>
                  ) : null}
                </p>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </Card>
  );
}
