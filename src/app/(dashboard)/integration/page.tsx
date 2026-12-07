import type { Metadata } from "next";
import { IntegrationView } from "@/features/klaarin/integration-view";

export const metadata: Metadata = {
  title: "Integration",
};

export default function IntegrationPage() {
  return <IntegrationView />;
}
