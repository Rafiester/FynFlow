import { Badge } from "@/components/ui/badge";
import type {
  DataSource,
  IntegrationMode,
  ProjectStatus,
  TaskStatus,
  WorkloadStatusLabel,
} from "@/types/domain";

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const config: Record<
    ProjectStatus,
    { label: string; variant: "success" | "info" | "warning" | "neutral" }
  > = {
    active: { label: "Active", variant: "success" },
    maintenance: { label: "Maintenance", variant: "info" },
    on_hold: { label: "On Hold", variant: "warning" },
    completed: { label: "Completed", variant: "neutral" },
    planned: { label: "Planned", variant: "info" },
  };
  const item = config[status];
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export function DataSourceBadge({ source }: { source: DataSource }) {
  const config: Record<
    DataSource,
    { label: string; variant: "success" | "neutral" | "warning" }
  > = {
    klaarin: { label: "Klaarin", variant: "success" },
    excel: { label: "Excel Baseline", variant: "neutral" },
    manual: { label: "Manual", variant: "warning" },
  };
  const item = config[source];
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export function IntegrationModeBadge({ mode }: { mode: IntegrationMode }) {
  const config: Record<
    IntegrationMode,
    { label: string; variant: "success" | "info" | "neutral" }
  > = {
    klaarin_connected: { label: "Klaarin Sync", variant: "success" },
    hybrid: { label: "Hybrid (Excel + Klaarin)", variant: "info" },
    standalone: { label: "Standalone", variant: "neutral" },
  };
  const item = config[mode];
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const config: Record<
    TaskStatus,
    {
      label: string;
      variant: "success" | "info" | "warning" | "error" | "neutral";
    }
  > = {
    completed: { label: "Completed", variant: "success" },
    active: { label: "Active", variant: "info" },
    in_review: { label: "In Review", variant: "warning" },
    planned: { label: "Planned", variant: "info" },
    blocked: { label: "Blocked", variant: "error" },
    removed: { label: "Removed", variant: "neutral" },
  };
  const item = config[status];
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export function WorkloadStatusBadge({
  status,
}: {
  status: WorkloadStatusLabel;
}) {
  const variantMap: Record<
    WorkloadStatusLabel,
    "success" | "info" | "warning" | "error" | "neutral"
  > = {
    "Within Capacity": "success",
    "Near Capacity": "warning",
    "Potential Overallocation": "error",
    "Low Recorded Allocation": "info",
    "Insufficient Data": "neutral",
  };
  return <Badge variant={variantMap[status]}>{status}</Badge>;
}
