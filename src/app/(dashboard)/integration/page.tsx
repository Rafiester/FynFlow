import type { Metadata } from "next";
import { headers } from "next/headers";
import { allowsLocalMailjet } from "@/services/mailjet/local-access";
import { IntegrationCenter } from "@/features/integration/integration-center";

export const metadata: Metadata = {
  title: "Integration Center",
};

export default async function IntegrationPage() {
  return <IntegrationCenter localMailjet={allowsLocalMailjet(await headers())} />;
}
