"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeftRight,
  Check,
  ChevronsUpDown,
  ExternalLink,
  EyeOff,
  FolderGit2,
  Link2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Unlink2,
  X,
} from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/controls";
import { SectionMessage } from "@/components/ui/feedback";
import { Input, NativeSelect, SearchInput } from "@/components/ui/input";
import { useReportingStore } from "@/hooks/use-reporting-store";
import {
  invalidateKlaarinOperationalQueries,
  invalidateWorkspaceDependentQueries,
} from "@/lib/query/cache-invalidation";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";
import { klaarinErrorMessage, type KlaarinConnectionSummary } from "./connection-model";
import type {
  KlaarinProjectDirectoryItem,
  KlaarinProjectDirectorySummary,
  ProjectDirectoryAction,
  ProjectMappingStatus,
  WorkspaceProjectMappingSummary,
} from "./project-directory-model";
import {
  classifyMappingOperation,
  formatConciseProjectLabel,
} from "./project-mapping-helpers";

const endpoint = "/api/workspace/klaarin/projects";
const fieldLabel = "grid gap-1.5 text-xs font-medium text-foreground";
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

function externalStatusVariant(
  status: string | null,
  isUnavailable: boolean,
): "success" | "warning" | "info" | "neutral" {
  if (isUnavailable) return "warning";
  const norm = (status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (norm === "completed" || norm === "done") return "success";
  if (norm === "in_progress" || norm === "active") return "info";
  if (norm === "on_hold" || norm === "paused" || norm === "archived") return "warning";
  return "neutral";
}

export type ProjectDirectoryView = "mapped" | "suggested" | "all" | "ignored" | "archived";

type ModalState =
  | { kind: "link"; item: KlaarinProjectDirectoryItem; preselectedProjectId: string }
  | { kind: "register"; item: KlaarinProjectDirectoryItem }
  | { kind: "unlink"; item: KlaarinProjectDirectoryItem }
  | { kind: "ignore"; item: KlaarinProjectDirectoryItem; targetIgnored: boolean };

function SearchableProjectSelector({
  projects,
  value,
  currentExternalProjectId,
  onChange,
}: {
  projects: WorkspaceProjectMappingSummary[];
  value: string;
  currentExternalProjectId: number;
  onChange: (projectId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const listboxId = useId();

  const selected = useMemo(
    () => projects.find((p) => p.projectId === value) ?? null,
    [projects, value],
  );

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.projectName.toLowerCase().includes(q) ||
        p.projectCode.toLowerCase().includes(q) ||
        (p.externalProjectName?.toLowerCase().includes(q) ?? false),
    );
  }, [projects, filter]);

  const unmappedOptions = useMemo(
    () => filtered.filter((p) => p.externalProjectId === null),
    [filtered],
  );
  const mappedOptions = useMemo(
    () => filtered.filter((p) => p.externalProjectId !== null),
    [filtered],
  );

  const selectedDisplay = selected
    ? formatConciseProjectLabel(selected.projectName, selected.projectCode)
    : null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label="Target FynFlow project"
          className={cn(
            "flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-control border border-input bg-surface px-3 text-left text-xs text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !selected && "text-muted-foreground",
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {selectedDisplay
              ? selectedDisplay.codeBadge
                ? `${selectedDisplay.title} · ${selectedDisplay.codeBadge}`
                : selectedDisplay.title
              : "Choose a FynFlow project..."}
          </span>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-3rem)] p-0"
      >
        <div className="border-b border-border p-2">
          <SearchInput
            aria-label="Search FynFlow workspace projects"
            placeholder="Search FynFlow projects..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            className="h-8 w-full text-xs"
          />
        </div>
        <div
          id={listboxId}
          data-lenis-prevent
          role="listbox"
          aria-label="FynFlow workspace projects"
          className="max-h-60 overflow-y-auto p-1 text-xs"
        >
          {filtered.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-muted-foreground">
              No matching FynFlow projects.
            </div>
          ) : (
            <>
              {unmappedOptions.length > 0 ? (
                <div className="py-0.5">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Available FynFlow Projects
                  </div>
                  {unmappedOptions.map((p) => {
                    const label = formatConciseProjectLabel(p.projectName, p.projectCode);
                    const isSelected = p.projectId === value;
                    return (
                      <button
                        key={p.projectId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onChange(p.projectId);
                          setOpen(false);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-start justify-between gap-2 rounded-control px-2 py-1.5 text-left transition-colors hover:bg-muted",
                          isSelected && "bg-selected-surface",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                            <span className="break-words">{label.title}</span>
                            {label.codeBadge ? (
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {label.codeBadge}
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {p.sourceClassification} · Unlinked
                          </div>
                        </div>
                        {isSelected ? (
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {mappedOptions.length > 0 ? (
                <div className="py-0.5">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Already Mapped
                  </div>
                  {mappedOptions.map((p) => {
                    const label = formatConciseProjectLabel(p.projectName, p.projectCode);
                    const isSelected = p.projectId === value;
                    const isSameExternal = p.externalProjectId === currentExternalProjectId;
                    return (
                      <button
                        key={p.projectId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onClick={() => {
                          onChange(p.projectId);
                          setOpen(false);
                        }}
                        className={cn(
                          "flex w-full cursor-pointer items-start justify-between gap-2 rounded-control px-2 py-1.5 text-left transition-colors hover:bg-muted",
                          isSelected && "bg-selected-surface",
                        )}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                            <span className="break-words">{label.title}</span>
                            {label.codeBadge ? (
                              <span className="font-mono text-[10px] text-muted-foreground">
                                {label.codeBadge}
                              </span>
                            ) : null}
                            {isSameExternal ? (
                              <Badge variant="success">Current</Badge>
                            ) : null}
                          </div>
                          <div className="break-words text-[11px] text-muted-foreground">
                            {p.sourceClassification} · Linked to {p.externalProjectName ?? `#${p.externalProjectId}`}
                          </div>
                        </div>
                        {isSelected ? (
                          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function KlaarinProjectDirectoryCard({
  accountId,
  connection,
  initialView = "mapped",
  initialPageSize = 10,
}: {
  accountId: string | undefined;
  connection: KlaarinConnectionSummary | undefined;
  initialView?: ProjectDirectoryView;
  initialPageSize?: 10 | 25 | 50;
}) {
  const queryClient = useQueryClient();
  const { reloadWorkspace } = useReportingStore();
  const queryKey = ["klaarin-project-directory", accountId];

  const [view, setView] = useState<ProjectDirectoryView>(initialView);
  const [search, setSearch] = useState("");
  const [externalStatusFilter, setExternalStatusFilter] = useState<string>("all");
  const [mappingStatusFilter, setMappingStatusFilter] = useState<"all" | ProjectMappingStatus>("all");
  const [pageSize, setPageSize] = useState<10 | 25 | 50>(initialPageSize);
  const [page, setPage] = useState(1);

  const [toast, setToast] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState | null>(null);

  const [targetProjectId, setTargetProjectId] = useState("");
  const [registerName, setRegisterName] = useState("");
  const [registerCode, setRegisterCode] = useState("");
  const [registerVisibleInTimeline, setRegisterVisibleInTimeline] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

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
    onSuccess: (nextData, payload) => {
      // Update directory cache immediately so dialog can close cleanly without waiting on background refreshes.
      queryClient.setQueryData(queryKey, nextData);
      void invalidateKlaarinOperationalQueries(queryClient);
      if (payload.action === "link" || payload.action === "register" || payload.action === "unlink") {
        void reloadWorkspace(true)
          .then(() => invalidateWorkspaceDependentQueries(queryClient))
          .catch(() => {});
      }
    },
  });

  const data = query.data;
  const externalStatusOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of data?.items ?? []) {
      if (item.isUnavailable) set.add("__unavailable__");
      else if (item.status) set.add(item.status);
    }
    return [...set].sort();
  }, [data?.items]);

  const ambiguousCount = useMemo(
    () => (data?.items ?? []).filter((item) => item.mappingStatus === "ambiguous").length,
    [data?.items],
  );

  const viewItems = useMemo(() => {
    const raw = data?.items ?? [];
    switch (view) {
      case "mapped":
        return raw.filter((item) => item.mappingStatus === "linked");
      case "suggested":
        return raw
          .filter((item) => item.mappingStatus === "suggested" || item.mappingStatus === "ambiguous")
          .sort(
            (a, b) =>
              (a.mappingStatus === "suggested" ? 0 : 1) -
              (b.mappingStatus === "suggested" ? 0 : 1),
          );
      case "ignored":
        return raw.filter((item) => item.mappingStatus === "ignored");
      case "archived":
        return raw.filter((item) => item.mappingStatus === "archived_unavailable");
      case "all":
      default:
        return raw;
    }
  }, [data?.items, view]);

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    return viewItems.filter((item) => {
      if (view === "all" && mappingStatusFilter !== "all" && item.mappingStatus !== mappingStatusFilter) {
        return false;
      }
      if (externalStatusFilter !== "all") {
        if (externalStatusFilter === "__unavailable__") {
          if (!item.isUnavailable) return false;
        } else if (item.isUnavailable || item.status !== externalStatusFilter) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        String(item.externalProjectId).includes(q) ||
        (item.linkedProject?.projectName.toLowerCase().includes(q) ?? false) ||
        (item.linkedProject?.projectCode.toLowerCase().includes(q) ?? false) ||
        (item.suggestedMatch?.projectName.toLowerCase().includes(q) ?? false)
      );
    });
  }, [viewItems, view, mappingStatusFilter, externalStatusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(
    () => items.slice((safePage - 1) * pageSize, safePage * pageSize),
    [items, safePage, pageSize],
  );
  const rangeStart = items.length === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(items.length, safePage * pageSize);

  function switchView(nextView: ProjectDirectoryView) {
    setView(nextView);
    setMappingStatusFilter("all");
    setPage(1);
  }

  const activeLocalProjects = useMemo(
    () => (data?.workspaceProjects ?? []).filter((p) => !p.isArchived),
    [data?.workspaceProjects],
  );

  const selectedLinkTarget = useMemo(
    () => activeLocalProjects.find((p) => p.projectId === targetProjectId) ?? null,
    [activeLocalProjects, targetProjectId],
  );

  const linkClassification = useMemo(() => {
    if (modal?.kind !== "link") return null;
    return classifyMappingOperation(modal.item, selectedLinkTarget);
  }, [modal, selectedLinkTarget]);

  function openLinkOrManageModal(item: KlaarinProjectDirectoryItem, preselected = "") {
    setModalError(null);
    setSyncError(null);
    const initialTarget = item.linkedProject?.projectId ?? preselected;
    setTargetProjectId(initialTarget);
    setModal({ kind: "link", item, preselectedProjectId: initialTarget });
  }

  function openRegisterModal(item: KlaarinProjectDirectoryItem) {
    setModalError(null);
    setSyncError(null);
    setRegisterName(item.name);
    setRegisterCode("");
    setRegisterVisibleInTimeline(false);
    setModal({ kind: "register", item });
  }

  async function handleSyncProjects() {
    setSyncError(null);
    try {
      const updated = await mutation.mutateAsync({ action: "sync" });
      setToast(`Synchronized ${updated.total} Klaarin projects.`);
    } catch (error) {
      setSyncError(error instanceof Error ? error.message : klaarinErrorMessage.provider);
    }
  }

  async function confirmModal() {
    if (!modal || mutation.isPending) return;
    setModalError(null);
    try {
      if (modal.kind === "link") {
        const target = selectedLinkTarget;
        const classification = linkClassification;
        if (!target || !classification || classification.isNoOp) {
          return;
        }
        // If this external project was previously linked to another FynFlow project, unlink old link first.
        if (modal.item.linkedProject && modal.item.linkedProject.projectId !== target.projectId) {
          await mutation.mutateAsync({
            action: "unlink",
            projectId: modal.item.linkedProject.projectId,
            externalProjectId: modal.item.externalProjectId,
          });
        }
        await mutation.mutateAsync({
          action: "link",
          projectId: target.projectId,
          externalProjectId: modal.item.externalProjectId,
          confirmReplaceExternalId:
            classification.replacedExternalProjectId ?? undefined,
        });
        setModal(null);
        setToast(`Project ${target.projectName} successfully linked to Klaarin.`);
      } else if (modal.kind === "register") {
        const resolvedName = registerName.trim() || modal.item.name;
        await mutation.mutateAsync({
          action: "register",
          externalProjectId: modal.item.externalProjectId,
          name: registerName.trim() || undefined,
          code: registerCode.trim() || undefined,
          inMasterTimeline: registerVisibleInTimeline,
        });
        setModal(null);
        setToast(`Project ${resolvedName} registered and linked to Klaarin.`);
      } else if (modal.kind === "unlink" && modal.item.linkedProject) {
        const prevName = modal.item.linkedProject.projectName;
        await mutation.mutateAsync({
          action: "unlink",
          projectId: modal.item.linkedProject.projectId,
          externalProjectId: modal.item.externalProjectId,
        });
        setModal(null);
        setToast(`Unlinked ${prevName} from Klaarin.`);
      } else if (modal.kind === "ignore") {
        await mutation.mutateAsync({
          action: "ignore",
          externalProjectId: modal.item.externalProjectId,
          ignored: modal.targetIgnored,
        });
        const name = modal.item.name;
        const ignored = modal.targetIgnored;
        setModal(null);
        setToast(ignored ? `Ignored "${name}".` : `Restored "${name}".`);
      }
    } catch (error) {
      setModalError(error instanceof Error ? error.message : "Could not complete project mapping update.");
    }
  }

  return (
    <TooltipProvider delayDuration={250}>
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

      {syncError ? <SectionMessage tone="warning" role="status">{syncError}</SectionMessage> : null}
      {query.error ? <SectionMessage tone="warning" role="status">{query.error.message}</SectionMessage> : null}

      {/* Segmented View Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div
          role="group"
          aria-label="Klaarin project directory view"
          className="inline-flex flex-wrap gap-1 rounded-panel border border-border bg-muted/30 p-1 text-xs"
        >
          {[
            { id: "mapped" as const, label: "Mapped Projects", count: data?.linked ?? 0 },
            { id: "suggested" as const, label: "Suggested Matches", count: (data?.suggested ?? 0) + ambiguousCount },
            { id: "all" as const, label: "All Klaarin Projects", count: data?.total ?? 0 },
            { id: "ignored" as const, label: "Ignored", count: data?.ignored ?? 0 },
            { id: "archived" as const, label: "Archived", count: data?.unavailableOrArchived ?? 0 },
          ].map((tab) => {
            const active = view === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-pressed={active}
                onClick={() => switchView(tab.id)}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-control px-2.5 py-1 font-medium transition-colors",
                  active
                    ? "bg-card text-foreground shadow-xs ring-1 ring-border"
                    : "text-text-secondary hover:bg-muted hover:text-foreground",
                )}
              >
                <span>{tab.label}</span>
                <span className="rounded-sm bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums">
          {items.length > 0
            ? `Showing ${rangeStart}–${rangeEnd} of ${items.length} matching (${data?.total ?? 0} total)`
            : `${data?.total ?? 0} total discovered`}
        </span>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            aria-label="Search Klaarin or FynFlow projects"
            placeholder="Search projects, code, or #ID..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            className="h-8 w-56 text-xs"
          />
          <NativeSelect
            aria-label="Filter by external Klaarin status"
            value={externalStatusFilter}
            onChange={(e) => {
              setExternalStatusFilter(e.target.value);
              setPage(1);
            }}
            className="h-8 text-xs"
          >
            <option value="all">All external statuses</option>
            {externalStatusOptions.map((st) => (
              <option key={st} value={st}>
                {st === "__unavailable__" ? "Unavailable" : st}
              </option>
            ))}
          </NativeSelect>
          {view === "all" ? (
            <NativeSelect
              aria-label="Filter by mapping status"
              value={mappingStatusFilter}
              onChange={(e) => {
                setMappingStatusFilter(e.target.value as "all" | ProjectMappingStatus);
                setPage(1);
              }}
              className="h-8 text-xs"
            >
              <option value="all">All mapping states</option>
              <option value="linked">Linked</option>
              <option value="suggested">Suggested matches</option>
              <option value="ambiguous">Ambiguous matches</option>
              <option value="unlinked">Unlinked</option>
              <option value="ignored">Ignored</option>
              <option value="archived_unavailable">Archived / Unavailable</option>
            </NativeSelect>
          ) : null}
        </div>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>Rows</span>
          <NativeSelect
            aria-label="Projects per page"
            value={String(pageSize)}
            onChange={(e) => {
              setPageSize(Number(e.target.value) as 10 | 25 | 50);
              setPage(1);
            }}
            className="h-8 text-xs"
          >
            <option value="10">10</option>
            <option value="25">25</option>
            <option value="50">50</option>
          </NativeSelect>
        </label>
      </div>

      {/* Unified Project Directory Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Klaarin project directory"
        aria-busy={query.isFetching || mutation.isPending}
        className="overflow-x-auto rounded-panel border border-border"
      >
        <table className="w-full min-w-[48rem] border-collapse text-left text-xs">
          <thead className="border-b border-border bg-muted/60 text-text-secondary">
            <tr>
              <th scope="col" className="min-w-[14rem] max-w-[20rem] px-3 py-2 font-medium">Klaarin Project</th>
              <th scope="col" className="min-w-[12rem] max-w-[18rem] px-3 py-2 font-medium">FynFlow Project</th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Status</th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Source</th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Mapping</th>
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Last Sync</th>
              <th scope="col" className="w-[1%] whitespace-nowrap px-3 py-2 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pagedItems.map((item) => {
              const badge = mappingBadge(item.mappingStatus);
              const linkedLabel = item.linkedProject
                ? formatConciseProjectLabel(item.linkedProject.projectName, item.linkedProject.projectCode)
                : null;
              return (
                <tr key={item.externalProjectId} className="hover:bg-muted/30">
                  <td className="max-w-[20rem] px-3 py-2 align-middle">
                    <div className="truncate font-medium text-foreground" title={item.name}>
                      {item.name}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">
                      #{item.externalProjectId}
                      {item.startDate ? ` · Start ${item.startDate}` : ""}
                      {item.deadline ? ` · Due ${item.deadline}` : ""}
                    </div>
                  </td>

                  <td className="max-w-[18rem] px-3 py-2 align-middle">
                    {item.linkedProject && linkedLabel ? (
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-foreground" title={item.linkedProject.projectName}>
                            {linkedLabel.title}
                          </span>
                          {linkedLabel.codeBadge ? (
                            <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                              ({linkedLabel.codeBadge})
                            </span>
                          ) : null}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground tabular-nums">
                          {item.linkedProject.syncedTaskCount} tasks cached
                          {!item.linkedProject.inMasterTimeline ? " · Hidden from Timeline" : ""}
                          {item.linkedProject.isArchived ? " · Local Archived" : ""}
                        </div>
                      </div>
                    ) : item.suggestedMatch ? (
                      <div>
                        <div className="truncate font-medium text-foreground" title={item.suggestedMatch.projectName}>
                          Suggestion: {item.suggestedMatch.projectName}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={item.suggestedMatch.reason}>
                          {item.suggestedMatch.reason}
                        </div>
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>

                  <td className="whitespace-nowrap px-3 py-2 align-middle">
                    <Badge variant={externalStatusVariant(item.status, item.isUnavailable)}>
                      {item.isUnavailable ? "Unavailable" : item.status ?? "Unknown"}
                    </Badge>
                  </td>

                  <td className="whitespace-nowrap px-3 py-2 align-middle">
                    {item.linkedProject ? (
                      <Badge variant="neutral">{item.linkedProject.sourceClassification}</Badge>
                    ) : (
                      <span className="text-muted-foreground">External only</span>
                    )}
                  </td>

                  <td className="whitespace-nowrap px-3 py-2 align-middle">
                    <Badge variant={badge.variant}>{badge.label}</Badge>
                  </td>

                  <td className="whitespace-nowrap px-3 py-2 align-middle text-muted-foreground tabular-nums">
                    {timestamp(item.lastSyncedAt)}
                  </td>

                  <td className="whitespace-nowrap px-3 py-2 text-right align-middle">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {item.linkedProject ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 whitespace-nowrap px-2.5 text-xs"
                            disabled={mutation.isPending}
                            onClick={() => openLinkOrManageModal(item)}
                          >
                            <Link2 className="size-3.5" aria-hidden="true" />
                            <span>Manage Mapping</span>
                          </Button>
                          <DropdownMenu>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    className="h-8 w-8"
                                    aria-label={`More actions for ${item.name}`}
                                    disabled={mutation.isPending}
                                  >
                                    <MoreHorizontal className="size-4" aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                              </TooltipTrigger>
                              <TooltipContent side="top">More actions</TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => openLinkOrManageModal(item)}>
                                <ArrowLeftRight className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                                Change Mapping
                              </DropdownMenuItem>
                              {item.url ? (
                                <DropdownMenuItem asChild>
                                  <a href={item.url} target="_blank" rel="noreferrer">
                                    <ExternalLink className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                                    Open in Klaarin
                                  </a>
                                </DropdownMenuItem>
                              ) : null}
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-destructive focus:text-destructive"
                                onSelect={() => {
                                  setModalError(null);
                                  setModal({ kind: "unlink", item });
                                }}
                              >
                                <Unlink2 className="mr-2 size-3.5" aria-hidden="true" />
                                Unlink Project
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </>
                      ) : item.isIgnored ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-8 whitespace-nowrap px-2.5 text-xs"
                            disabled={mutation.isPending}
                            onClick={() => {
                              setModalError(null);
                              setModal({ kind: "ignore", item, targetIgnored: false });
                            }}
                          >
                            <RotateCcw className="size-3.5" aria-hidden="true" />
                            <span>Restore</span>
                          </Button>
                          {item.url ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <a
                                  href={item.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  aria-label={`Open ${item.name} in Klaarin`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-control border border-border text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                >
                                  <ExternalLink className="size-3.5" aria-hidden="true" />
                                </a>
                              </TooltipTrigger>
                              <TooltipContent side="top">Open in Klaarin</TooltipContent>
                            </Tooltip>
                          ) : null}
                        </>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant={item.suggestedMatch ? "default" : "outline"}
                            className="h-8 whitespace-nowrap px-2.5 text-xs"
                            disabled={mutation.isPending}
                            onClick={() => openLinkOrManageModal(item, item.suggestedMatch?.projectId ?? "")}
                          >
                            <Link2 className="size-3.5" aria-hidden="true" />
                            <span>Link Project</span>
                          </Button>
                          <DropdownMenu>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="icon-sm"
                                    variant="ghost"
                                    className="h-8 w-8"
                                    aria-label={`More actions for ${item.name}`}
                                    disabled={mutation.isPending}
                                  >
                                    <MoreHorizontal className="size-4" aria-hidden="true" />
                                  </Button>
                                </DropdownMenuTrigger>
                              </TooltipTrigger>
                              <TooltipContent side="top">More actions</TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                disabled={item.isUnavailable}
                                onSelect={() => openRegisterModal(item)}
                              >
                                <Plus className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                                Register New Project
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onSelect={() => {
                                  setModalError(null);
                                  setModal({ kind: "ignore", item, targetIgnored: true });
                                }}
                              >
                                <EyeOff className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                                Ignore Project
                              </DropdownMenuItem>
                              {item.url ? (
                                <>
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem asChild>
                                    <a href={item.url} target="_blank" rel="noreferrer">
                                      <ExternalLink className="mr-2 size-3.5 text-muted-foreground" aria-hidden="true" />
                                      Open in Klaarin
                                    </a>
                                  </DropdownMenuItem>
                                </>
                              ) : null}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {query.isPending ? (
                    "Loading persisted Klaarin project directory..."
                  ) : data?.total === 0 ? (
                    "No Klaarin projects synchronized yet. Click Sync Projects above to retrieve all authorized Klaarin projects."
                  ) : view === "mapped" && (data?.linked ?? 0) === 0 ? (
                    <div className="space-y-2">
                      <p>No approved Klaarin project mappings yet.</p>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {(data?.suggested ?? 0) + ambiguousCount > 0 ? (
                          <Button size="xs" variant="default" onClick={() => switchView("suggested")}>
                            Review Suggested Matches ({(data?.suggested ?? 0) + ambiguousCount})
                          </Button>
                        ) : null}
                        <Button size="xs" variant="outline" onClick={() => switchView("all")}>
                          Browse All Klaarin Projects ({data?.total ?? 0})
                        </Button>
                      </div>
                    </div>
                  ) : (
                    "No projects match the current view or filter."
                  )}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {items.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            Page {safePage} of {totalPages} · {items.length} project(s) in view
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              disabled={safePage <= 1}
              onClick={() => setPage(safePage - 1)}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              disabled={safePage >= totalPages}
              onClick={() => setPage(safePage + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {data?.history.length ? (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium">Project directory sync history</summary>
          <ul className="mt-2 divide-y divide-border">
            {data.history.map((run) => (
              <li
                key={run.id}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-muted-foreground tabular-nums"
              >
                <div className="flex items-center gap-2">
                  <Badge
                    variant={
                      run.status === "succeeded" ? "success" : run.status === "failed" ? "error" : "info"
                    }
                  >
                    {run.status}
                  </Badge>
                  <span>{timestamp(run.started_at)}</span>
                </div>
                <span>
                  {run.retrieved} retrieved · {run.inserted} new · {run.updated} updated ·{" "}
                  {run.marked_unavailable} unavailable
                  {run.error
                    ? ` · ${klaarinErrorMessage[run.error as keyof typeof klaarinErrorMessage] ?? run.error}`
                    : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* Mapping & Action Dialogs */}
      <Dialog
        open={modal !== null}
        onOpenChange={(open) => {
          if (!open && !mutation.isPending) {
            setModalError(null);
            setModal(null);
          }
        }}
      >
        <DialogContent className="w-[calc(100vw-2rem)] max-w-[520px] rounded-[12px]">
          {modal?.kind === "link" && linkClassification ? (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <FolderGit2 className="size-4 text-primary" aria-hidden="true" />
                  <span>{modal.item.linkedProject ? "Manage Klaarin Mapping" : "Link Klaarin Project"}</span>
                </DialogTitle>
                <DialogDescription>
                  Connect an external Klaarin project to its corresponding FynFlow workspace project.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3.5 py-1 text-xs">
                {modalError ? (
                  <SectionMessage tone="warning" role="alert">
                    {modalError}
                  </SectionMessage>
                ) : null}

                {/* External Project Summary */}
                <div className="rounded-md border border-border bg-muted/30 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      External Klaarin Project
                    </span>
                    <Badge variant={externalStatusVariant(modal.item.status, modal.item.isUnavailable)}>
                      {modal.item.isUnavailable ? "Unavailable" : modal.item.status ?? "Unknown"}
                    </Badge>
                  </div>
                  <div className="mt-1 break-words text-sm font-semibold text-foreground">
                    {modal.item.name}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground tabular-nums">
                    <span>ID #{modal.item.externalProjectId}</span>
                    {modal.item.linkedProject ? (
                      <span>
                        · Current link: <strong className="text-foreground">{modal.item.linkedProject.projectName}</strong>
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Relationship Indicator */}
                <div className="flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                  <ArrowLeftRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Maps to FynFlow Project</span>
                  <span className="h-px flex-1 bg-border" aria-hidden="true" />
                </div>

                {modal.item.suggestedMatch?.ambiguousCandidates.length ? (
                  <SectionMessage tone="warning">
                    Multiple FynFlow projects matched by alias/name similarity (
                    {modal.item.suggestedMatch.ambiguousCandidates.map((c) => c.projectName).join(", ")}). Confirm the
                    intended destination below.
                  </SectionMessage>
                ) : null}

                {/* Searchable FynFlow Workspace Project Selector */}
                <div className={fieldLabel}>
                  <span>FynFlow Workspace Project</span>
                  <SearchableProjectSelector
                    projects={activeLocalProjects}
                    value={targetProjectId}
                    currentExternalProjectId={modal.item.externalProjectId}
                    onChange={(nextId) => {
                      setModalError(null);
                      setTargetProjectId(nextId);
                    }}
                  />
                </div>

                {/* Idempotent / Impact Notice */}
                {linkClassification.kind === "identical" && selectedLinkTarget ? (
                  <div className="rounded-md border border-border bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground">
                    <span className="font-semibold text-foreground">Already Linked · No Changes:</span>{" "}
                    <strong>{selectedLinkTarget.projectName}</strong> is already mapped to{" "}
                    <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}). Cached tasks and Master
                    Timeline records remain untouched.
                  </div>
                ) : linkClassification.kind === "replace_target" && selectedLinkTarget ? (
                  <SectionMessage tone="warning">
                    <strong>Remap Impact:</strong> <strong>{selectedLinkTarget.projectName}</strong> is currently linked
                    to <strong>{linkClassification.replacedExternalProjectName ?? `#${linkClassification.replacedExternalProjectId}`}</strong>{" "}
                    (#{linkClassification.replacedExternalProjectId}). Replacing it with{" "}
                    <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}) clears{" "}
                    {linkClassification.replacedTaskCount} cached Klaarin task(s) from that previous link while
                    preserving all Master Timeline and Excel entries.
                  </SectionMessage>
                ) : linkClassification.kind === "remap_external" && selectedLinkTarget ? (
                  <SectionMessage tone="warning">
                    <strong>Remap Impact:</strong> <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}
                    ) is currently linked to <strong>{linkClassification.currentLocalProjectName}</strong>. Switching to{" "}
                    <strong>{selectedLinkTarget.projectName}</strong> clears {linkClassification.currentLocalTaskCount}{" "}
                    cached Klaarin task(s) from the old link while preserving all Master Timeline and Excel records.
                  </SectionMessage>
                ) : (
                  <p className="text-muted-foreground">
                    Approving this link enables read-only Klaarin task synchronization and operational dashboard
                    attribution while keeping Master Timeline history intact.
                  </p>
                )}
              </div>

              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={mutation.isPending}
                  onClick={() => {
                    setModalError(null);
                    setModal(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  disabled={!targetProjectId || linkClassification.isNoOp || mutation.isPending}
                  loading={mutation.isPending}
                  onClick={() => void confirmModal()}
                >
                  {linkClassification.kind === "identical" ? "Already Linked" : "Confirm Mapping"}
                </Button>
              </DialogFooter>
            </>
          ) : null}

          {modal?.kind === "register" ? (
            <>
              <DialogHeader>
                <DialogTitle>Register New FynFlow Project</DialogTitle>
                <DialogDescription>
                  Create a new workspace project for <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId}
                  ) with source <strong>Klaarin</strong>.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-1 text-xs">
                {modalError ? <SectionMessage tone="warning" role="alert">{modalError}</SectionMessage> : null}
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
                      Unchecked by default: the project appears in Workspace Settings, Task Sync, and Operational
                      Reporting without adding fabricated Master Timeline rows.
                    </span>
                  </span>
                </label>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={mutation.isPending}
                  onClick={() => setModal(null)}
                >
                  Cancel
                </Button>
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
                  Detach <strong>{modal.item.linkedProject.projectName}</strong> from Klaarin project{" "}
                  <strong>{modal.item.name}</strong> (#{modal.item.externalProjectId})?
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 py-1 text-xs">
                {modalError ? <SectionMessage tone="warning" role="alert">{modalError}</SectionMessage> : null}
                <SectionMessage tone="warning">
                  <strong>Impact Summary:</strong> Unlinking clears {modal.item.linkedProject.syncedTaskCount} cached
                  Klaarin task(s) from this mapping and detaches future task attribution for{" "}
                  {modal.item.linkedProject.projectName}.
                </SectionMessage>
                <p className="text-muted-foreground">
                  Protected Master Timeline rows, Excel imported cells, historical notes, manual overrides, and raw time
                  logs are preserved untouched.
                </p>
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={mutation.isPending}
                  onClick={() => setModal(null)}
                >
                  Cancel
                </Button>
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
                <DialogTitle>
                  {modal.targetIgnored ? "Ignore External Project" : "Restore External Project"}
                </DialogTitle>
                <DialogDescription>
                  {modal.targetIgnored
                    ? `Mark "${modal.item.name}" (#${modal.item.externalProjectId}) as ignored so it does not appear as an unmapped action item.`
                    : `Restore "${modal.item.name}" (#${modal.item.externalProjectId}) so it participates in project matching again.`}
                </DialogDescription>
              </DialogHeader>
              {modalError ? <SectionMessage tone="warning" role="alert">{modalError}</SectionMessage> : null}
              <p className="text-xs text-muted-foreground">
                This preference is persisted across manual and automatic daily synchronizations and never modifies FynFlow
                projects or timelines.
              </p>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={mutation.isPending}
                  onClick={() => setModal(null)}
                >
                  Cancel
                </Button>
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

      {/* Compact Toast Notification */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-[10px] border border-border bg-surface px-3.5 py-2.5 text-xs font-medium text-foreground shadow-overlay"
        >
          <span>{toast}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
            className="cursor-pointer rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
      </section>
    </TooltipProvider>
  );
}
