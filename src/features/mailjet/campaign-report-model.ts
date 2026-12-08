import { mailjetReportMetrics } from "@/lib/calculations/mailjet";
import type { SavedMailjetCampaign } from "./model";

export const REPORT_NOTE =
  "Notes: Campaign statistics are dynamic and may change as recipients continue to open and interact with sent emails.";
export const REPORT_HEADERS = ["Metric", "Percentage", "Count"] as const;
export const REPORT_WIDTH = 1920;
export const REPORT_HEIGHT = 1080;
export const CREATIVE_BOX = { x: 48, y: 48, w: 788, h: 984 };
export const STATISTICS_BOX = { x: 872, y: 48, w: 1000, h: 984 };
export const TABLE_COLUMNS = [0.49, 0.23, 0.28] as const;
const jakarta = { timeZone: "Asia/Jakarta" };
const dateFormat = new Intl.DateTimeFormat("id-ID", {
  ...jakarta,
  day: "numeric",
  month: "long",
  year: "numeric",
});
const retrievedAtFormat = new Intl.DateTimeFormat("en-GB", {
  ...jakarta,
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatStatsRetrievedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const parts = Object.fromEntries(
    retrievedAtFormat.formatToParts(date).map((part) => [part.type, part.value]),
  );
  if (!parts.day || !parts.month || !parts.year || !parts.hour || !parts.minute)
    return value;
  return `${parts.day} ${parts.month} ${parts.year}, ${parts.hour}:${parts.minute} WIB`;
}
const fileDateFormat = new Intl.DateTimeFormat("sv-SE", {
  ...jakarta,
  dateStyle: "short",
});
const counts = new Intl.NumberFormat("en-US");
const rates = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function makeCampaignReport(campaign: SavedMailjetCampaign) {
  const name = campaign.name ?? campaign.subject ?? `Campaign ${campaign.id}`;
  const date = campaign.sentAt ? new Date(campaign.sentAt) : null;
  const publishDate = date ? dateFormat.format(date) : "—";
  return {
    id: campaign.id,
    name,
    sentAt: campaign.sentAt,
    publishDate: `PUBLISH DATE : ${publishDate}`,
    statsRetrievedAt: formatStatsRetrievedAt(campaign.statsRetrievedAt),
    rows: mailjetReportMetrics(campaign.metrics).map(
      ({ label, count, rate }): [string, string, string] => [
        label,
        rate === null ? "—" : rates.format(rate),
        count === null ? "—" : counts.format(count),
      ],
    ),
    filename: `${date ? fileDateFormat.format(date) : "Undated"}_${
      name
        .normalize("NFKC")
        .replace(/[^\p{Letter}\p{Number}-]+/gu, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 85) || "Campaign"
    }_${campaign.id}`,
  };
}

export type CampaignReport = ReturnType<typeof makeCampaignReport>;
export type CapturedCreative = {
  image: Blob | null;
  width: number;
  height: number;
  fullImage?: Blob;
  croppedToCta: boolean;
};
export type PreparedCampaignReport = {
  report: CampaignReport;
  creative?: CapturedCreative;
  reason?: string;
};

export function sortedCampaignReports(campaigns: SavedMailjetCampaign[]) {
  return campaigns
    .map(makeCampaignReport)
    .sort(
      (a, b) =>
        (b.sentAt ?? "").localeCompare(a.sentAt ?? "") ||
        a.id.localeCompare(b.id),
    );
}

export function reportBatchFilename(period: string) {
  const label = /^\d{4}-\d\d$/.test(period)
    ? new Intl.DateTimeFormat("en-US", {
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
        .format(new Date(`${period}-01T00:00:00Z`))
        .replace(" ", "_")
    : "All_Months";
  return `Email_Marketing_Report_${label}`;
}
