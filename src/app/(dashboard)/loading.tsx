export default function LoadingDashboardSection() {
  return (
    <div className="space-y-4 py-6" role="status">
      <span className="sr-only">Loading page…</span>
      <div className="h-10 w-1/3 rounded-md bg-muted" />
      <div className="h-48 rounded-md border border-border bg-muted/50" />
    </div>
  );
}
