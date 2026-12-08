import type { Metadata } from "next";
import {
  currentReportPeriod,
  periodSchema,
} from "@/features/push-notifications/model";
import { PushNotificationReportView } from "@/features/push-notifications/report-view";

export const metadata: Metadata = { title: "Push Notification Report" };

export default async function PushNotificationReportPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string | string[] }>;
}) {
  const period = periodSchema.safeParse((await searchParams).period);
  return (
    <PushNotificationReportView
      initialPeriod={period.success ? period.data : currentReportPeriod()}
    />
  );
}
