"use client";

import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  FlaskConical,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Unplug,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import {
  canConfigureIntegrations,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { integrationConfigSchema } from "@/lib/validation/schemas";
import {
  DAILY_SYNC_CRON_UTC,
  DAILY_SYNC_JOB_NAME,
  DAILY_SYNC_TIME_WIB,
  formatTimestampJakarta,
  getNextDailySyncJakarta,
} from "@/lib/utils/date";
import { cn } from "@/lib/utils/cn";
import type { MockConnectionTestResult } from "@/services/repositories/reporting-repository";
import type { Project, ProjectIntegration, TaskMapping } from "@/types/domain";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NativeSelect } from "@/components/ui/input";
import { Switch } from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  IntegrationModeBadge,
  TaskStatusBadge,
} from "@/components/shared/status-badges";

const SYNC_RULES_LIST = [
  {
    label: "New task",
    detail: "Insert into matching reporting weekly bucket(s) without duplicating.",
  },
  {
    label: "Updated title",
    detail: "Refresh verbatim linked timeline comment directly from source.",
  },
  {
    label: "Updated dates",
    detail: "Recalculate overlapping W1–W4 bucket placement automatically.",
  },
  {
    label: "Updated assignee",
    detail: "Recalculate cross-project developer workload metrics.",
  },
  {
    label: "Completed task",
    detail: "Update task status while preserving historical reporting records.",
  },
  {
    label: "Removed task",
    detail: "Retain historical audit reference and mark as removed.",
  },
  {
    label: "Failed sync",
    detail: "Preserve previously synchronized snapshot without data loss.",
  },
  {
    label: "Manual override",
    detail: "Always preserved separately; never overwritten by sync jobs.",
  },
];

export function IntegrationView() {
  const { effectiveRole } = useAuthSession();
  const canConfigure = canConfigureIntegrations(effectiveRole);
  const canSync = canTriggerSync(effectiveRole);
  const {
    dataset,
    isHydrated,
    isSyncing,
    isGlobalSyncing,
    syncingProjectIds,
    simulateSync,
    createProject,
    updateIntegration,
    disconnectIntegration,
    mapTaskToRow,
    addTaskMapping,
    toggleTaskMapping,
    testMockConnection,
  } = useReportingStore();

  const activeProjects = useMemo(
    () => dataset.projects.filter((p) => !p.isArchived),
    [dataset.projects]
  );

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [disconnectTarget, setDisconnectTarget] = useState<Project | null>(null);

  const [targetMode, setTargetMode] = useState<"existing" | "new">("existing");
  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    dataset.projects[0]?.id ?? ""
  );
  const [newProjectCode, setNewProjectCode] = useState("");
  const [newProjectName, setNewProjectName] = useState("");
  const [newProjectDept, setNewProjectDept] = useState("Web Engineering");
  const [klaarinIdInput, setKlaarinIdInput] = useState("");
  const [klaarinNameInput, setKlaarinNameInput] = useState("");
  const [syncStartDate, setSyncStartDate] = useState("2026-12-01");
  const [autoSync, setAutoSync] = useState(true);
  const [defaultRowName, setDefaultRowName] = useState("Maintenance");
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<MockConnectionTestResult | null>(
    null
  );

  const [ruleProjectId, setRuleProjectId] = useState(
    dataset.projects[0]?.id ?? ""
  );
  const [ruleType, setRuleType] = useState<TaskMapping["ruleType"]>("tag");
  const [ruleMatchValue, setRuleMatchValue] = useState("");
  const [ruleTargetRowId, setRuleTargetRowId] = useState("");

  const projectMap = useMemo(
    () => new Map(dataset.projects.map((p) => [p.id, p])),
    [dataset.projects]
  );

  const integrationByProject = useMemo(
    () => new Map(dataset.integrations.map((i) => [i.projectId, i])),
    [dataset.integrations]
  );

  const connectedCount = useMemo(() => {
    const activeIds = new Set(activeProjects.map((p) => p.id));
    return dataset.integrations.filter(
      (i) => activeIds.has(i.projectId) && i.klaarinProjectId !== null
    ).length;
  }, [activeProjects, dataset.integrations]);
  const standaloneCount = activeProjects.length - connectedCount;

  const unmappedTasks = useMemo(
    () =>
      dataset.klaarinTasks.filter(
        (t) => t.rowId === null && t.status !== "removed"
      ),
    [dataset.klaarinTasks]
  );

  const ruleProjectRows = useMemo(
    () => dataset.timelineRows.filter((r) => r.projectId === ruleProjectId),
    [dataset.timelineRows, ruleProjectId]
  );

  const openAddDialog = () => {
    setEditingProjectId(null);
    setTargetMode("existing");
    setSelectedProjectId(dataset.projects[0]?.id ?? "");
    setNewProjectCode("");
    setNewProjectName("");
    setKlaarinIdInput("");
    setKlaarinNameInput("");
    setSyncStartDate("2026-12-01");
    setAutoSync(true);
    setDefaultRowName("Maintenance");
    setDialogError(null);
    setTestResult(null);
    setDialogOpen(true);
  };

  const openEditDialog = (project: Project, integration?: ProjectIntegration) => {
    setEditingProjectId(project.id);
    setTargetMode("existing");
    setSelectedProjectId(project.id);
    setKlaarinIdInput(
      integration?.klaarinProjectId !== null &&
        integration?.klaarinProjectId !== undefined
        ? String(integration.klaarinProjectId)
        : ""
    );
    setKlaarinNameInput(integration?.klaarinProjectName ?? project.name);
    setSyncStartDate(integration?.syncStartDate ?? "2026-12-01");
    setAutoSync(integration?.autoSync ?? false);
    setDefaultRowName(integration?.defaultActivityRowName ?? "Maintenance");
    setDialogError(null);
    setTestResult(null);
    setDialogOpen(true);
  };

  const handleTestConnection = () => {
    setDialogError(null);
    const num = Number(klaarinIdInput);
    if (!klaarinIdInput.trim() || !Number.isInteger(num) || num <= 0) {
      setDialogError("Enter a valid positive Klaarin Project ID to test.");
      return;
    }
    setTestResult(testMockConnection(num));
  };

  const handleSaveIntegration = (e: React.FormEvent) => {
    e.preventDefault();
    setDialogError(null);

    const parsedId =
      klaarinIdInput.trim() === "" ? null : Number(klaarinIdInput);
    if (parsedId !== null && (!Number.isInteger(parsedId) || parsedId <= 0)) {
      setDialogError(
        "Klaarin Project ID must be a positive integer, or blank for standalone."
      );
      return;
    }

    if (targetMode === "new" && !editingProjectId) {
      if (newProjectCode.trim().length < 2 || newProjectName.trim().length < 2) {
        setDialogError("Enter a valid short code and project name.");
        return;
      }
      createProject({
        code: newProjectCode.trim().toUpperCase(),
        name: newProjectName.trim(),
        department: newProjectDept,
        status: "active",
        klaarinProjectId: parsedId,
        klaarinProjectName: klaarinNameInput.trim() || newProjectName.trim(),
        syncStartDate: parsedId ? syncStartDate : null,
        defaultRows: [
          defaultRowName.trim() || "Maintenance",
          "Additional Request",
        ],
      });
      setDialogOpen(false);
      return;
    }

    const validated = integrationConfigSchema.safeParse({
      projectId: editingProjectId ?? selectedProjectId,
      klaarinProjectId: parsedId,
      klaarinProjectName: parsedId ? klaarinNameInput.trim() || null : null,
      syncStartDate: parsedId ? syncStartDate : null,
      autoSync: parsedId ? autoSync : false,
      defaultActivityRowName: defaultRowName.trim() || "Maintenance",
    });

    if (!validated.success) {
      setDialogError(validated.error.issues[0]?.message ?? "Invalid config.");
      return;
    }

    updateIntegration(validated.data);
    setDialogOpen(false);
  };

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = ruleTargetRowId || ruleProjectRows[0]?.id;
    const row = ruleProjectRows.find((r) => r.id === targetId);
    if (!row || !ruleMatchValue.trim()) return;

    addTaskMapping({
      projectId: ruleProjectId,
      ruleType,
      matchValue: ruleMatchValue.trim(),
      targetRowId: row.id,
      targetRowName: row.name,
      enabled: true,
    });
    setRuleMatchValue("");
  };

  return (
    <div className="w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div className="flex items-center gap-2">
          {canSync ? (
            <Button
              variant="outline"
              size="sm"
              disabled={isSyncing}
              onClick={() => void simulateSync()}
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5", isSyncing && "animate-spin")}
                aria-hidden="true"
              />
              {isSyncing ? "Syncing…" : "Sync Now (Mock)"}
            </Button>
          ) : null}
          {canConfigure ? (
            <Button size="sm" onClick={openAddDialog}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Integration
            </Button>
          ) : null}
        </div>
      </div>

      {/* Overview Metrics */}
      <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="text-[11px] text-muted-foreground">Provider</div>
          <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
            <Plug className="h-3.5 w-3.5" aria-hidden="true" />
            Klaarin
          </div>
          <div className="text-[10px] text-muted-foreground">
            Supabase Cron + Edge
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="text-[11px] text-muted-foreground">Sync Status</div>
          <div className="mt-1 flex items-center gap-1.5">
            <Badge
              variant={
                isSyncing
                  ? "info"
                  : dataset.syncLogs[0]?.status === "failed"
                  ? "error"
                  : "success"
              }
            >
              {isSyncing
                ? "Syncing…"
                : dataset.syncLogs[0]?.status === "failed"
                ? "Failed"
                : "Ready (Mock)"}
            </Badge>
          </div>
          <div className="mt-0.5 text-[10px] text-muted-foreground">
            {dataset.syncLogs[0]?.trigger === "automatic"
              ? "Last: Automatic"
              : "Last: Manual"}
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="text-[11px] text-muted-foreground">
            Connected / Standalone
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums-mono">
            {connectedCount} / {standaloneCount}
          </div>
          <div className="text-[10px] text-muted-foreground">
            {dataset.integrations.filter((i) => i.autoSync).length} daily enabled
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="text-[11px] text-muted-foreground">
            Daily Schedule
          </div>
          <div className="mt-1 text-sm font-semibold tabular-nums-mono">
            {DAILY_SYNC_TIME_WIB} WIB
          </div>
          <div className="text-[10px] text-muted-foreground tabular-nums-mono">
            {DAILY_SYNC_JOB_NAME} · {DAILY_SYNC_CRON_UTC}
          </div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="text-[11px] text-muted-foreground">
            Last Successful Sync
          </div>
          <div
            className="mt-1 text-xs font-semibold tabular-nums-mono"
            suppressHydrationWarning
          >
            {isHydrated
              ? formatTimestampJakarta(dataset.lastSyncedAt)
              : "07 Dec 2026, 09:00"}
          </div>
          <div className="text-[10px] text-muted-foreground">Asia/Jakarta</div>
        </div>
        <div className="rounded-md border border-border bg-surface p-3">
          <div className="text-[11px] text-muted-foreground">
            Next Scheduled Sync
          </div>
          <div
            className="mt-1 text-xs font-semibold tabular-nums-mono"
            suppressHydrationWarning
          >
            {dataset.settings.sync.dailyAutoSyncEnabled
              ? isHydrated
                ? formatTimestampJakarta(getNextDailySyncJakarta())
                : "08 Dec 2026, 09:00"
              : "Auto-Sync Disabled"}
          </div>
          <div className="text-[10px] text-muted-foreground">
            Daily incl. weekends
          </div>
        </div>
      </section>

      {/* Project Mapping Table */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Project Integration Mapping</CardTitle>
            <p className="text-[11px] text-muted-foreground">
              Any valid Klaarin Project ID can be assigned dynamically. Projects
              without an ID remain valid standalone reporting records.
            </p>
          </div>
          <span className="tabular-nums-mono text-xs text-muted-foreground">
            {activeProjects.length} total projects
          </span>
        </CardHeader>
        <div data-lenis-prevent-horizontal className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-[11px] font-semibold text-muted-foreground">
                <th className="px-3 py-2 text-left">PM Cortex Project</th>
                <th className="px-3 py-2 text-left">Klaarin Project Name</th>
                <th className="px-3 py-2 text-left">Klaarin ID</th>
                <th className="px-3 py-2 text-left">Mode</th>
                <th className="px-3 py-2 text-left">Sync Start</th>
                <th className="px-3 py-2 text-left">Last Synced</th>
                <th className="px-3 py-2 text-center">Auto-Sync</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {activeProjects.map((project) => {
                const integration = integrationByProject.get(project.id);
                const isConnected =
                  integration?.klaarinProjectId !== null &&
                  integration?.klaarinProjectId !== undefined;

                return (
                  <tr key={project.id} className="hover:bg-muted/35">
                    <td className="px-3 py-2 font-medium text-foreground whitespace-nowrap">
                      <span className="mr-1.5 rounded border border-border bg-muted px-1 py-0.5 text-[10px] font-semibold tabular-nums-mono">
                        {project.code}
                      </span>
                      {project.name}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {integration?.klaarinProjectName ?? "–"}
                    </td>
                    <td className="px-3 py-2 tabular-nums-mono font-semibold">
                      {isConnected ? `#${integration.klaarinProjectId}` : "–"}
                    </td>
                    <td className="px-3 py-2">
                      <IntegrationModeBadge mode={project.integrationMode} />
                    </td>
                    <td className="px-3 py-2 tabular-nums-mono text-muted-foreground">
                      {integration?.syncStartDate ?? "–"}
                    </td>
                    <td
                      className="px-3 py-2 tabular-nums-mono text-[11px] text-muted-foreground whitespace-nowrap"
                      suppressHydrationWarning
                    >
                      {integration?.lastSyncedAt
                        ? isHydrated
                          ? formatTimestampJakarta(integration.lastSyncedAt)
                          : "07 Dec 2026"
                        : "Never"}
                    </td>
                    <td className="px-3 py-2 text-center">
                      <Switch
                        checked={Boolean(integration?.autoSync)}
                        disabled={!isConnected}
                        aria-label={`Toggle auto-sync for ${project.name}`}
                        onCheckedChange={(checked) => {
                          if (!integration) return;
                          updateIntegration({
                            projectId: project.id,
                            klaarinProjectId: integration.klaarinProjectId,
                            klaarinProjectName: integration.klaarinProjectName,
                            syncStartDate: integration.syncStartDate,
                            autoSync: checked,
                            defaultActivityRowName:
                              integration.defaultActivityRowName,
                          });
                        }}
                      />
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {isConnected && canSync ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={
                              isGlobalSyncing ||
                              syncingProjectIds.includes(project.id)
                            }
                            onClick={() => void simulateSync(project.id)}
                          >
                            <RefreshCw
                              className={cn(
                                "h-3 w-3",
                                syncingProjectIds.includes(project.id) &&
                                  "animate-spin"
                              )}
                              aria-hidden="true"
                            />
                            {syncingProjectIds.includes(project.id)
                              ? "Syncing…"
                              : "Sync Now"}
                          </Button>
                        ) : null}
                        {canConfigure ? (
                          <>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => openEditDialog(project, integration)}
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              Edit
                            </Button>
                            {isConnected ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                className="text-error hover:text-error"
                                onClick={() => setDisconnectTarget(project)}
                              >
                                <Unplug className="h-3 w-3" aria-hidden="true" />
                                Disconnect
                              </Button>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Unmapped Tasks Queue */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Unmapped Tasks ({unmappedTasks.length})</CardTitle>
            <p className="text-[11px] text-muted-foreground">
              Newly synced tickets without a matching rule are queued here for
              explicit manual row assignment — never auto-classified as
              Additional Requests or AI-categorized.
            </p>
          </div>
          <Badge variant={unmappedTasks.length > 0 ? "warning" : "success"}>
            {unmappedTasks.length > 0 ? "Action Needed" : "All Mapped"}
          </Badge>
        </CardHeader>
        <CardContent className="p-0">
          {unmappedTasks.length > 0 ? (
            <div className="divide-y divide-border">
              {unmappedTasks.map((task) => {
                const proj = projectMap.get(task.projectId);
                const projectRows = dataset.timelineRows.filter(
                  (r) => r.projectId === task.projectId
                );

                return (
                  <div
                    key={task.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular-nums-mono text-[11px] font-semibold">
                          {task.klaarinTaskId}
                        </span>
                        <Badge variant="neutral">
                          {proj?.code ?? task.projectId}
                        </Badge>
                        <TaskStatusBadge status={task.status} />
                        <span className="text-[11px] text-muted-foreground">
                          Category: {task.category} · Tags:{" "}
                          {task.tags.join(", ")}
                        </span>
                      </div>
                      <p className="font-medium text-foreground break-words">
                        {task.title}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <NativeSelect
                        aria-label={`Assign timeline row for ${task.klaarinTaskId}`}
                        defaultValue=""
                        disabled={!canConfigure}
                        onChange={(e) => {
                          if (e.target.value) {
                            mapTaskToRow(task.id, e.target.value);
                          }
                        }}
                      >
                        <option value="">Map to timeline row…</option>
                        {projectRows.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2 px-4 py-4 text-xs text-muted-foreground">
              <CheckCircle2
                className="h-4 w-4 text-success"
                aria-hidden="true"
              />
              All synchronized mock Klaarin tasks are mapped to Master Timeline
              activity rows.
            </div>
          )}
        </CardContent>
      </Card>

      {/* Bottom Grid: Task Mapping Rules + Sync Rules & Logs */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <div>
              <CardTitle>Activity Mapping Rules</CardTitle>
              <p className="text-[11px] text-muted-foreground">
                Deterministic rules routing synced tasks by tag, category,
                Klaarin Timeline ID, or manual assignment.
              </p>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {canConfigure ? (
              <form
                onSubmit={handleAddRule}
                className="grid grid-cols-1 gap-2 rounded-md border border-border bg-muted/35 p-2.5 sm:grid-cols-5"
              >
              <NativeSelect
                aria-label="Rule project"
                value={ruleProjectId}
                onChange={(e) => {
                  setRuleProjectId(e.target.value);
                  setRuleTargetRowId("");
                }}
              >
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label="Rule match field"
                value={ruleType}
                onChange={(e) =>
                  setRuleType(e.target.value as TaskMapping["ruleType"])
                }
              >
                <option value="tag">Tag</option>
                <option value="category">Category</option>
                <option value="timeline_id">Timeline ID</option>
                <option value="manual">Manual</option>
              </NativeSelect>
              <Input
                aria-label="Rule match value"
                placeholder="Match value…"
                value={ruleMatchValue}
                onChange={(e) => setRuleMatchValue(e.target.value)}
              />
              <NativeSelect
                aria-label="Target timeline row"
                value={ruleTargetRowId || ruleProjectRows[0]?.id || ""}
                onChange={(e) => setRuleTargetRowId(e.target.value)}
              >
                {ruleProjectRows.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
              <Button type="submit" size="sm">
                Add Rule
              </Button>
            </form>
            ) : null}

            <div data-lenis-prevent-horizontal className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] font-semibold text-muted-foreground">
                    <th className="py-1.5 pr-2 text-left">Project</th>
                    <th className="py-1.5 px-2 text-left">Rule Type</th>
                    <th className="py-1.5 px-2 text-left">Match Value</th>
                    <th className="py-1.5 px-2 text-left">Target Row</th>
                    <th className="py-1.5 pl-2 text-right">Enabled</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {dataset.taskMappings.map((rule) => {
                    const proj = projectMap.get(rule.projectId);
                    return (
                      <tr key={rule.id}>
                        <td className="py-1.5 pr-2 tabular-nums-mono font-semibold">
                          {proj?.code ?? rule.projectId}
                        </td>
                        <td className="py-1.5 px-2 capitalize text-muted-foreground">
                          {rule.ruleType.replace("_", " ")}
                        </td>
                        <td className="py-1.5 px-2 tabular-nums-mono">
                          {rule.matchValue}
                        </td>
                        <td className="py-1.5 px-2 font-medium">
                          {rule.targetRowName}
                        </td>
                        <td className="py-1.5 pl-2 text-right">
                          <Switch
                            checked={rule.enabled}
                            disabled={!canConfigure}
                            aria-label={`Toggle mapping rule ${rule.matchValue}`}
                            onCheckedChange={() => toggleTaskMapping(rule.id)}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <div className="lg:col-span-5 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Synchronization Rules (Phase 02 Spec)</CardTitle>
            </CardHeader>
            <CardContent className="p-3">
              <ul className="space-y-1.5 text-[11px]">
                {SYNC_RULES_LIST.map((r) => (
                  <li key={r.label} className="leading-snug">
                    <strong className="font-semibold text-foreground">
                      {r.label}:
                    </strong>{" "}
                    <span className="text-muted-foreground">{r.detail}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Synchronization History</CardTitle>
              <Badge variant="neutral">Daily 09:00 WIB</Badge>
            </CardHeader>
            <CardContent className="p-0">
              <ul
                data-lenis-prevent
                className="divide-y divide-border max-h-[260px] overflow-y-auto"
              >
                {dataset.syncLogs.slice(0, 8).map((log) => (
                  <li key={log.id} className="px-3.5 py-2.5 text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-medium text-foreground truncate">
                          {log.projectName}
                        </span>
                        <Badge
                          variant={
                            log.trigger === "automatic" ? "info" : "neutral"
                          }
                        >
                          {log.trigger === "automatic" ? "Automatic" : "Manual"}
                        </Badge>
                      </div>
                      <span
                        className="shrink-0 tabular-nums-mono text-muted-foreground"
                        suppressHydrationWarning
                      >
                        {isHydrated
                          ? formatTimestampJakarta(log.timestamp)
                          : "07 Dec 2026"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] tabular-nums-mono text-muted-foreground">
                      <span>New: {log.newTasks}</span>
                      <span>·</span>
                      <span>Updated: {log.updatedTasks}</span>
                      <span>·</span>
                      <span>Unchanged: {log.unchangedTasks}</span>
                      <span>·</span>
                      <span>Overrides: {log.overridesPreserved}</span>
                    </div>
                    {log.errorDetails ? (
                      <p className="text-error">{log.errorDetails}</p>
                    ) : (
                      <p className="text-muted-foreground">{log.message}</p>
                    )}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Add / Edit Integration Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingProjectId
                ? "Edit Project Integration"
                : "Configure Klaarin Project Integration"}
            </DialogTitle>
            <DialogDescription>
              Connect an existing or new PM Cortex project to any Klaarin
              Project ID, or leave ID blank for standalone reporting.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSaveIntegration} className="space-y-3">
            {!editingProjectId ? (
              <div className="flex gap-2">
                <Button
                  variant={targetMode === "existing" ? "default" : "outline"}
                  size="xs"
                  onClick={() => setTargetMode("existing")}
                >
                  Existing Project
                </Button>
                <Button
                  variant={targetMode === "new" ? "default" : "outline"}
                  size="xs"
                  onClick={() => setTargetMode("new")}
                >
                  Create New Project
                </Button>
              </div>
            ) : null}

            {targetMode === "existing" || editingProjectId ? (
              <div className="space-y-1">
                <label
                  htmlFor="int-project"
                  className="block text-[11px] font-medium"
                >
                  PM Cortex Project
                </label>
                <NativeSelect
                  id="int-project"
                  disabled={Boolean(editingProjectId)}
                  className="w-full"
                  value={editingProjectId ?? selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                >
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <label
                    htmlFor="int-new-code"
                    className="block text-[11px] font-medium"
                  >
                    Code
                  </label>
                  <Input
                    id="int-new-code"
                    spellCheck={false}
                    placeholder="e.g., CRM…"
                    value={newProjectCode}
                    onChange={(e) => setNewProjectCode(e.target.value)}
                  />
                </div>
                <div className="col-span-2 space-y-1">
                  <label
                    htmlFor="int-new-name"
                    className="block text-[11px] font-medium"
                  >
                    Project Name
                  </label>
                  <Input
                    id="int-new-name"
                    placeholder="e.g., Regional CRM Portal…"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                  />
                </div>
                <div className="col-span-3 space-y-1">
                  <label
                    htmlFor="int-new-dept"
                    className="block text-[11px] font-medium"
                  >
                    Department
                  </label>
                  <NativeSelect
                    id="int-new-dept"
                    className="w-full"
                    value={newProjectDept}
                    onChange={(e) => setNewProjectDept(e.target.value)}
                  >
                    <option value="Web Engineering">Web Engineering</option>
                    <option value="Enterprise Platforms">
                      Enterprise Platforms
                    </option>
                    <option value="Product Engineering">
                      Product Engineering
                    </option>
                    <option value="Infrastructure & Ops">
                      Infrastructure &amp; Ops
                    </option>
                  </NativeSelect>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="int-klr-id"
                  className="block text-[11px] font-medium"
                >
                  Klaarin Project ID
                </label>
                <div className="flex gap-1.5">
                  <Input
                    id="int-klr-id"
                    type="number"
                    inputMode="numeric"
                    placeholder="Blank = standalone…"
                    value={klaarinIdInput}
                    onChange={(e) => {
                      setKlaarinIdInput(e.target.value);
                      setTestResult(null);
                    }}
                  />
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={handleTestConnection}
                    title="Run mock provider structural check"
                  >
                    <FlaskConical
                      className="h-3.5 w-3.5"
                      aria-hidden="true"
                    />
                    Test
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="int-klr-name"
                  className="block text-[11px] font-medium"
                >
                  Display Name in Klaarin (Optional)
                </label>
                <Input
                  id="int-klr-name"
                  placeholder="Optional display label…"
                  value={klaarinNameInput}
                  onChange={(e) => setKlaarinNameInput(e.target.value)}
                />
              </div>
            </div>

            {testResult ? (
              <div
                role="status"
                aria-live="polite"
                className="rounded-md border border-blue-200 bg-blue-50/70 p-2.5 text-[11px] text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200"
              >
                <div className="font-semibold">
                  Mock Connection Test Passed (Simulated Only)
                </div>
                <p className="mt-0.5">{testResult.message}</p>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label
                  htmlFor="int-start-date"
                  className="block text-[11px] font-medium"
                >
                  Sync Start Date
                </label>
                <Input
                  id="int-start-date"
                  type="date"
                  disabled={klaarinIdInput.trim() === ""}
                  value={syncStartDate}
                  onChange={(e) => setSyncStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="int-default-row"
                  className="block text-[11px] font-medium"
                >
                  Default Activity Row
                </label>
                <Input
                  id="int-default-row"
                  value={defaultRowName}
                  onChange={(e) => setDefaultRowName(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
              <div>
                <div className="text-xs font-medium">
                  Daily Automatic Synchronization
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Runs daily at {DAILY_SYNC_TIME_WIB} WIB ({DAILY_SYNC_JOB_NAME})
                </div>
              </div>
              <Switch
                checked={autoSync}
                disabled={klaarinIdInput.trim() === ""}
                onCheckedChange={setAutoSync}
                aria-label="Enable daily automatic synchronization"
              />
            </div>

            {dialogError ? (
              <p role="alert" className="text-xs text-error">
                {dialogError}
              </p>
            ) : null}

            <DialogFooter className="sm:justify-between">
              <div>
                {editingProjectId && klaarinIdInput.trim() !== "" ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={
                      isGlobalSyncing ||
                      syncingProjectIds.includes(editingProjectId)
                    }
                    onClick={() => void simulateSync(editingProjectId)}
                  >
                    <RefreshCw
                      className={cn(
                        "h-3 w-3",
                        syncingProjectIds.includes(editingProjectId) &&
                          "animate-spin"
                      )}
                      aria-hidden="true"
                    />
                    {syncingProjectIds.includes(editingProjectId)
                      ? "Syncing…"
                      : "Sync Now"}
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => setDialogOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Save Integration</Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Disconnect Confirmation Dialog */}
      <Dialog
        open={disconnectTarget !== null}
        onOpenChange={(open) => !open && setDisconnectTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect Klaarin Integration</DialogTitle>
            <DialogDescription>
              Disconnect “{disconnectTarget?.name}” from Klaarin? Previously
              recorded timeline entries, historical Excel baseline data, and
              manual overrides will remain preserved in standalone mode.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDisconnectTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (disconnectTarget) {
                  disconnectIntegration(disconnectTarget.id);
                }
                setDisconnectTarget(null);
              }}
            >
              Disconnect Project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
