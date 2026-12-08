"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { Mail, Plug } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { cn } from "@/lib/utils/cn";
import { DAILY_SYNC_TIME_WIB, formatTimestampJakarta } from "@/lib/utils/date";
import {
  KlaarinWorkspace,
  type KlaarinTab,
} from "@/features/klaarin/integration-view";
import { MailjetWorkspace } from "@/features/mailjet/integration-card";
import { formatStatsRetrievedAt } from "@/features/mailjet/campaign-report-model";
import { useMailjet } from "@/features/mailjet/use-mailjet";

type ProviderId = "klaarin" | "mailjet";

const countFormat = new Intl.NumberFormat("en-US");

function subscribeHash(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

function getHashSnapshot() {
  return typeof window === "undefined" ? "" : window.location.hash;
}

function getServerHashSnapshot() {
  return "";
}

export function IntegrationCenter({
  localMailjet,
}: {
  localMailjet: boolean;
}) {
  const hash = useSyncExternalStore(
    subscribeHash,
    getHashSnapshot,
    getServerHashSnapshot,
  );
  const [selectedProvider, setSelectedProvider] = useState<ProviderId | null>(
    null,
  );
  const [klaarinTab, setKlaarinTab] = useState<KlaarinTab>("projects");
  const [mailjetDirty, setMailjetDirty] = useState(false);
  const [pendingSwitch, setPendingSwitch] = useState<ProviderId | null>(null);

  const activeProvider: ProviderId =
    selectedProvider ?? (hash === "#mailjet" ? "mailjet" : "klaarin");

  const { dataset, isHydrated, isSyncing } = useReportingStore();
  const mailjet = useMailjet(undefined, localMailjet);

  const activeProjects = useMemo(
    () => dataset.projects.filter((p) => !p.isArchived),
    [dataset.projects],
  );
  const connectedProjects = useMemo(() => {
    const activeIds = new Set(activeProjects.map((p) => p.id));
    return dataset.integrations.filter(
      (i) => activeIds.has(i.projectId) && i.klaarinProjectId !== null,
    ).length;
  }, [activeProjects, dataset.integrations]);

  const klaarinLastStatus = dataset.syncLogs[0]?.status;
  const klaarinStatus = isSyncing
    ? { label: "Syncing…", variant: "info" as const }
    : klaarinLastStatus === "failed"
      ? { label: "Mock · Sync Failed", variant: "error" as const }
      : { label: "Mock Mode", variant: "info" as const };

  const mailjetStatus = mailjet.query.data?.status;
  const mailjetHasKeys =
    mailjetStatus?.credentialsConfigured ?? mailjetStatus?.connected;
  const mailjetBadge =
    mailjet.available && mailjet.query.isPending
      ? { label: "Checking…", variant: "neutral" as const }
      : mailjetStatus?.connected
        ? { label: "Connected", variant: "success" as const }
        : mailjet.query.isError
          ? { label: "Unavailable", variant: "error" as const }
          : mailjetHasKeys
            ? { label: "Ready to test", variant: "warning" as const }
            : { label: "Disconnected", variant: "neutral" as const };

  function handleSelectProvider(next: ProviderId) {
    if (next === activeProvider) return;
    if (activeProvider === "mailjet" && mailjetDirty) {
      setPendingSwitch(next);
      return;
    }
    setSelectedProvider(next);
    if (typeof window !== "undefined") {
      window.history.replaceState(
        null,
        "",
        next === "mailjet" ? "#mailjet" : window.location.pathname,
      );
    }
  }

  return (
    <div className="w-full min-w-0 space-y-5">
      {/* Compact Page Heading */}
      <header>
        <h1 className="text-[22px] font-semibold leading-tight tracking-tight text-foreground">
          Integrations
        </h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Configure connected data providers and manage synchronization
          settings.
        </p>
      </header>

      {/* Two Selectable Provider Overview Cards */}
      <div
        role="tablist"
        aria-label="Integration providers"
        className="grid grid-cols-1 gap-3.5 md:grid-cols-2"
      >
        {/* Klaarin Provider Card */}
        <button
          type="button"
          role="tab"
          aria-selected={activeProvider === "klaarin"}
          onClick={() => handleSelectProvider("klaarin")}
          className={cn(
            "flex min-h-[128px] w-full flex-col justify-between rounded-[10px] border p-4 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
            activeProvider === "klaarin"
              ? "border-primary bg-primary/[0.03] ring-1 ring-primary/25 dark:bg-primary/[0.06]"
              : "border-border bg-surface hover:border-border/80 hover:bg-muted/30",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border",
                  activeProvider === "klaarin"
                    ? "border-primary/25 bg-primary/10 text-primary"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Plug className="size-4" />
              </span>
              <div>
                <div className="text-[15.5px] font-semibold leading-snug text-foreground">
                  Klaarin
                </div>
                <div className="text-xs text-muted-foreground">
                  Project Management
                </div>
              </div>
            </div>
            <Badge variant={klaarinStatus.variant}>{klaarinStatus.label}</Badge>
          </div>

          <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5 text-xs">
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Connected</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {connectedProjects} of {activeProjects.length} projects
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Schedule</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {dataset.settings.sync.dailyAutoSyncEnabled
                  ? `Daily ${DAILY_SYNC_TIME_WIB} WIB`
                  : "Paused"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Last Sync</dt>
              <dd
                className="mt-0.5 truncate font-medium text-foreground tabular-nums"
                suppressHydrationWarning
              >
                {isHydrated
                  ? formatTimestampJakarta(dataset.lastSyncedAt)
                  : "07 Dec 2026, 09:00"}
              </dd>
            </div>
          </dl>
        </button>

        {/* Mailjet Provider Card */}
        <button
          type="button"
          role="tab"
          aria-selected={activeProvider === "mailjet"}
          onClick={() => handleSelectProvider("mailjet")}
          className={cn(
            "flex min-h-[128px] w-full flex-col justify-between rounded-[10px] border p-4 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
            activeProvider === "mailjet"
              ? "border-primary bg-primary/[0.03] ring-1 ring-primary/25 dark:bg-primary/[0.06]"
              : "border-border bg-surface hover:border-border/80 hover:bg-muted/30",
          )}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border",
                  activeProvider === "mailjet"
                    ? "border-primary/25 bg-primary/10 text-primary"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Mail className="size-4" />
              </span>
              <div>
                <div className="text-[15.5px] font-semibold leading-snug text-foreground">
                  Mailjet
                </div>
                <div className="text-xs text-muted-foreground">
                  Email Marketing
                </div>
              </div>
            </div>
            <Badge variant={mailjetBadge.variant}>{mailjetBadge.label}</Badge>
          </div>

          <dl className="mt-3.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2.5 text-xs">
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Campaigns</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {countFormat.format(mailjetStatus?.campaignCount ?? 0)}{" "}
                retrieved
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Sync Mode</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground">
                Manual only
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Last Sync</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {mailjetStatus?.lastSyncAt
                  ? formatStatsRetrievedAt(mailjetStatus.lastSyncAt)
                  : "Never"}
              </dd>
            </div>
          </dl>
        </button>
      </div>

      {/* Selected Provider Workspace */}
      <div role="tabpanel">
        {activeProvider === "klaarin" ? (
          <KlaarinWorkspace
            activeTab={klaarinTab}
            onTabChange={setKlaarinTab}
          />
        ) : (
          <MailjetWorkspace
            local={localMailjet}
            mailjet={mailjet}
            onDirtyChange={setMailjetDirty}
          />
        )}
      </div>

      {/* Unsaved Changes Confirmation when Switching Providers */}
      <Dialog
        open={pendingSwitch !== null}
        onOpenChange={(open) => !open && setPendingSwitch(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Discard unsaved credentials?</DialogTitle>
            <DialogDescription>
              You have unsaved Mailjet API credentials entered. Switching
              providers will clear those fields.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPendingSwitch(null)}
            >
              Stay Here
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const target = pendingSwitch;
                setPendingSwitch(null);
                setMailjetDirty(false);
                if (target) {
                  setSelectedProvider(target);
                  if (typeof window !== "undefined") {
                    window.history.replaceState(
                      null,
                      "",
                      target === "mailjet"
                        ? "#mailjet"
                        : window.location.pathname,
                    );
                  }
                }
              }}
            >
              Discard &amp; Switch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
