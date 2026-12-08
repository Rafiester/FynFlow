import type { RankedNotification } from "@/lib/calculations/push-notification-report";

export type RankingKind = "top" | "bottom";

const rankings = {
  top: {
    title: "Top 3 Notifications",
    description: "Highest click performance",
    colors: [
      { fill: "#4F46E5", ink: "#FFFFFF" },
      { fill: "#818CF8", ink: "#171717" },
      { fill: "#B4B9F9", ink: "#171717" },
    ],
  },
  bottom: {
    title: "Bottom 3 Notifications",
    description: "Lowest click performance",
    colors: [
      { fill: "#D97706", ink: "#171717" },
      { fill: "#EBA44F", ink: "#171717" },
      { fill: "#F2CD91", ink: "#171717" },
    ],
  },
} as const;

export const formatCount = new Intl.NumberFormat("en-US");
const formatShare = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: 1,
});
export const CLICK_SHARE_LABEL = "Share of clicks within this ranking";
export const NO_RANKINGS =
  "Add a notification name and click count to see rankings.";
export const ZERO_CLICKS = "These notifications have zero clicks.";

export function getRankingVisual(
  kind: RankingKind,
  records: RankedNotification[],
) {
  const { title, description, colors } = rankings[kind];
  const total = records.reduce(
    (sum, { clicked }) => sum + BigInt(clicked),
    BigInt(0),
  );
  const highest = Math.max(0, ...records.map(({ clicked }) => clicked));
  const items = records.map((record, index) => {
    const share = total > 0 ? record.clicked / Number(total) : 0;
    const shareLabel =
      share > 0 && share < 0.001 ? "<0.1%" : formatShare.format(share);
    return {
      ...record,
      rank: index + 1,
      ...(colors[index] ?? colors[0]),
      share,
      shareLabel,
      // Narrow slices retain their percentage in the ranked list.
      labelOnSegment: share >= 0.1,
      comparison: highest ? record.clicked / highest : 0,
    };
  });
  return {
    kind,
    title,
    description,
    total,
    totalLabel: formatCount.format(total),
    items,
  };
}

export type RankingVisual = ReturnType<typeof getRankingVisual>;
export type RankingItem = RankingVisual["items"][number];

export function rankingItemCaption(item: RankingItem, hasClicks: boolean) {
  return hasClicks && !item.labelOnSegment
    ? `Clicks · ${item.shareLabel}`
    : "Clicks";
}

export function rankingTotalFontSize(label: string) {
  if (label.length > 14) return 12;
  if (label.length > 8) return 19;
  return 30;
}
