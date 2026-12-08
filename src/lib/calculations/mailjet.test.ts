import { expect, it } from "vitest";
import { MAILJET_METRICS, type MailjetMetrics } from "@/features/mailjet/model";
import { mailjetReportMetrics } from "./mailjet";

it("uses the lifetime sent counter for delivery and the specified denominators for engagement", () => {
  const metrics = Object.fromEntries(
    Object.keys(MAILJET_METRICS).map((key) => [key, null]),
  ) as MailjetMetrics;
  Object.assign(metrics, {
    total: 120,
    sent: 110,
    delivered: 108,
    opened: 80,
    clicked: 10,
    blocked: 0,
    deferred: 4,
  });
  const rows = mailjetReportMetrics(metrics);
  expect(rows.find(({ label }) => label === "Delivered")).toMatchObject({
    count: 110,
    rate: 110 / 120,
  });
  expect(rows.find(({ label }) => label === "Opened")?.rate).toBe(80 / 110);
  expect(rows.find(({ label }) => label === "Clicked")?.rate).toBe(10 / 80);
  expect(rows.find(({ label }) => label === "Blocked")).toMatchObject({
    count: 0,
    rate: 0,
  });
  expect(rows.find(({ label }) => label === "Spam")).toMatchObject({
    count: null,
    rate: null,
  });
  expect(rows.find(({ label }) => label === "Retrying")?.rate).toBe(4 / 120);
  expect(
    mailjetReportMetrics({ ...metrics, opened: 0 }).find(
      ({ label }) => label === "Clicked",
    )?.rate,
  ).toBeNull();
});
