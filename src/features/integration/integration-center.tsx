"use client";

import dynamic from "next/dynamic";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { useAuthSession } from "@/hooks/use-auth-context";
import { cn } from "@/lib/utils/cn";
import { DAILY_SYNC_TIME_WIB, formatTimestampJakarta } from "@/lib/utils/date";
import type { KlaarinTab } from "@/features/klaarin/integration-view";
import { KlaarinConnectionCard, klaarinBadge, useKlaarinConnection } from "@/features/klaarin/connection-card";
import { KlaarinProjectDirectoryCard } from "@/features/klaarin/project-directory-card";
import { KlaarinScheduledSyncCard } from "@/features/klaarin/scheduled-sync-card";
import { KlaarinTaskCard } from "@/features/klaarin/task-card";
import { KlaarinTeamWorkloadCard } from "@/features/klaarin/team-workload-card";
import { formatStatsRetrievedAt } from "@/features/mailjet/campaign-report-model";
import { useMailjet } from "@/features/mailjet/use-mailjet";

const KlaarinWorkspace = dynamic(
  () => import("@/features/klaarin/integration-view").then((m) => m.KlaarinWorkspace),
  { ssr: false },
);

const MailjetWorkspace = dynamic(
  () => import("@/features/mailjet/integration-card").then((m) => m.MailjetWorkspace),
  { ssr: false },
);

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
  const { effectiveRole, supabaseConfigured, user } = useAuthSession();
  const canConfigureKlaarin = supabaseConfigured && effectiveRole === "administrator";
  const klaarin = useKlaarinConnection(user?.id, canConfigureKlaarin);
  const mailjet = useMailjet(undefined, localMailjet);

  const activeProjects = useMemo(
    () => (supabaseConfigured ? [] : dataset.projects.filter((p) => !p.isArchived)),
    [supabaseConfigured, dataset.projects],
  );
  const connectedProjects = useMemo(() => {
    if (supabaseConfigured) return 0;
    const activeIds = new Set(activeProjects.map((p) => p.id));
    return dataset.integrations.filter(
      (i) => activeIds.has(i.projectId) && i.klaarinProjectId !== null,
    ).length;
  }, [supabaseConfigured, activeProjects, dataset.integrations]);

  const klaarinLastStatus = dataset.syncLogs[0]?.status;
  const klaarinStatus = supabaseConfigured
    ? klaarinBadge(klaarin, canConfigureKlaarin)
    : isSyncing
      ? { label: "Syncing…", variant: "info" as const }
      : klaarinLastStatus === "failed"
        ? { label: "Mock · Sync Failed", variant: "error" as const }
        : { label: "Mock Mode", variant: "info" as const };
  const klaarinCheck = klaarin.query.data?.details?.checkedAt;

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
    <Tabs
      value={activeProvider}
      activationMode="manual"
      onValueChange={(value) => {
        if (value === "klaarin" || value === "mailjet") handleSelectProvider(value);
      }}
      className="w-full min-w-0 space-y-6"
    >
      {/* Page Heading */}
      <header>
        <h2 className="text-section font-semibold text-foreground">
          Integrations
        </h2>
        <p className="mt-1 text-body text-muted-foreground">
          Configure connected data providers and manage synchronization
          settings.
        </p>
      </header>

      <TabsList aria-label="Integration providers" className="grid grid-cols-1 gap-3 overflow-visible border-0 p-0 sm:grid-cols-2">
        <TabsTrigger
          value="klaarin"
          className="min-h-28 min-w-0 flex-col items-stretch justify-between rounded-panel border border-border bg-card p-3 text-left hover:bg-muted data-[state=active]:border-link data-[state=active]:bg-status-info-surface"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border",
                  activeProvider === "klaarin"
                    ? "border-status-info-border bg-status-info-surface text-status-info-icon"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Plug className="size-4" />
              </span>
              <div>
                <div className="text-subsection font-semibold text-foreground">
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
              <dt className="text-[11px] text-muted-foreground">{supabaseConfigured ? "Access" : "Connected"}</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {supabaseConfigured ? "Read-only" : `${connectedProjects} of ${activeProjects.length} projects`}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">Schedule</dt>
              <dd className="mt-0.5 truncate font-medium text-foreground tabular-nums">
                {supabaseConfigured
                  ? `Daily ${DAILY_SYNC_TIME_WIB} WIB`
                  : dataset.settings.sync.dailyAutoSyncEnabled
                    ? `Daily ${DAILY_SYNC_TIME_WIB} WIB`
                    : "Paused"}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px] text-muted-foreground">{supabaseConfigured ? "Last Check" : "Last Sync"}</dt>
              <dd
                className="mt-0.5 truncate font-medium text-foreground tabular-nums"
                suppressHydrationWarning
              >
                {supabaseConfigured
                  ? (klaarinCheck ? formatTimestampJakarta(klaarinCheck) : "Never")
                  : isHydrated
                  ? formatTimestampJakarta(dataset.lastSyncedAt)
                  : "07 Dec 2026, 09:00"}
              </dd>
            </div>
          </dl>
        </TabsTrigger>

        <TabsTrigger
          value="mailjet"
          className="min-h-28 min-w-0 flex-col items-stretch justify-between rounded-panel border border-border bg-card p-3 text-left hover:bg-muted data-[state=active]:border-link data-[state=active]:bg-status-info-surface"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-control border",
                  activeProvider === "mailjet"
                    ? "border-status-info-border bg-status-info-surface text-status-info-icon"
                    : "border-border bg-muted/60 text-muted-foreground",
                )}
                aria-hidden="true"
              >
                <Mail className="size-4" />
              </span>
              <div>
                <div className="text-subsection font-semibold text-foreground">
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
        </TabsTrigger>
      </TabsList>

      <TabsContent value={activeProvider}>
        {activeProvider === "klaarin" ? (
          supabaseConfigured
            ? <div className="min-w-0 space-y-4">
                <KlaarinConnectionCard state={klaarin} canConfigure={canConfigureKlaarin} />
                {canConfigureKlaarin ? <KlaarinProjectDirectoryCard key={`proj-dir-${user?.id}`} accountId={user?.id} connection={klaarin.query.data} /> : null}
                {canConfigureKlaarin ? <KlaarinTaskCard key={user?.id} accountId={user?.id} connection={klaarin.query.data} /> : null}
                {canConfigureKlaarin ? <KlaarinTeamWorkloadCard key={`workload-${user?.id}`} accountId={user?.id}
                  connection={klaarin.query.data}
                  onUpgradePermissions={() => klaarin.action.mutate("upgrade")}
                  upgrading={klaarin.action.isPending && klaarin.action.variables === "upgrade"} /> : null}
                {canConfigureKlaarin ? <KlaarinScheduledSyncCard key={`schedule-${user?.id}`} accountId={user?.id}
                  connection={klaarin.query.data} /> : null}
              </div>
            : <KlaarinWorkspace activeTab={klaarinTab} onTabChange={setKlaarinTab} />
        ) : (
          <MailjetWorkspace
            local={localMailjet}
            mailjet={mailjet}
            onDirtyChange={setMailjetDirty}
          />
        )}
      </TabsContent>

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
    </Tabs>
  );
}
