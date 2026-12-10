"use client";

import { useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, EyeOff, FolderGit2, Link2, Plus, RefreshCw, Unlink2 } from "lucide-react";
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
import { SectionMessage } from "@/components/ui/feedback";
import { NativeSelect, SearchInput, Input } from "@/components/ui/input";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { klaarinErrorMessage, type KlaarinConnectionSummary } from "./connection-model";
import type {
  KlaarinProjectDirectoryItem,
  KlaarinProjectDirectorySummary,
  ProjectDirectoryAction,
  ProjectMappingStatus,
} from "./project-directory-model";

const endpoint = "/api/workspace/klaarin/projects";
const fieldLabel = "grid gap-1 text-xs font-medium text-foreground";
const timestamp = (value: string | null | undefined) => (value ? formatTimestampJakarta(value) : "Never");

function mappingBadge(status: ProjectMappingStatus): {
  label: string;
  variant: "success" | "warning" | "info" | "neutral" | "error";
} {
  switch (status) {
    case "linked":
      return { label: "Linked", variant: "success" };
    case "suggested":
      return { label: "Suggested Match", variant: "info" };
    case "ambiguous":
      return { label: "Needs Review", variant: "warning" };
    case "ignored":
      return { label: "Ignored", variant: "neutral" };
    case "archived_unavailable":
      return { label: "Archived / Unavailable", variant: "warning" };
    case "unlinked":
    default:
      return { label: "Unlinked", variant: "neutral" };
  }
}

function externalStatusVariant(status: string | null, isUnavailable: boolean): "success" | "warning" | "info" | "neutral" {
  if (isUnavailable) return "warning";
  const norm = (status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (norm === "completed" || norm === "done") return "success";
  if (norm === "in_progress" || norm === "active") return "info";
  if (norm === "on_hold" || norm === "paused" || norm === "archived") return "warning";
  return "neutral";
}

type ModalState =
  | { kind: "link"; item: KlaarinProjectDirectoryItem; preselectedProjectId: string }
  | { kind: "remap"; item: KlaarinProjectDirectoryItem }
  | { kind: "register"; item: KlaarinProjectDirectoryItem }
  | { kind: "unlink"; item: KlaarinProjectDirectoryItem }
  | { kind: "ignore"; item: KlaarinProjectDirectoryItem; targetIgnored: boolean };

export function KlaarinProjectDirectoryCard({
  accountId,
  connection,
}: {
  accountId: string | undefined;
  connection: KlaarinConnectionSummary | undefined;
}) {
  const queryClient = useQueryClient();
  const { reloadWorkspace } = useReportingStore();
  const queryKey = ["klaarin-project-directory", accountId];

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | ProjectMappingStatus>("all");
  const [notice, setNotice] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);

  const [targetProjectId, setTargetProjectId] = useState("");
  const [registerName, setRegisterName] = useState("");
  const [registerCode, setRegisterCode] = useState("");
  const [registerVisibleInTimeline, setRegisterVisibleInTimeline] = useState(false);

  const connected = Boolean(
    connection?.details &&
    !connection.error &&
    (!connection.accessTokenExpired || connection.refreshSupported),
  );

  const query = useQuery({
    queryKey,
    retry: false,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<KlaarinProjectDirectorySummary> => {
      const response = await fetch(endpoint, { signal, cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw Error(body.error ?? "Could not load Klaarin project directory.");
      return body;
    },
  });

  const mutation = useMutation({
    mutationFn: async (payload: ProjectDirectoryAction): Promise<KlaarinProjectDirectorySummary> => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await response.json();
      if (!response.ok) {
        throw Error(body.error ?? "Project directory operation failed.");
      }
      return body;
    },
    onSuccess: async (nextData, payload) => {
      queryClient.setQueryData(queryKey, nextData);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["klaarin-tasks"] }),
        queryClient.invalidateQueries({ queryKey: ["klaarin-automation-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["overview-dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] }),
      ]);
      if (payload.action === "link" || payload.action === "register" || payload.action === "unlink") {
        await reloadWorkspace(true);
      }
    },
  });

  const data = query.data;
  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items ?? []).filter((item) => {
      if (statusFilter !== "all" && item.mappingStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        String(item.externalProjectId).includes(q) ||
        (item.linkedProject?.projectName.toLowerCase().includes(q) ?? false) ||
        (item.suggestedMatch?.projectName.toLowerCase().includes(q) ?? false)
      );
    });
  }, [data?.items, search, statusFilter]);

  const unlinkedLocalProjects = useMemo(
    () => (data?.workspaceProjects ?? []).filter((p) => !p.isArchived && p.mappingStatus === "unmapped"),
    [data?.workspaceProjects],
  );
  const activeLocalProjects = useMemo(
    () => (data?.workspaceProjects ?? []).filter((p) => !p.isArchived),
    [data?.workspaceProjects],
  );
  const selectedRemapTarget = useMemo(
    () => activeLocalProjects.find((p) => p.projectId === targetProjectId) ?? null,
    [activeLocalProjects, targetProjectId],
  );
  const selectedLinkTarget = useMemo(
    () => activeLocalProjects.find((p) => p.projectId === targetProjectId) ?? null,
    [activeLocalProjects, targetProjectId],
  );

  function openLinkModal(item: KlaarinProjectDirectoryItem, preselected = "") {
    setNotice(null);
    setTargetProjectId(preselected);
    setModal({ kind: "link", item, preselectedProjectId: preselected });
  }

  function openRemapModal(item: KlaarinProjectDirectoryItem) {
    setNotice(null);
    setTargetProjectId(item.linkedProject?.projectId ?? "");
    setModal({ kind: "remap", item });
  }

  function openRegisterModal(item: KlaarinProjectDirectoryItem) {
    setNotice(null);
    setRegisterName(item.name);
    setRegisterCode("");
    setRegisterVisibleInTimeline(false);
    setModal({ kind: "register", item });
  }

  async function handleSyncProjects() {
    setNotice(null);
    try {
      const updated = await mutation.mutateAsync({ action: "sync" });
      setNotice({
        tone: "success",
        text: `Synchronized ${updated.total} Klaarin projects cleanly. Existing approved mappings and Master Timeline records preserved.`,
      });
    } catch (error) {
      setNotice({
        tone: "warning",
        text: error instanceof Error ? error.message : klaarinErrorMessage.provider,
      });
    }
  }

  async function confirmModal() {
    if (!modal) return;
    setNotice(null);
    try {
      if (modal.kind === "link") {
        const target = selectedLinkTarget;
        if (!target) return;
        await mutation.mutateAsync({
          action: "link",
          projectId: target.projectId,
          externalProjectId: modal.item.externalProjectId,
          confirmReplaceExternalId: target.externalProjectId ?? undefined,
        });
        setNotice({
          tone: "success",
          text: `Approved mapping: "${modal.item.name}" → "${target.projectName}".`,
        });
      } else if (modal.kind === "remap") {
        const target = selectedRemapTarget;
        if (!target || !modal.item.linkedProject) return;
        if (target.projectId === modal.item.linkedProject.projectId) {
          setModal(null);
          return;
        }
        // Detach old local project from external project, then link new local project safely.
        await mutation.mutateAsync({
          action: "unlink",
          projectId: modal.item.linkedProject.projectId,
          externalProjectId: modal.item.externalProjectId,
        });
        await mutation.mutateAsync({
          action: "link",
          projectId: target.projectId,
          externalProjectId: modal.item.externalProjectId,
          confirmReplaceExternalId: target.externalProjectId ?? undefined,
        });
        setNotice({
          tone: "success",
          text: `Remapped "${modal.item.name}" to "${target.projectName}". Historical Master Timeline records preserved.`,
        });
      } else if (modal.kind === "register") {
        await mutation.mutateAsync({
          action: "register",
          externalProjectId: modal.item.externalProjectId,
          name: registerName.trim() || undefined,
          code: registerCode.trim() || undefined,
          inMasterTimeline: registerVisibleInTimeline,
        });
        setNotice({
          tone: "success",
          text: `Registered "${registerName.trim() || modal.item.name}" in FynFlow${registerVisibleInTimeline ? " and enabled in Master Timeline" : " (hidden from Master Timeline by default)"}.`,
        });
      } else if (modal.kind === "unlink" && modal.item.linkedProject) {
        await mutation.mutateAsync({
          action: "unlink",
          projectId: modal.item.linkedProject.projectId,
          externalProjectId: modal.item.externalProjectId,
        });
        setNotice({
          tone: "success",
          text: `Unlinked "${modal.item.name}" from "${modal.item.linkedProject.projectName}". All historical Master Timeline records preserved.`,
        });
      } else if (modal.kind === "ignore") {
        await mutation.mutateAsync({
          action: "ignore",
          externalProjectId: modal.item.externalProjectId,
          ignored: modal.targetIgnored,
        });
        setNotice({
          tone: "success",
          text: modal.targetIgnored
            ? `Ignored "${modal.item.name}" — excluded from unlinked alerts.`
            : `Restored "${modal.item.name}" to active discovery queue.`,
        });
      }
      setModal(null);
    } catch (error) {
      setNotice({
        tone: "warning",
        text: error instanceof Error ? error.message : "Could not complete project mapping update.",
      });
    }
  }

  return (
    <section
      aria-labelledby="klaarin-projects-heading"
      className="min-w-0 space-y-4 rounded-panel border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="klaarin-projects-heading" className="text-subsection font-semibold">
            Projects Directory &amp; Mapping
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Last successful project sync: {timestamp(data?.lastSyncedAt)} · Approved mappings remain separate from Master Timeline visibility.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="default"
            disabled={!connected || mutation.isPending}
            loading={mutation.isPending && mutation.variables?.action === "sync"}
            onClick={() => void handleSyncProjects()}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            <span>Sync Projects</span>
          </Button>
        </div>
      </div>

      {notice ? <SectionMessage tone={notice.tone} role="status">{notice.text}</SectionMessage> : null}
      {query.error ? (
        <SectionMessage tone="warning" role="status">{query.error.message}</SectionMessage>
      ) : null}

      {/* Summary metrics bar */}
      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total Discovered", value: data?.total ?? 0, filter: "all" as const },
          { label: "Linked", value: data?.linked ?? 0, filter: "linked" as const },
          { label: "Suggested", value: data?.suggested ?? 0, filter: "suggested" as const },
          { label: "Unlinked", value: data?.unlinked ?? 0, filter: "unlinked" as const },
          { label: "Ignored", value: data?.ignored ?? 0, filter: "ignored" as const },
          { label: "Unavailable / Arch.", value: data?.unavailableOrArchived ?? 0, filter: "archived_unavailable" as const },
        ].map((metric) => {
          const active = statusFilter === metric.filter;
          return (
            <button
              key={metric.label}
              type="button"
              onClick={() => setStatusFilter(metric.filter)}
              className={`rounded-control border px-3 py-2 text-left transition-colors ${
                active
                  ? "border-primary bg-primary-subtle/70 text-foreground"
                  : "border-border bg-muted/30 hover:bg-muted/60"
              }`}
            >
              <div className="text-[11px] text-muted-foreground">{metric.label}</div>
              <div className="mt-0.5 text-base font-semibold tabular-nums">{metric.value}</div>
            </button>
          );
        })}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            aria-label="Search Klaarin or FynFlow projects"
            placeholder="Search projects or #ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-56 text-xs"
          />
          <NativeSelect
            aria-label="Filter by mapping status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | ProjectMappingStatus)}
            className="h-8 text-xs"
          >
            <option value="all">All statuses</option>
            <option value="linked">Linked</option>
            <option value="suggested">Suggested matches</option>
            <option value="ambiguous">Ambiguous matches</option>
            <option value="unlinked">Unlinked</option>
            <option value="ignored">Ignored</option>
            <option value="archived_unavailable">Archived / Unavailable</option>
          </NativeSelect>
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          Showing {items.length} of {data?.total ?? 0} projects
        </span>
      </div>

      {/* Unified Project Directory Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Klaarin project directory"
        aria-busy={query.isFetching || mutation.isPending}
        className="overflow-auto rounded-panel border border-border"
      >
        <table className="w-full min-w-[54rem] border-collapse text-left text-xs">
          <thead className="border-b border-border bg-muted/60 text-text-secondary">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Klaarin Project</th>
              <th scope="col" className="px-3 py-2 font-medium">Linked FynFlow Project</th>
              <th scope="col" className="px-3 py-2 font-medium">External Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Data Source</th>
              <th scope="col" className="px-3 py-2 font-medium">Mapping Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Last Synchronized</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.map((item) => {
              const badge = mappingBadge(item.mappingStatus);
              return (
                <tr key={item.externalProjectId} className="hover:bg-muted/30">
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-foreground">{item.name}</div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          #{item.externalProjectId}
                          {item.startDate ? ` · Start ${item.startDate}` : ""}
                          {item.deadline ? ` · Due ${item.deadline}` : ""}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-top">
                    {item.linkedProject ? (
                      <div>
                        <div className="font-medium text-foreground">
                          {item.linkedProject.projectName}{" "}
                          <span className="font-mono text-[11px] text-muted-foreground">({item.linkedProject.projectCode})</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                          {item.linkedProject.syncedTaskCount} tasks cached
                          {!item.linkedProject.inMasterTimeline ? " · Hidden from Timeline" : ""}
                          {item.linkedProject.isArchived ? " · Local Archived" : ""}
                        </div>
                      </div>
                    ) : item.suggestedMatch ? (
                      <div>
                        <div className="font-medium text-foreground">
                          Suggestion: {item.suggestedMatch.projectName}
                        </div>
                        <div className="mt-0.5 text-[11px] text-muted-foreground">
                          {item.suggestedMatch.reason}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <Badge variant={externalStatusVariant(item.status, item.isUnavailable)}>
                      {item.isUnavailable ? "Unavailable" : item.status ?? "Unknown"}
                    </Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    {item.linkedProject ? (
                      <Badge variant="neutral">{item.linkedProject.sourceClassification}</Badge>
                    ) : (
                      <span className="text-muted-foreground">External only</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 align-top text-muted-foreground tabular-nums">
                    {timestamp(item.lastSyncedAt)}
                  </td>
                  <td className="px-3 py-2 text-right align-top">
                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      {item.linkedProject ? (
                        <>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={mutation.isPending}
                            onClick={() => openRemapModal(item)}
                          >
                            <Link2 className="size-3" aria-hidden="true" />
                            <span>Change mapping</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={mutation.isPending}
                            className="text-destructive hover:bg-primary-subtle"
                            onClick={() => setModal({ kind: "unlink", item })}
                          >
                            <Unlink2 className="size-3" aria-hidden="true" />
                            <span>Unlink</span>
                          </Button>
                        </>
                      ) : item.isIgnored ? (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={mutation.isPending}
                          onClick={() => setModal({ kind: "ignore", item, targetIgnored: false })}
                        >
                          Restore
                        </Button>
                      ) : (
                        <>
                          {item.suggestedMatch ? (
                            <Button
                              size="xs"
                              variant="default"
                              disabled={mutation.isPending}
                              onClick={() => openLinkModal(item, item.suggestedMatch?.projectId ?? "")}
                            >
                              Review match
                            </Button>
                          ) : null}
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={mutation.isPending}
                            onClick={() => openLinkModal(item)}
                          >
                            <Link2 className="size-3" aria-hidden="true" />
                            <span>Link existing</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={mutation.isPending || item.isUnavailable}
                            onClick={() => openRegisterModal(item)}
                          >
                            <Plus className="size-3" aria-hidden="true" />
                            <span>Register new</span>
                          </Button>
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-label={`Ignore ${item.name}`}
                            disabled={mutation.isPending}
                            onClick={() => setModal({ kind: "ignore", item, targetIgnored: true })}
                          >
                            <EyeOff className="size-3.5" aria-hidden="true" />
                          </Button>
                        </>
                      )}
                      {item.url ? (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`Open ${item.name} in Klaarin`}
                          className="inline-flex h-7 items-center gap-1 rounded-control border border-border px-2 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                        >
                          <ExternalLink className="size-3" aria-hidden="true" />
                        </a>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {query.isPending
                    ? "Loading persisted Klaarin project directory..."
                    : data?.total === 0
                      ? "No Klaarin projects synchronized yet. Click Sync Projects above to retrieve all authorized Klaarin projects."
                      : "No projects match the current search or filter."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {data?.history.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">Project directory sync history</summary>
          <ul className="mt-2 divide-y divide-border">
            {data.history.map((run) => (
              <li key={run.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-muted-foreground tabular-nums">
                <div className="flex items-center gap-2">
                  <Badge variant={run.status === "succeeded" ? "success" : run.status === "failed" ? "error" : "info"}>
                    {run.status}
                  </Badge>
                  <span>{timestamp(run.started_at)}</span>
                </div>
                <span>
                  {run.retrieved} retrieved · {run.inserted} new · {run.updated} updated · {run.marked_unavailable} unavailable
                  {run.error ? ` · ${klaarinErrorMessage[run.error as keyof typeof klaarinErrorMessage] ?? run.error}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* Confirmation Dialogs */}
      <Dialog open={modal !== null} onOpenChange={(open) => !open && setModal(null)}>
        <DialogContent className="max-w-md">
          {modal?.kind === "link" ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <FolderGit2 className="size-4 text-primary" aria-hidden="true" />
                  <span>Confirm Klaarin Project Mapping</span>
                </DialogTitle>
                <DialogDescription>
                  Link Klaarin project <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}) to a FynFlow workspace project.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-1 text-xs">
                {modal.item.suggestedMatch?.ambiguousCandidates.length ? (
                  <SectionMessage tone="warning">
                    Multiple FynFlow projects matched by alias/name similarity ({modal.item.suggestedMatch.ambiguousCandidates.map((c) => c.projectName).join(", ")}). Confirm the intended target below.
                  </SectionMessage>
                ) : null}
                <label className={fieldLabel}>
                  FynFlow Workspace Project
                  <NativeSelect
                    value={targetProjectId}
                    onChange={(e) => setTargetProjectId(e.target.value)}
                    aria-label="Target FynFlow project"
                  >
                    <option value="">Choose a FynFlow project...</option>
                    {unlinkedLocalProjects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.projectName} ({p.projectCode}) · {p.sourceClassification}
                      </option>
                    ))}
                    {activeLocalProjects.some((p) => p.mappingStatus !== "unmapped") ? (
                      <optgroup label="Already mapped (will replace previous Klaarin link)">
                        {activeLocalProjects
                          .filter((p) => p.mappingStatus !== "unmapped")
                          .map((p) => (
                            <option key={p.projectId} value={p.projectId}>
                              {p.projectName} (currently → {p.externalProjectName})
                            </option>
                          ))}
                      </optgroup>
                    ) : null}
                  </NativeSelect>
                </label>
                {selectedLinkTarget && selectedLinkTarget.externalProjectId !== null ? (
                  <SectionMessage tone="warning">
                    <strong>Remap Impact:</strong> {selectedLinkTarget.projectName} is currently mapped to{" "}
                    <strong>{selectedLinkTarget.externalProjectName}</strong> (#{selectedLinkTarget.externalProjectId}). Replacing it clears{" "}
                    {selectedLinkTarget.syncedTaskCount} cached Klaarin task(s) from that old link while preserving all Master Timeline and Excel entries.
                  </SectionMessage>
                ) : (
                  <p className="text-muted-foreground">
                    Approved mapping enables read-only task sync and operational dashboard attribution without changing Master Timeline history.
                  </p>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setModal(null)}>Cancel</Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={!targetProjectId || mutation.isPending}
                  loading={mutation.isPending}
                  onClick={() => void confirmModal()}
                >
                  Approve Mapping
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {modal?.kind === "remap" && modal.item.linkedProject ? (
            <>
              <DialogHeader>
                <DialogTitle>Change Klaarin Project Mapping</DialogTitle>
                <DialogDescription>
                  Update which FynFlow project receives synchronized operational data from <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}).
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-1 text-xs">
                <div className="rounded-control border border-border bg-muted/40 p-3 space-y-1">
                  <div>Current link: <strong>{modal.item.linkedProject.projectName}</strong> ↔ <strong>{modal.item.name}</strong></div>
                  <div className="text-muted-foreground">
                    Affected synchronized cache: {modal.item.linkedProject.syncedTaskCount} Klaarin task record(s)
                  </div>
                </div>
                <label className={fieldLabel}>
                  Replacement FynFlow Project
                  <NativeSelect value={targetProjectId} onChange={(e) => setTargetProjectId(e.target.value)}>
                    {activeLocalProjects.map((p) => (
                      <option key={p.projectId} value={p.projectId}>
                        {p.projectName} ({p.projectCode})
                        {p.projectId === modal.item.linkedProject?.projectId ? " (Current)" : ""}
                        {p.externalProjectId && p.projectId !== modal.item.linkedProject?.projectId ? ` — currently ${p.externalProjectName}` : ""}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
                <SectionMessage tone="warning">
                  Reassigning removes cached Klaarin tasks from {modal.item.linkedProject.projectName} so old task records cannot mix with another project. Master Timeline, Excel historical rows, and manual overrides are never deleted.
                </SectionMessage>
              </div>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setModal(null)}>Cancel</Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={!targetProjectId || targetProjectId === modal.item.linkedProject.projectId || mutation.isPending}
                  loading={mutation.isPending}
                  onClick={() => void confirmModal()}
                >
                  Confirm Change
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {modal?.kind === "register" ? (
            <>
              <DialogHeader>
                <DialogTitle>Register New FynFlow Project</DialogTitle>
                <DialogDescription>
                  Create a new workspace project for <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}) with source <strong>Klaarin</strong>.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-1 text-xs">
                <label className={fieldLabel}>
                  Project Name
                  <Input
                    value={registerName}
                    onChange={(e) => setRegisterName(e.target.value)}
                    placeholder={modal.item.name}
                    maxLength={250}
                  />
                </label>
                <label className={fieldLabel}>
                  Project Code (optional — auto-generated if empty)
                  <Input
                    value={registerCode}
                    onChange={(e) => setRegisterCode(e.target.value)}
                    placeholder="Auto-generated short code"
                    maxLength={32}
                  />
                </label>
                <label className="flex items-start gap-2 rounded-control border border-border bg-muted/30 p-2.5">
                  <input
                    type="checkbox"
                    checked={registerVisibleInTimeline}
                    onChange={(e) => setRegisterVisibleInTimeline(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-foreground">Show in Master Timeline immediately</span>
                    <span className="block text-[11px] text-muted-foreground">
                      Unchecked by default: the project appears in Workspace Settings, Task Sync, and Operational Reporting without adding fabricated Master Timeline rows.
                    </span>
                  </span>
                </label>
              </div>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setModal(null)}>Cancel</Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={!registerName.trim() || mutation.isPending}
                  loading={mutation.isPending}
                  onClick={() => void confirmModal()}
                >
                  Register &amp; Link Project
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {modal?.kind === "unlink" && modal.item.linkedProject ? (
            <>
              <DialogHeader>
                <DialogTitle>Unlink Klaarin Project</DialogTitle>
                <DialogDescription>
                  Detach <strong>{modal.item.linkedProject.projectName}</strong> from Klaarin project <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId})?
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 py-1 text-xs">
                <SectionMessage tone="warning">
                  <strong>Impact Summary:</strong> Unlinking clears {modal.item.linkedProject.syncedTaskCount} cached Klaarin task(s) from this mapping and detaches future task attribution for {modal.item.linkedProject.projectName}.
                </SectionMessage>
                <p className="text-muted-foreground">
                  Protected Master Timeline rows, Excel imported cells, historical notes, manual overrides, and raw time logs are preserved untouched.
                </p>
              </div>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setModal(null)}>Cancel</Button>
                <Button
                  variant="destructive"
                  size="sm"
                  loading={mutation.isPending}
                  onClick={() => void confirmModal()}
                >
                  Confirm Unlink
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {modal?.kind === "ignore" ? (
            <>
              <DialogHeader>
                <DialogTitle>{modal.targetIgnored ? "Ignore External Project" : "Restore External Project"}</DialogTitle>
                <DialogDescription>
                  {modal.targetIgnored
                    ? `Mark "${modal.item.name}" (#${modal.item.externalProjectId}) as ignored so it does not appear as an unmapped action item.`
                    : `Restore "${modal.item.name}" (#${modal.item.externalProjectId}) so it participates in project matching again.`}
                </DialogDescription>
              </DialogHeader>
              <p className="text-xs text-muted-foreground">
                This preference is persisted across manual and automatic daily synchronizations and never modifies FynFlow projects or timelines.
              </p>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setModal(null)}>Cancel</Button>
                <Button
                  variant="default"
                  size="sm"
                  loading={mutation.isPending}
                  onClick={() => void confirmModal()}
                >
                  {modal.targetIgnored ? "Ignore Project" : "Restore Project"}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
