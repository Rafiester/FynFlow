import { Skeleton } from "@/components/ui/feedback";

export default function LoadingDashboardSection() {
  return (
    <div className="space-y-4" role="status">
      <span className="sr-only">Loading page…</span>
      <Skeleton className="h-control w-1/3 max-w-60" />
      <Skeleton className="h-48" />
    </div>
  );
}
