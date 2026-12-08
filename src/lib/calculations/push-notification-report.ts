import {
  METRICS,
  type Field,
  type Metric,
  type ReportRow,
} from "@/features/push-notifications/model";
import {
  parseCount,
  parseSentAt,
  parseSourceCtr,
} from "@/features/push-notifications/source-values";

type Counts = Record<Metric, number | null>;
const EMPTY_COUNTS: Counts = {
  attempts: null,
  sent: null,
  failed: null,
  delivered: null,
  clicked: null,
  closed: null,
};

export const CTR_DESCRIPTION =
  "Workbook CTR = (Clicked + Closed) / Delivered. Ordinary click rate uses Clicked / Delivered.";

export function calculateNotification(row: ReportRow) {
  const { cells } = row;
  const counts = { ...EMPTY_COUNTS };
  const errors: Partial<Record<Field, string>> = {};
  const warnings: string[] = [];
  for (const metric of METRICS) {
    const raw = cells[metric]?.trim();
    if (!raw) continue;
    counts[metric] = parseCount(raw);
    if (counts[metric] === null)
      errors[metric] = "Enter an unambiguous, non-negative whole number.";
  }

  let derived: Metric | undefined;
  const identity = ["attempts", "sent", "failed"] as const;
  const missing = identity.filter((field) => !cells[field]?.trim());
  const { attempts, sent, failed } = counts;
  const target = missing[0];
  if (
    missing.length === 1 &&
    target &&
    identity.every((field) => !errors[field])
  ) {
    const value =
      target === "attempts"
        ? sent! + failed!
        : target === "sent"
          ? attempts! - failed!
          : attempts! - sent!;
    if (value >= 0 && Number.isSafeInteger(value)) {
      counts[target] = value;
      derived = target;
    } else {
      warnings.push(
        "Attempts, Sent and Failed cannot reconcile to a valid count.",
      );
    }
  } else if (
    attempts !== null &&
    sent !== null &&
    failed !== null &&
    attempts !== sent + failed
  ) {
    warnings.push("Attempts differs from Sent + Failed.");
  }

  const { delivered, clicked, closed } = counts;
  if (counts.sent !== null && delivered !== null && delivered > counts.sent) {
    warnings.push("Delivered exceeds Successfully Sent.");
  }
  const ctr =
    delivered && clicked !== null && closed !== null
      ? (clicked + closed) / delivered
      : null;
  if (ctr !== null && ctr > 1) {
    warnings.push("Workbook CTR exceeds 100%.");
  } else if (
    delivered !== null &&
    ((clicked ?? 0) > delivered || (closed ?? 0) > delivered)
  ) {
    warnings.push("Clicked or Closed exceeds Delivered.");
  }
  const sentAt = cells.sentAt?.trim() ? parseSentAt(cells.sentAt) : null;
  if (cells.sentAt?.trim() && !sentAt)
    errors.sentAt = "Use an unambiguous date/time or Excel serial.";
  const sourceCtr = cells.sourceCtr?.trim()
    ? parseSourceCtr(cells.sourceCtr)
    : null;
  if (cells.sourceCtr?.trim() && sourceCtr === null)
    errors.sourceCtr = "Use a percentage or a fractional ratio below 1.";
  const ctrDiffers =
    sourceCtr !== null &&
    ctr !== null &&
    Math.round(ctr * 1000) !== Math.round(sourceCtr * 1000);

  return { counts, derived, ctr, ctrDiffers, errors, warnings, sentAt };
}

export type RankedNotification = { id: string; name: string; clicked: number };

export function calculatePushReport(rows: ReportRow[], period: string) {
  const totals: Record<Metric, number | bigint | null> = { ...EMPTY_COUNTS };
  const missing = Object.fromEntries(
    METRICS.map((metric) => [metric, 0]),
  ) as Record<Metric, number>;
  const ranked: (RankedNotification & { order: number })[] = [];
  let notifications = 0;
  let activeRows = 0;
  let ctrRows = 0;
  let ctrNumerator = 0;
  let ctrDenominator = 0;
  let dateMismatches = 0;
  const details = rows.map((row, order) => {
    const detail = calculateNotification(row);
    const name = row.cells.name ?? "";
    const named = Boolean(name.trim());
    if (named) notifications += 1;
    if (Object.values(row.cells).some((value) => value.trim())) activeRows += 1;
    for (const metric of METRICS) {
      const count = detail.counts[metric];
      if (count !== null) {
        const total = totals[metric] ?? 0;
        totals[metric] =
          typeof total === "number" && total <= Number.MAX_SAFE_INTEGER - count
            ? total + count
            : BigInt(total) + BigInt(count);
      } else if (named) {
        missing[metric] += 1;
      }
    }
    const { clicked, closed, delivered } = detail.counts;
    if (named && clicked !== null)
      ranked.push({ id: row.id, name, clicked, order });
    if (delivered && clicked !== null && closed !== null) {
      ctrRows += 1;
      ctrNumerator += clicked + closed;
      ctrDenominator += delivered;
    }
    if (detail.sentAt && detail.sentAt.period !== period) dateMismatches += 1;
    return detail;
  });
  const byOrder = (a: (typeof ranked)[number], b: (typeof ranked)[number]) =>
    a.order - b.order;
  const top = [...ranked]
    .sort((a, b) => b.clicked - a.clicked || byOrder(a, b))
    .slice(0, 3);
  const bottom = ranked
    .sort((a, b) => a.clicked - b.clicked || byOrder(a, b))
    .slice(0, 3);
  return {
    details,
    totals,
    missing,
    notifications,
    dateMismatches,
    top,
    bottom,
    ctrRows,
    activeRows,
    ctr: ctrDenominator ? ctrNumerator / ctrDenominator : null,
  };
}
