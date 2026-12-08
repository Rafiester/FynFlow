import { z } from "zod";

export const mailjetPeriodSchema = z
  .string()
  .regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
export const credentialsSchema = z
  .object({
    apiKey: z
      .string()
      .trim()
      .regex(/^[\x21-\x39\x3B-\x7E]{1,256}$/),
    secretKey: z
      .string()
      .trim()
      .regex(/^[\x21-\x7E]{1,256}$/),
  })
  .strict();
export type MailjetCredentials = z.infer<typeof credentialsSchema>;

export const mailjetActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("test"),
    credentials: credentialsSchema.optional(),
  }),
  z.object({ action: z.literal("save"), credentials: credentialsSchema }),
  z.object({ action: z.literal("disconnect") }),
  z.object({
    action: z.literal("sync"),
    period: mailjetPeriodSchema.optional(),
  }),
]);

export const MAILJET_METRICS = {
  total: "Total processed messages",
  sent: "Sent messages",
  delivered: "Delivered",
  opened: "Messages opened",
  clicked: "Messages clicked",
  softBounced: "Soft bounces",
  hardBounced: "Hard bounces",
  blocked: "Blocked",
  unsubscribed: "Messages with an unsubscribe",
  spam: "Messages reported as spam",
  deferred: "Retrying or deferred",
  queued: "Queued",
  openEvents: "Total open events",
  clickEvents: "Total click events",
  unsubscribeEvents: "Total unsubscribe events",
  spamEvents: "Total spam events",
} as const;

export type MailjetMetrics = Record<
  keyof typeof MAILJET_METRICS,
  number | null
>;
export type MailjetCampaign = {
  id: string;
  name: string | null;
  subject: string | null;
  originalSentAt: string | null;
  sentAt: string | null;
  status: string | null;
  senderName: string | null;
  senderEmail: string | null;
  metrics: MailjetMetrics;
};
export type SavedMailjetCampaign = MailjetCampaign & {
  statsRetrievedAt: string;
};

export type MailjetSyncProgress =
  | { stage: "connecting" }
  | { stage: "campaigns"; scanned: number }
  | { stage: "statistics"; completed: number; total: number }
  | { stage: "saving" | "finalizing"; total: number };

export type MailjetSyncFailure = { at: string; message: string };
export type MailjetSyncEvent =
  | { type: "progress"; progress: MailjetSyncProgress; startedAt: string }
  | { type: "complete"; count: number }
  | { type: "failure"; message: string };

export type MailjetStatus = {
  syncStartedAt?: string;
  lastFailure?: MailjetSyncFailure;
  secureStorage?: boolean;
  progress?: MailjetSyncProgress;
  connected: boolean;
  credentialsConfigured?: boolean;
  verifiedAt: string | null;
  lastSyncAt: string | null;
  campaignCount: number;
  syncing: boolean;
  encryptionReady: boolean;
};

const periodFormatter = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Jakarta",
  year: "numeric",
  month: "2-digit",
});
export function mailjetReportPeriod(date = new Date()): string {
  const parts = periodFormatter.formatToParts(date);
  return `${parts.find(({ type }) => type === "year")?.value}-${parts.find(({ type }) => type === "month")?.value}`;
}
