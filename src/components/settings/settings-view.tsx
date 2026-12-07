"use client";

import React, { useMemo, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  Check,
  ChevronDown,
  Download,
  GripVertical,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { ProjectAliasEditor } from "./project-alias-editor";
import { canEditMasterData } from "@/lib/auth/permissions";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import {
  DAILY_SYNC_CRON_UTC,
  DAILY_SYNC_JOB_NAME,
  DAILY_SYNC_TIME_WIB,
  formatTimestampJakarta,
  getNextDailySyncJakarta,
} from "@/lib/utils/date";
import {
  DEFAULT_ACTIVITY_STATUSES,
  PRESET_STATUS_COLORS,
  deriveStatusPalette,
  normalizeHexColor,
} from "@/lib/utils/status-colors";
import { cn } from "@/lib/utils/cn";
import type {
  ActivityStatusMaster,
  Project,
  TimelineViewMode,
} from "@/types/domain";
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

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

export function SettingsView() {
  const { effectiveRole } = useAuthSession();
  const isAdmin = canEditMasterData(effectiveRole);
  const {
    dataset,
    isHydrated,
    isSyncing,
    simulateSync,
    createProject,
    renameProject,
    archiveProject,
    restoreProject,
    addProjectToTimeline,
    removeProjectFromTimeline,
    createStatus,
    updateStatus,
    reorderStatuses,
    archiveStatus,
    restoreStatus,
    updateSettings,
    resetDemoData,
    reloadWorkspace,
    getLocalBackupDataset,
  } = useReportingStore();
  const { settings } = dataset;
  const supabaseStatus = getSupabaseBoundaryStatus();

  const [newHolidayDate, setNewHolidayDate] = useState("");
  const [newHolidayName, setNewHolidayName] = useState("");
  const [resetOpen, setResetOpen] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [migrationNotice, setMigrationNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const handleExportJsonBackup = () => {
    const backup = getLocalBackupDataset();
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `PM_Cortex_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMigrationNotice({
      type: "success",
      message: "Downloaded local dataset backup JSON.",
    });
  };

  const handleMigrateLocalToSupabase = async () => {
    setMigrationNotice(null);
    setMigrating(true);
    try {
      const localData = getLocalBackupDataset();
      const res = await fetch("/api/workspace/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dataset: localData }),
      });
      const data = (await res.json()) as {
        insertedCounts?: Record<string, number>;
        error?: string;
      };
      if (!res.ok) {
        setMigrationNotice({
          type: "error",
          message: data.error ?? "Migration failed.",
        });
        return;
      }
      await reloadWorkspace();
      setMigrationNotice({
        type: "success",
        message: `Controlled migration complete (projects inserted: ${data.insertedCounts?.projects ?? 0}, rows: ${data.insertedCounts?.timeline_rows ?? 0}, overrides: ${data.insertedCounts?.manual_overrides ?? 0}; existing records preserved).`,
      });
    } catch {
      setMigrationNotice({
        type: "error",
        message: "Migration request failed.",
      });
    } finally {
      setMigrating(false);
    }
  };

  // Projects master data management state
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [addProjectError, setAddProjectError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<Project | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [archiveTarget, setArchiveTarget] = useState<Project | null>(null);
  const [removeTimelineTarget, setRemoveTimelineTarget] =
    useState<Project | null>(null);

  // Statuses master data management state
  const orderedStatuses = useMemo(
    () =>
      [...(dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES)].sort(
        (a, b) => a.order - b.order
      ),
    [dataset.statuses]
  );
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [editingStatus, setEditingStatus] =
    useState<ActivityStatusMaster | null>(null);
  const [statusNameInput, setStatusNameInput] = useState("");
  const [statusColorInput, setStatusColorInput] = useState("#2563EB");
  const [statusFormError, setStatusFormError] = useState<string | null>(null);
  const [draggedStatusId, setDraggedStatusId] = useState<string | null>(null);

  const openAddStatusDialog = () => {
    setEditingStatus(null);
    setStatusNameInput("");
    setStatusColorInput("#2563EB");
    setStatusFormError(null);
    setStatusDialogOpen(true);
  };

  const openEditStatusDialog = (status: ActivityStatusMaster) => {
    setEditingStatus(status);
    setStatusNameInput(status.name);
    setStatusColorInput(status.colorHex);
    setStatusFormError(null);
    setStatusDialogOpen(true);
  };

  const handleSaveStatus = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = statusNameInput.trim();
    if (!trimmed) {
      setStatusFormError("Status name is required.");
      return;
    }
    const duplicate = orderedStatuses.some(
      (s) =>
        s.id !== editingStatus?.id &&
        s.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setStatusFormError("A status with this name already exists.");
      return;
    }
    const normalizedHex = normalizeHexColor(statusColorInput);
    if (!normalizedHex) {
      setStatusFormError("Enter a valid 6-digit HEX color (e.g. #2563EB).");
      return;
    }

    if (editingStatus) {
      updateStatus(editingStatus.id, { name: trimmed, colorHex: normalizedHex });
    } else {
      createStatus({ name: trimmed, colorHex: normalizedHex });
    }
    setStatusDialogOpen(false);
    setEditingStatus(null);
    setStatusFormError(null);
  };

  const handleDropStatus = (targetId: string) => {
    if (!draggedStatusId || draggedStatusId === targetId) {
      setDraggedStatusId(null);
      return;
    }
    const ids = orderedStatuses.map((s) => s.id);
    const fromIdx = ids.indexOf(draggedStatusId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedStatusId(null);
      return;
    }
    const next = [...ids];
    const [moved] = next.splice(fromIdx, 1);
    if (moved) {
      next.splice(toIdx, 0, moved);
      reorderStatuses(next);
    }
    setDraggedStatusId(null);
  };

  const moveStatusByOffset = (statusId: string, offset: -1 | 1) => {
    const ids = orderedStatuses.map((s) => s.id);
    const idx = ids.indexOf(statusId);
    const nextIdx = idx + offset;
    if (idx === -1 || nextIdx < 0 || nextIdx >= ids.length) return;
    const next = [...ids];
    const [moved] = next.splice(idx, 1);
    if (moved) {
      next.splice(nextIdx, 0, moved);
      reorderStatuses(next);
    }
  };

  const previewPalette = useMemo(
    () => deriveStatusPalette(statusColorInput),
    [statusColorInput]
  );

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setAddProjectError("Project name is required.");
      return;
    }
    const duplicate = dataset.projects.some(
      (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setAddProjectError("A project with this name already exists.");
      return;
    }
    createProject({ name: trimmed });
    setNewProjectName("");
    setAddProjectError(null);
    setAddProjectOpen(false);
  };

  const handleRenameProject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget) return;
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenameError("Project name is required.");
      return;
    }
    const duplicate = dataset.projects.some(
      (p) =>
        p.id !== renameTarget.id &&
        p.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setRenameError("A project with this name already exists.");
      return;
    }
    renameProject(renameTarget.id, trimmed);
    setRenameTarget(null);
    setRenameError(null);
  };

  const toggleWorkingDay = (day: number) => {
    updateSettings((prev) => {
      const exists = prev.workingCapacity.workingDays.includes(day);
      const nextDays = exists
        ? prev.workingCapacity.workingDays.filter((d) => d !== day)
        : [...prev.workingCapacity.workingDays, day].sort((a, b) => a - b);
      if (nextDays.length === 0) return prev;
      return {
        ...prev,
        workingCapacity: {
          ...prev.workingCapacity,
          workingDays: nextDays,
        },
      };
    });
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newHolidayDate || !newHolidayName.trim()) return;
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        holidays: [
          ...prev.workingCapacity.holidays.filter(
            (h) => h.date !== newHolidayDate
          ),
          { date: newHolidayDate, name: newHolidayName.trim() },
        ].sort((a, b) => a.date.localeCompare(b.date)),
      },
    }));
    setNewHolidayDate("");
    setNewHolidayName("");
  };

  const removeHoliday = (date: string) => {
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        holidays: prev.workingCapacity.holidays.filter((h) => h.date !== date),
      },
    }));
  };

  const weekendLabels = WEEKDAYS.filter(
    (w) => !settings.workingCapacity.workingDays.includes(w.day)
  )
    .map((w) => w.label)
    .join(", ");

  return (
    <div className="w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {!isAdmin ? (
          <p className="text-xs text-muted-foreground">
            Personal preferences only. Master data and workspace settings are
            managed by Administrators.
          </p>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2">
          <Badge variant="info">
            Persistence:{" "}
            {supabaseStatus.mode === "demo_mock"
              ? "LocalStorage (Demo)"
              : "Supabase Shared Workspace"}
          </Badge>
          {isAdmin && !supabaseStatus.configured ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => setResetOpen(true)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Demo Data
            </Button>
          ) : null}
        </div>
      </div>

      {isAdmin ? (
        <>
          {/* Projects Master Data */}
      <Card>
        <CardHeader>
          <CardTitle>Projects</CardTitle>
          <Button
            size="xs"
            onClick={() => {
              setNewProjectName("");
              setAddProjectError(null);
              setAddProjectOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Project
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <div data-lenis-prevent-horizontal className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground">
                  <th className="px-4 py-2 text-left">Project Name</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {dataset.projects.map((project) => {
                  const archived = Boolean(project.isArchived);
                  return (
                    <tr
                      key={project.id}
                      className={cn(
                        "hover:bg-muted/30",
                        archived && "opacity-60"
                      )}
                    >
                      <td className="px-4 py-2 font-medium text-foreground">
                        <span className={cn(archived && "line-through")}>
                          {project.name}
                        </span>
                        {isAdmin && <ProjectAliasEditor project={project}/>}
                        {archived ? (
                          <span className="ml-2 text-[11px] text-muted-foreground">
                            (Archived)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {!archived ? (
                            project.inMasterTimeline !== false ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                className="h-[30px] rounded-[7px] bg-emerald-500/12 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 hover:text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25 dark:hover:text-emerald-200"
                                title="Included in Master Timeline (click to remove)"
                                onClick={() => setRemoveTimelineTarget(project)}
                              >
                                <Check
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                Added to Timeline
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="xs"
                                className="h-[30px] rounded-[7px] bg-accent px-2.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-primary/15 hover:text-accent-foreground dark:bg-accent dark:text-accent-foreground dark:hover:bg-primary/25"
                                title="Add project to Master Timeline"
                                onClick={() => addProjectToTimeline(project.id)}
                              >
                                <Plus
                                  className="h-3.5 w-3.5"
                                  aria-hidden="true"
                                />
                                Add to Timeline
                              </Button>
                            )
                          ) : null}
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-[30px] rounded-[7px] bg-accent px-2.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-primary/15 hover:text-accent-foreground dark:bg-accent dark:text-accent-foreground dark:hover:bg-primary/25"
                            onClick={() => {
                              setRenameTarget(project);
                              setRenameValue(project.name);
                              setRenameError(null);
                            }}
                          >
                            <Pencil
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Rename
                          </Button>
                          {archived ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-[30px] rounded-[7px] bg-emerald-500/12 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 hover:text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25 dark:hover:text-emerald-200"
                              onClick={() => restoreProject(project.id)}
                            >
                              <ArchiveRestore
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Restore
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-[30px] rounded-[7px] bg-amber-500/12 px-2.5 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/20 hover:text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25 dark:hover:text-amber-200"
                              onClick={() => setArchiveTarget(project)}
                            >
                              <Archive
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Archive
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Statuses Master Data */}
      <Card>
        <CardHeader>
          <CardTitle>Statuses</CardTitle>
          <Button size="xs" onClick={openAddStatusDialog}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Status
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <div data-lenis-prevent-horizontal className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground">
                  <th className="w-9 px-3 py-2 text-left" aria-label="Reorder" />
                  <th className="px-3 py-2 text-left">Status Name</th>
                  <th className="px-3 py-2 text-left">Color</th>
                  <th className="px-3 py-2 text-left">Status Preview</th>
                  <th className="px-4 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orderedStatuses.map((status) => {
                  const archived = Boolean(status.isArchived);
                  const palette = deriveStatusPalette(status.colorHex);
                  return (
                    <tr
                      key={status.id}
                      draggable
                      onDragStart={() => setDraggedStatusId(status.id)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => handleDropStatus(status.id)}
                      onDragEnd={() => setDraggedStatusId(null)}
                      className={cn(
                        "hover:bg-muted/30",
                        archived && "opacity-60",
                        draggedStatusId === status.id && "bg-muted/50"
                      )}
                    >
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          aria-label={`Reorder ${status.name}`}
                          onKeyDown={(e) => {
                            if (e.key === "ArrowUp") {
                              e.preventDefault();
                              moveStatusByOffset(status.id, -1);
                            } else if (e.key === "ArrowDown") {
                              e.preventDefault();
                              moveStatusByOffset(status.id, 1);
                            }
                          }}
                          className="cursor-grab rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
                        >
                          <GripVertical
                            className="h-3.5 w-3.5"
                            aria-hidden="true"
                          />
                        </button>
                      </td>
                      <td className="px-3 py-2 font-medium text-foreground">
                        <span className={cn(archived && "line-through")}>
                          {status.name}
                        </span>
                        {archived ? (
                          <span className="ml-2 text-[11px] text-muted-foreground">
                            (Archived)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            className="h-3 w-3 rounded-full border border-border/60"
                            style={{ backgroundColor: palette.hex }}
                            aria-hidden="true"
                          />
                          <span className="tabular-nums-mono text-[11px] text-muted-foreground">
                            {palette.hex}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className="inline-flex h-6 items-center gap-1.5 rounded-[6px] border px-2 text-[11px] font-medium"
                          style={{
                            backgroundColor: palette.lightBg,
                            borderColor: palette.lightBorder,
                            color: palette.lightText,
                          }}
                        >
                          <span>{status.name}</span>
                          <ChevronDown
                            className="h-3 w-3 opacity-65"
                            aria-hidden="true"
                          />
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="xs"
                            className="h-[30px] rounded-[7px] bg-accent px-2.5 text-xs font-medium text-accent-foreground transition-colors hover:bg-primary/15 hover:text-accent-foreground dark:bg-accent dark:text-accent-foreground dark:hover:bg-primary/25"
                            onClick={() => openEditStatusDialog(status)}
                          >
                            <Pencil
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            Edit
                          </Button>
                          {archived ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-[30px] rounded-[7px] bg-emerald-500/12 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 hover:text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25 dark:hover:text-emerald-200"
                              onClick={() => restoreStatus(status.id)}
                            >
                              <ArchiveRestore
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Restore
                            </Button>
                          ) : (
                            <Button
                              variant="ghost"
                              size="xs"
                              className="h-[30px] rounded-[7px] bg-amber-500/12 px-2.5 text-xs font-medium text-amber-700 transition-colors hover:bg-amber-500/20 hover:text-amber-800 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25 dark:hover:text-amber-200"
                              onClick={() => archiveStatus(status.id)}
                            >
                              <Archive
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Archive
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* 1. General */}
      <Card>
        <CardHeader>
          <CardTitle>General</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label htmlFor="set-app-name" className="block text-[11px] font-medium">
              Application Name
            </label>
            <Input
              id="set-app-name"
              value={settings.general.appName}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  general: { ...prev.general, appName: e.target.value },
                }))
              }
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="set-tz" className="block text-[11px] font-medium">
              Reporting Timezone
            </label>
            <NativeSelect
              id="set-tz"
              className="w-full"
              value={settings.general.timezone}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  general: { ...prev.general, timezone: e.target.value },
                  workingCapacity: {
                    ...prev.workingCapacity,
                    timezone: e.target.value,
                  },
                }))
              }
            >
              <option value="Asia/Jakarta">Asia/Jakarta (WIB · UTC+7)</option>
              <option value="Asia/Singapore">Asia/Singapore (SGT · UTC+8)</option>
              <option value="UTC">UTC</option>
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <label htmlFor="set-date-fmt" className="block text-[11px] font-medium">
              Date Format
            </label>
            <NativeSelect
              id="set-date-fmt"
              className="w-full"
              value={settings.general.dateFormat}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  general: {
                    ...prev.general,
                    dateFormat: e.target.value as typeof prev.general.dateFormat,
                  },
                }))
              }
            >
              <option value="dd MMM yyyy">07 Dec 2026 (dd MMM yyyy)</option>
              <option value="yyyy-MM-dd">2026-12-07 (ISO yyyy-MM-dd)</option>
              <option value="MMM dd, yyyy">Dec 07, 2026 (MMM dd, yyyy)</option>
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <label htmlFor="set-default-view" className="block text-[11px] font-medium">
              Default Timeline View
            </label>
            <NativeSelect
              id="set-default-view"
              className="w-full"
              value={settings.general.defaultTimelineView}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  general: {
                    ...prev.general,
                    defaultTimelineView: e.target.value as TimelineViewMode,
                  },
                }))
              }
            >
              <option value="weekly">Weekly (W1–W4)</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </NativeSelect>
          </div>
        </CardContent>
      </Card>

      {/* 2. Working Capacity */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Working Capacity</CardTitle>
            <p className="text-[11px] text-muted-foreground">
              Changes immediately recalculate available capacity on Team
              Workload and Dashboard.
            </p>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 max-w-3xl">
            <div className="space-y-1 max-w-xs">
              <label
                htmlFor="set-hours-day"
                className="block text-[11px] font-medium"
              >
                Default Working Hours per Day
              </label>
              <Input
                id="set-hours-day"
                type="number"
                min={1}
                max={16}
                step={0.5}
                value={settings.workingCapacity.hoursPerDay}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isNaN(val) || val <= 0 || val > 16) return;
                  updateSettings((prev) => ({
                    ...prev,
                    workingCapacity: {
                      ...prev.workingCapacity,
                      hoursPerDay: val,
                    },
                  }));
                }}
              />
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium">
                Working Days (Weekend: {weekendLabels || "None"})
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {WEEKDAYS.map((wd) => {
                  const active =
                    settings.workingCapacity.workingDays.includes(wd.day);
                  return (
                    <button
                      key={wd.day}
                      type="button"
                      onClick={() => toggleWorkingDay(wd.day)}
                      aria-pressed={active}
                      className={`h-8 rounded-md border px-2.5 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-surface text-muted-foreground hover:bg-muted"
                      }`}
                    >
                      {wd.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Holiday Configuration */}
          <div className="space-y-2 border-t border-border pt-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">
                Configured Holidays (Excluded from Working Capacity)
              </span>
              <Badge variant="neutral">Phase 02 Supabase Table Planned</Badge>
            </div>

            <form
              onSubmit={handleAddHoliday}
              className="flex flex-wrap items-center gap-2 max-w-2xl"
            >
              <Input
                aria-label="Holiday date"
                type="date"
                className="w-40"
                value={newHolidayDate}
                onChange={(e) => setNewHolidayDate(e.target.value)}
              />
              <Input
                aria-label="Holiday name"
                placeholder="Holiday name…"
                className="flex-1 min-w-[180px]"
                value={newHolidayName}
                onChange={(e) => setNewHolidayName(e.target.value)}
              />
              <Button type="submit" variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Holiday
              </Button>
            </form>

            <ul className="divide-y divide-border rounded border border-border">
              {settings.workingCapacity.holidays.map((h) => (
                <li
                  key={h.date}
                  className="flex items-center justify-between px-3 py-1.5 text-xs"
                >
                  <div>
                    <span className="tabular-nums-mono font-medium mr-2">
                      {h.date}
                    </span>
                    <span className="text-muted-foreground">{h.name}</span>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Remove holiday ${h.name}`}
                    onClick={() => removeHoliday(h.date)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>

      {/* 3. Timeline */}
      <Card>
        <CardHeader>
          <CardTitle>Timeline</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="rounded border border-border bg-muted/35 p-3">
            <div className="text-[11px] font-semibold text-foreground">
              Centralized Weekly Reporting Buckets (Asia/Jakarta)
            </div>
            <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs tabular-nums-mono">
              {settings.timeline.buckets.map((b) => (
                <div
                  key={b.week}
                  className="rounded border border-border bg-surface px-2.5 py-1.5"
                >
                  <span className="font-semibold">{b.label}:</span>{" "}
                  <span className="text-muted-foreground">
                    Day {b.startDay}–{b.week === 4 ? "End" : b.endDay}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {[
              {
                label: "Show Activity Count",
                desc: "Display numeric counts inside weekly cells",
                checked: settings.timeline.showActivityCount,
                key: "showActivityCount" as const,
              },
              {
                label: "Show Comment Indicators",
                desc: "Display corner marker on cells with task titles or notes",
                checked: settings.timeline.showCommentIndicators,
                key: "showCommentIndicators" as const,
              },
              {
                label: "Show Data Source Indicators",
                desc: "Display non-color M / + / P / H badges on cells",
                checked: settings.timeline.showDataSourceIndicators,
                key: "showDataSourceIndicators" as const,
              },
              {
                label: "Default Expanded Project Groups",
                desc: "Expand all projects automatically on initial load",
                checked: settings.timeline.defaultExpanded,
                key: "defaultExpanded" as const,
              },
            ].map((item) => (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2"
              >
                <div>
                  <div className="text-xs font-medium">{item.label}</div>
                  <div className="text-[11px] text-muted-foreground">
                    {item.desc}
                  </div>
                </div>
                <Switch
                  checked={item.checked}
                  aria-label={item.label}
                  onCheckedChange={(checked) =>
                    updateSettings((prev) => ({
                      ...prev,
                      timeline: { ...prev.timeline, [item.key]: checked },
                    }))
                  }
                />
              </div>
            ))}
          </div>

          <div className="space-y-1 max-w-xs">
            <label
              htmlFor="set-color-scheme"
              className="block text-[11px] font-medium"
            >
              Cell Color Contrast
            </label>
            <NativeSelect
              id="set-color-scheme"
              className="w-full"
              value={settings.timeline.colorScheme}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  timeline: {
                    ...prev.timeline,
                    colorScheme: e.target.value as "default" | "high_contrast",
                  },
                }))
              }
            >
              <option value="default">Standard Subtle Palette</option>
              <option value="high_contrast">Higher Contrast Tints</option>
            </NativeSelect>
          </div>
        </CardContent>
      </Card>

      {/* 4. Synchronization */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Synchronization</CardTitle>
            <p className="text-[11px] text-muted-foreground">
              Daily automated synchronization via Supabase Cron + Edge Functions
              ({DAILY_SYNC_JOB_NAME} · {DAILY_SYNC_CRON_UTC} UTC).
            </p>
          </div>
          <Button
            variant="outline"
            size="xs"
            disabled={isSyncing}
            onClick={() => void simulateSync()}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", isSyncing && "animate-spin")}
              aria-hidden="true"
            />
            {isSyncing ? "Syncing…" : "Sync Now"}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2">
              <div>
                <div className="text-xs font-medium">Daily Automatic Sync</div>
                <div className="text-[11px] text-muted-foreground">
                  Runs once daily at {DAILY_SYNC_TIME_WIB} WIB (incl. weekends)
                </div>
              </div>
              <Switch
                checked={settings.sync.dailyAutoSyncEnabled}
                aria-label="Daily Automatic Sync"
                onCheckedChange={(checked) =>
                  updateSettings((prev) => ({
                    ...prev,
                    sync: { ...prev.sync, dailyAutoSyncEnabled: checked },
                  }))
                }
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="set-unmapped-behavior"
                className="block text-[11px] font-medium"
              >
                Unmapped Task Behavior
              </label>
              <NativeSelect
                id="set-unmapped-behavior"
                className="w-full"
                value={settings.sync.unmappedTaskBehavior}
                onChange={(e) =>
                  updateSettings((prev) => ({
                    ...prev,
                    sync: {
                      ...prev.sync,
                      unmappedTaskBehavior: e.target.value as
                        | "queue_unmapped"
                        | "use_default_row",
                    },
                  }))
                }
              >
                <option value="queue_unmapped">
                  Queue in Unmapped Tasks (Recommended)
                </option>
                <option value="use_default_row">
                  Assign to Project Default Activity Row
                </option>
              </NativeSelect>
            </div>
          </div>

          {/* Schedule & Status Readout */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded border border-border bg-muted/35 px-3 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Scheduled Time
              </div>
              <div className="mt-0.5 text-xs font-semibold tabular-nums-mono">
                {DAILY_SYNC_TIME_WIB} WIB
              </div>
              <div className="text-[10px] text-muted-foreground tabular-nums-mono">
                {DAILY_SYNC_JOB_NAME} ({DAILY_SYNC_CRON_UTC})
              </div>
            </div>
            <div className="rounded border border-border bg-muted/35 px-3 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Last Successful Sync
              </div>
              <div
                className="mt-0.5 text-xs font-semibold tabular-nums-mono"
                suppressHydrationWarning
              >
                {isHydrated
                  ? formatTimestampJakarta(dataset.lastSyncedAt)
                  : "07 Dec 2026, 09:00"}
              </div>
              <div className="text-[10px] text-muted-foreground">
                Trigger:{" "}
                {dataset.syncLogs[0]?.trigger === "automatic"
                  ? "Automatic"
                  : "Manual"}
              </div>
            </div>
            <div className="rounded border border-border bg-muted/35 px-3 py-2">
              <div className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Next Scheduled Sync
              </div>
              <div
                className="mt-0.5 text-xs font-semibold tabular-nums-mono"
                suppressHydrationWarning
              >
                {settings.sync.dailyAutoSyncEnabled
                  ? isHydrated
                    ? formatTimestampJakarta(getNextDailySyncJakarta())
                    : "08 Dec 2026, 09:00"
                  : "Disabled"}
              </div>
              <div className="text-[10px] text-muted-foreground">
                Asia/Jakarta (UTC+7)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2">
              <div>
                <div className="text-xs font-medium">
                  Manual Override Protection
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Prevent sync jobs from overwriting manual counts
                </div>
              </div>
              <Switch
                checked={settings.sync.protectManualOverrides}
                aria-label="Manual override protection"
                onCheckedChange={(checked) =>
                  updateSettings((prev) => ({
                    ...prev,
                    sync: { ...prev.sync, protectManualOverrides: checked },
                  }))
                }
              />
            </div>
            <div className="flex items-center justify-between gap-2 rounded border border-border px-3 py-2">
              <div>
                <div className="text-xs font-medium">
                  Historical Data Preservation
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Retain Excel baseline entries without Klaarin IDs
                </div>
              </div>
              <Switch
                checked={settings.sync.preserveHistoricalData}
                aria-label="Historical data preservation"
                onCheckedChange={(checked) =>
                  updateSettings((prev) => ({
                    ...prev,
                    sync: { ...prev.sync, preserveHistoricalData: checked },
                  }))
                }
              />
            </div>
          </div>

          {/* Synchronization History */}
          <div className="space-y-1.5 border-t border-border pt-3">
            <div className="text-xs font-semibold text-foreground">
              Synchronization History
            </div>
            <div data-lenis-prevent-horizontal className="overflow-x-auto rounded border border-border">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-[11px] font-semibold text-muted-foreground">
                    <th className="px-2.5 py-1.5 text-left">Timestamp (WIB)</th>
                    <th className="px-2.5 py-1.5 text-left">Scope</th>
                    <th className="px-2.5 py-1.5 text-left">Trigger</th>
                    <th className="px-2.5 py-1.5 text-left">Status</th>
                    <th className="px-2.5 py-1.5 text-right">New</th>
                    <th className="px-2.5 py-1.5 text-right">Updated</th>
                    <th className="px-2.5 py-1.5 text-right">Unchanged</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {dataset.syncLogs.slice(0, 6).map((log) => (
                    <tr key={log.id}>
                      <td
                        className="px-2.5 py-1.5 tabular-nums-mono text-[11px] text-muted-foreground whitespace-nowrap"
                        suppressHydrationWarning
                      >
                        {isHydrated
                          ? formatTimestampJakarta(log.timestamp)
                          : "07 Dec 2026, 09:00"}
                      </td>
                      <td className="px-2.5 py-1.5 font-medium">
                        {log.projectName}
                      </td>
                      <td className="px-2.5 py-1.5">
                        <Badge
                          variant={
                            log.trigger === "automatic" ? "info" : "neutral"
                          }
                        >
                          {log.trigger === "automatic" ? "Automatic" : "Manual"}
                        </Badge>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <Badge
                          variant={
                            log.status === "failed" ? "error" : "success"
                          }
                        >
                          {log.status === "failed" ? "Failed" : "Success (Mock)"}
                        </Badge>
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums-mono">
                        {log.newTasks}
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums-mono">
                        {log.updatedTasks}
                      </td>
                      <td className="px-2.5 py-1.5 text-right tabular-nums-mono">
                        {log.unchangedTasks}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </CardContent>
      </Card>

          {/* Workspace Backup & Controlled Supabase Migration */}
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Workspace Backup &amp; Migration</CardTitle>
                <p className="text-[11px] text-muted-foreground">
                  Export a JSON backup of local records or run a duplicate-safe
                  migration into Supabase without overwriting existing database
                  records.
                </p>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportJsonBackup}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Export Local Backup (.json)
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={!supabaseStatus.configured || migrating}
                  onClick={() => void handleMigrateLocalToSupabase()}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {migrating
                    ? "Migrating…"
                    : "Migrate Local Data to Supabase"}
                </Button>
              </div>
              {migrationNotice ? (
                <p
                  role="status"
                  className={cn(
                    "text-xs",
                    migrationNotice.type === "error"
                      ? "text-error"
                      : "text-success"
                  )}
                >
                  {migrationNotice.message}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </>
      ) : null}

      {/* 5. Appearance (Personal Preferences for all roles) */}
      <Card>
        <CardHeader>
          <CardTitle>Appearance</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-3 max-w-4xl">
          <div className="space-y-1">
            <label htmlFor="set-theme" className="block text-[11px] font-medium">
              Theme
            </label>
            <NativeSelect
              id="set-theme"
              className="w-full"
              value={settings.appearance.theme}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  appearance: {
                    ...prev.appearance,
                    theme: e.target.value as "light" | "dark" | "system",
                  },
                }))
              }
            >
              <option value="light">Light (Default)</option>
              <option value="dark">Dark</option>
              <option value="system">System</option>
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="set-sidebar-density"
              className="block text-[11px] font-medium"
            >
              Sidebar Density
            </label>
            <NativeSelect
              id="set-sidebar-density"
              className="w-full"
              value={settings.appearance.sidebarDensity}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  appearance: {
                    ...prev.appearance,
                    sidebarDensity: e.target.value as "compact" | "comfortable",
                  },
                }))
              }
            >
              <option value="comfortable">Comfortable</option>
              <option value="compact">Compact</option>
            </NativeSelect>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="set-table-density"
              className="block text-[11px] font-medium"
            >
              Table Density
            </label>
            <NativeSelect
              id="set-table-density"
              className="w-full"
              value={settings.appearance.tableDensity}
              onChange={(e) =>
                updateSettings((prev) => ({
                  ...prev,
                  appearance: {
                    ...prev.appearance,
                    tableDensity: e.target.value as "compact" | "comfortable",
                  },
                }))
              }
            >
              <option value="compact">Compact (Spreadsheet)</option>
              <option value="comfortable">Comfortable</option>
            </NativeSelect>
          </div>
        </CardContent>
      </Card>

      {/* Simplified Add Project Dialog */}
      <Dialog open={addProjectOpen} onOpenChange={setAddProjectOpen}>
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Add Project</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateProject} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="settings-new-project-name"
                className="block text-[11px] font-medium"
              >
                Project Name
              </label>
              <Input
                id="settings-new-project-name"
                placeholder="Enter project name…"
                value={newProjectName}
                onChange={(e) => {
                  setNewProjectName(e.target.value);
                  setAddProjectError(null);
                }}
              />
            </div>
            {addProjectError ? (
              <p role="alert" className="text-xs text-error">
                {addProjectError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddProjectOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Add Project</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename Project Dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => !open && setRenameTarget(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRenameProject} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="settings-rename-project-name"
                className="block text-[11px] font-medium"
              >
                Project Name
              </label>
              <Input
                id="settings-rename-project-name"
                value={renameValue}
                onChange={(e) => {
                  setRenameValue(e.target.value);
                  setRenameError(null);
                }}
              />
            </div>
            {renameError ? (
              <p role="alert" className="text-xs text-error">
                {renameError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </Button>
              <Button type="submit">Save Name</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Remove Project from Master Timeline Confirmation */}
      <Dialog
        open={removeTimelineTarget !== null}
        onOpenChange={(open) => !open && setRemoveTimelineTarget(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Remove from Master Timeline?</DialogTitle>
            <DialogDescription>
              Remove “{removeTimelineTarget?.name}” from the Master Timeline?
              The project, historical records, comments, and overrides remain
              preserved, and you can add it back anytime.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setRemoveTimelineTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removeTimelineTarget) {
                  removeProjectFromTimeline(removeTimelineTarget.id);
                }
                setRemoveTimelineTarget(null);
              }}
            >
              Remove from Timeline
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Archive Project Confirmation */}
      <Dialog
        open={archiveTarget !== null}
        onOpenChange={(open) => !open && setArchiveTarget(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Archive Project?</DialogTitle>
            <DialogDescription>
              Archive “{archiveTarget?.name}”? Historical records, comments, and
              overrides remain preserved, and automatic synchronization will be
              paused until restored.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchiveTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (archiveTarget) {
                  archiveProject(archiveTarget.id);
                }
                setArchiveTarget(null);
              }}
            >
              Archive Project
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add / Edit Status Dialog */}
      <Dialog
        open={statusDialogOpen}
        onOpenChange={(open) => {
          setStatusDialogOpen(open);
          if (!open) {
            setEditingStatus(null);
            setStatusFormError(null);
          }
        }}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>
              {editingStatus ? "Edit Status" : "Add Status"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveStatus} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="settings-status-name"
                className="block text-[11px] font-medium"
              >
                Status Name
              </label>
              <Input
                id="settings-status-name"
                placeholder="Enter status name…"
                value={statusNameInput}
                onChange={(e) => {
                  setStatusNameInput(e.target.value);
                  setStatusFormError(null);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium">Color</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {PRESET_STATUS_COLORS.map((preset) => {
                  const selected =
                    normalizeHexColor(statusColorInput) === preset.hex;
                  return (
                    <button
                      key={preset.hex}
                      type="button"
                      title={preset.label}
                      aria-label={`Select ${preset.label} (${preset.hex})`}
                      aria-pressed={selected}
                      onClick={() => {
                        setStatusColorInput(preset.hex);
                        setStatusFormError(null);
                      }}
                      className={cn(
                        "h-6 w-6 rounded-md border transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        selected
                          ? "scale-105 border-foreground ring-2 ring-foreground/20"
                          : "border-border hover:scale-105"
                      )}
                      style={{ backgroundColor: preset.hex }}
                    />
                  );
                })}
                <Input
                  aria-label="Custom HEX color"
                  value={statusColorInput}
                  onChange={(e) => {
                    setStatusColorInput(e.target.value);
                    setStatusFormError(null);
                  }}
                  placeholder="#2563EB"
                  className="h-7 w-24 tabular-nums-mono text-[11px]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium">Live Preview</div>
              <div className="rounded-[10px] border border-border bg-muted/30 px-3 py-2">
                <span
                  className="inline-flex h-6 items-center gap-1.5 rounded-[6px] border px-2 text-[11px] font-medium"
                  style={{
                    backgroundColor: previewPalette.lightBg,
                    borderColor: previewPalette.lightBorder,
                    color: previewPalette.lightText,
                  }}
                >
                  <span>{statusNameInput.trim() || "Status Preview"}</span>
                  <ChevronDown
                    className="h-3 w-3 opacity-65"
                    aria-hidden="true"
                  />
                </span>
              </div>
            </div>

            {statusFormError ? (
              <p role="alert" className="text-xs text-error">
                {statusFormError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setStatusDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Save</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Demo Data Confirmation */}
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset Demonstration Data</DialogTitle>
            <DialogDescription>
              Restore all projects, timeline cells, manual overrides,
              integrations, and settings to the initial PM Cortex demo state?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setResetOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                resetDemoData();
                setResetOpen(false);
              }}
            >
              Reset Demo Data
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
