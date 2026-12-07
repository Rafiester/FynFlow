import type { Metadata } from "next";
import { TeamWorkloadView } from "@/components/workload/workload-view";

export const metadata: Metadata = {
  title: "Team Workload",
};

export default function WorkloadPage() {
  return <TeamWorkloadView />;
}
