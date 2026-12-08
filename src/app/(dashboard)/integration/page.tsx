import type { Metadata } from "next";
import { headers } from "next/headers";
import { allowsLocalMailjet } from "@/services/mailjet/local-access";
import { MailjetIntegrationCard } from "@/features/mailjet/integration-card";
import { IntegrationView } from "@/features/klaarin/integration-view";

export const metadata: Metadata = {
  title: "Integration",
};

export default async function IntegrationPage() {
  return (
    <div className="space-y-4">
      <IntegrationView />
      <MailjetIntegrationCard local={allowsLocalMailjet(await headers())} />
    </div>
  );
}
