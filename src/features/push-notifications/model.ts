import { z } from "zod";

export const METRICS = [
  "attempts",
  "sent",
  "failed",
  "delivered",
  "clicked",
  "closed",
] as const;
export const FIELDS = [
  "name",
  "sentAt",
  "status",
  ...METRICS,
  "sourceCtr",
] as const;
export type Metric = (typeof METRICS)[number];
export type Field = (typeof FIELDS)[number];

export const LABELS = {
  no: "No",
  name: "Name",
  sentAt: "Sent At",
  status: "Status",
  attempts: "Total Attempts",
  sent: "Successfully Sent",
  failed: "Failed To Send",
  delivered: "Delivered",
  clicked: "Clicked",
  closed: "Closed",
  sourceCtr: "Source CTR",
} satisfies Record<Field | "no", string>;

export const VISIBLE_FIELDS = ["name", ...METRICS, "sourceCtr"] as const;
export const periodSchema = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/);
const uuid = z.string().uuid();
const rawCell = z.string().refine((value) => !value.includes("\0"));
const rowSchema = z
  .object({
    id: uuid,
    cells: z.record(z.enum(FIELDS), rawCell),
  })
  .strict();
export const rowsSchema = z
  .array(rowSchema)
  .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length);
export const draftSchema = z.object({
  rows: rowsSchema,
  revision: uuid.nullable(),
});
export const saveSchema = draftSchema
  .extend({ nextRevision: uuid })
  .refine((draft) => draft.revision !== draft.nextRevision);
export type ReportRow = z.infer<typeof rowSchema>;
export type ReportDraft = z.infer<typeof draftSchema>;

export function currentReportPeriod(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  return `${parts.find(({ type }) => type === "year")?.value}-${parts.find(({ type }) => type === "month")?.value}`;
}
