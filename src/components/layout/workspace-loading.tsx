import { BrandLogo } from "@/components/shared/brand-logo";
import { cn } from "@/lib/utils/cn";

const milestones = {
  authenticating: { percent: 0, text: "Authenticating your session…" },
  connecting: { percent: 25, text: "Connecting to your workspace…" },
  preparing: { percent: 75, text: "Preparing reporting data…" },
  ready: { percent: 100, text: "Workspace ready" },
};

export type WorkspaceLoadingStage = keyof typeof milestones;

export function WorkspaceLoading({
  stage,
  onComplete,
}: {
  stage: WorkspaceLoadingStage;
  onComplete?: () => void;
}) {
  const { percent, text } = milestones[stage];
  const ready = stage === "ready";
  return (
    <div
      aria-hidden={ready || undefined}
      onAnimationEnd={ready ? onComplete : undefined}
      className={cn(
        "fixed inset-0 z-[70] grid place-items-center bg-background px-6 font-sans",
        ready && "pointer-events-none invisible motion-safe:visible motion-safe:animate-[workspace-loader-exit_180ms_ease-out_forwards]",
      )}
    >
      <div className="w-full max-w-xs text-center">
        <BrandLogo size="lg" subtitle="Less Chaos. More Flow." className="text-left" />
        <div className="mt-8 flex items-center justify-between gap-3 text-left text-xs text-muted-foreground">
          <span role="status">{text}</span>
          <span className="tabular-nums" aria-hidden="true">{percent}%</span>
        </div>
        <div
          className="mt-2 h-1 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Workspace initialization"
          aria-valuenow={percent}
          aria-valuetext={text}
        >
          <div
            className="h-full rounded-full bg-[#EF4444] motion-safe:transition-[width] motion-safe:duration-200"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    </div>
  );
}
