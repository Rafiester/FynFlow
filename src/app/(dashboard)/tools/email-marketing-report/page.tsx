import type { Metadata } from "next";
import { headers } from "next/headers";
import { allowsLocalMailjet } from "@/services/mailjet/local-access";
import { CampaignReportView } from "@/features/mailjet/campaign-report-view";
import { mailjetReportPeriod } from "@/features/mailjet/model";

export const metadata: Metadata = {
  title: "Email Marketing Report",
};

export default async function EmailMarketingReportPage() {
  return (
    <CampaignReportView
      initialPeriod={mailjetReportPeriod()}
      local={allowsLocalMailjet(await headers())}
    />
  );
}
