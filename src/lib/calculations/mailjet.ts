import type { MailjetMetrics } from "@/features/mailjet/model";

export function mailjetReportMetrics(counts: MailjetMetrics) {
  // Existing snapshots store the lifetime MessageSentCount in sent.
  const delivered = counts.sent;
  const {
    total,
    opened,
    clicked,
    softBounced,
    hardBounced,
    blocked,
    unsubscribed,
    spam,
    deferred,
  } = counts;
  const rate = (count: number | null, denominator: number | null) =>
    count === null || denominator === null || denominator === 0
      ? null
      : count / denominator;

  return [
    { label: "Total Email Sent", count: total, rate: null },
    { label: "Delivered", count: delivered, rate: rate(delivered, total) },
    { label: "Opened", count: opened, rate: rate(opened, delivered) },
    { label: "Clicked", count: clicked, rate: rate(clicked, opened) },
    {
      label: "Soft Bounced",
      count: softBounced,
      rate: rate(softBounced, total),
    },
    {
      label: "Hard Bounced",
      count: hardBounced,
      rate: rate(hardBounced, total),
    },
    { label: "Blocked", count: blocked, rate: rate(blocked, total) },
    {
      label: "Unsub",
      count: unsubscribed,
      rate: rate(unsubscribed, delivered),
    },
    { label: "Spam", count: spam, rate: rate(spam, delivered) },
    { label: "Retrying", count: deferred, rate: rate(deferred, total) },
  ];
}
