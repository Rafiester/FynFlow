"use client";

import React, { useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  ChevronDown,
  Download,
  GripVertical,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { canEditMasterData } from "@/lib/auth/permissions";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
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
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Switch,
} from "@/components/ui/controls";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  SettingsRow,
  SettingsSectionHeader,
  ThemePreviewSelector,
} from "./settings-row";
import { ProjectAliasesDialog } from "./project-alias-editor";

type SettingsTab =
  | "general"
  | "projects"
  | "statuses"
  | "capacity"
  | "timeline"
  | "appearance"
  | "data";

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: "general", label: "General" },
  { id: "projects", label: "Projects" },
  { id: "statuses", label: "Statuses" },
  { id: "capacity", label: "Capacity" },
  { id: "timeline", label: "Timeline" },
  { id: "appearance", label: "Appearance" },
  { id: "data", label: "Data & Backup" },
];

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

function isValidTab(value: string | null): value is SettingsTab {
  return SETTINGS_TABS.some((t) => t.id === value);
}

export function SettingsView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { effectiveRole } = useAuthSession();
  const isAdmin = canEditMasterData(effectiveRole);
  const {
    dataset,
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

  const tabParam = searchParams.get("tab");
  const activeTab: SettingsTab = isValidTab(tabParam) ? tabParam : "general";

  const selectTab = (tab: SettingsTab) => {
    router.replace(tab === "general" ? "/settings" : `/settings?tab=${tab}`, {
      scroll: false,
    });
  };

  // Subtle temporary toast feedback
  const toastIdRef = useRef(0);
  const [toast, setToast] = useState<{
    kind: "success" | "error";
    text: string;
    id: number;
  } | null>(null);

  const showToast = (kind: "success" | "error", text: string) => {
    const id = ++toastIdRef.current;
    setToast({ kind, text, id });
    window.setTimeout(() => {
      setToast((current) => (current?.id === id ? null : current));
    }, 3800);
  };

  // Data & Backup state
  const [resetOpen, setResetOpen] = useState(false);
  const [migrating, setMigrating] = useState(false);

  // Holiday dialog state
  const [holidayDialogOpen, setHolidayDialogOpen] = useState(false);
  const [newHolidayDate, setNewHolidayDate] = useState("");
  const [newHolidayName, setNewHolidayName] = useState("");
  const [holidayError, setHolidayError] = useState<string | null>(null);

  // Projects tab filters & dialogs
  const [projectSearch, setProjectSearch] = useState("");
  const [projectStatusFilter, setProjectStatusFilter] = useState<
    "active" | "all" | "archived"
  >("active");
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState("");
  const [addProjectError, setAddProjectError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<Project | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [aliasTarget, setAliasTarget] = useState<Project | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Project | null>(null);
  const [removeTimelineTarget, setRemoveTimelineTarget] =
    useState<Project | null>(null);

  // Statuses tab state
  const orderedStatuses = useMemo(
    () =>
      [...(dataset.statuses ?? DEFAULT_ACTIVITY_STATUSES)].sort(
        (a, b) => a.order - b.order,
      ),
    [dataset.statuses],
  );
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);
  const [editingStatus, setEditingStatus] =
    useState<ActivityStatusMaster | null>(null);
  const [statusNameInput, setStatusNameInput] = useState("");
  const [statusColorInput, setStatusColorInput] = useState("#2563EB");
  const [statusFormError, setStatusFormError] = useState<string | null>(null);
  const [draggedStatusId, setDraggedStatusId] = useState<string | null>(null);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return dataset.projects.filter((p) => {
      const archived = Boolean(p.isArchived);
      if (projectStatusFilter === "active" && archived) return false;
      if (projectStatusFilter === "archived" && !archived) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.aliases ?? []).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [dataset.projects, projectSearch, projectStatusFilter]);

  const previewPalette = useMemo(
    () => deriveStatusPalette(statusColorInput),
    [statusColorInput],
  );

  const handleExportJsonBackup = () => {
    const backup = getLocalBackupDataset();
    const blob = new Blob([JSON.stringify(backup, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `FynFlow_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast("success", "Exported local backup JSON.");
  };

  const handleMigrateLocalToSupabase = async () => {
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
        showToast("error", data.error ?? "Migration failed.");
        return;
      }
      await reloadWorkspace();
      showToast(
        "success",
        `Migrated ${data.insertedCounts?.projects ?? 0} projects, ${data.insertedCounts?.timeline_rows ?? 0} rows, ${data.insertedCounts?.manual_overrides ?? 0} overrides (existing records preserved).`,
      );
    } catch {
      showToast("error", "Migration request failed. Check your connection.");
    } finally {
      setMigrating(false);
    }
  };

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
        s.name.trim().toLowerCase() === trimmed.toLowerCase(),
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
      updateStatus(editingStatus.id, {
        name: trimmed,
        colorHex: normalizedHex,
      });
      showToast("success", `Updated status "${trimmed}".`);
    } else {
      createStatus({ name: trimmed, colorHex: normalizedHex });
      showToast("success", `Added status "${trimmed}".`);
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
      showToast("success", "Updated status order.");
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

  const handleCreateProject = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) {
      setAddProjectError("Project name is required.");
      return;
    }
    const duplicate = dataset.projects.some(
      (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      setAddProjectError("A project with this name already exists.");
      return;
    }
    createProject({ name: trimmed });
    setNewProjectName("");
    setAddProjectError(null);
    setAddProjectOpen(false);
    showToast("success", `Added project "${trimmed}".`);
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
        p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (duplicate) {
      setRenameError("A project with this name already exists.");
      return;
    }
    renameProject(renameTarget.id, trimmed);
    setRenameTarget(null);
    setRenameError(null);
    showToast("success", `Renamed project to "${trimmed}".`);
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
    showToast("success", "Updated working schedule.");
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    setHolidayError(null);
    if (!newHolidayDate) {
      setHolidayError("Select a holiday date.");
      return;
    }
    const trimmedName = newHolidayName.trim();
    if (!trimmedName) {
      setHolidayError("Enter a holiday name.");
      return;
    }
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        holidays: [
          ...prev.workingCapacity.holidays.filter(
            (h) => h.date !== newHolidayDate,
          ),
          { date: newHolidayDate, name: trimmedName },
        ].sort((a, b) => a.date.localeCompare(b.date)),
      },
    }));
    setNewHolidayDate("");
    setNewHolidayName("");
    setHolidayDialogOpen(false);
    showToast("success", `Added holiday "${trimmedName}".`);
  };

  const removeHoliday = (date: string) => {
    updateSettings((prev) => ({
      ...prev,
      workingCapacity: {
        ...prev.workingCapacity,
        holidays: prev.workingCapacity.holidays.filter((h) => h.date !== date),
      },
    }));
    showToast("success", "Removed holiday.");
  };

  const weekendLabels = WEEKDAYS.filter(
    (w) => !settings.workingCapacity.workingDays.includes(w.day),
  )
    .map((w) => w.label)
    .join(", ");

  const persistenceLabel =
    supabaseStatus.mode === "demo_mock"
      ? "Local mode"
      : "Connected workspace";

  const readOnlyNotice = !isAdmin ? (
    <p className="rounded-[8px] border border-border bg-muted/40 px-3.5 py-2 text-xs text-muted-foreground">
      Workspace settings are managed by Administrators. You can customize your
      personal interface preferences in the Appearance tab.
    </p>
  ) : null;

  return (
    <div className="w-full min-w-0 space-y-5">
      {toast ? (
        <div
          role={toast.kind === "error" ? "alert" : "status"}
          className={cn(
            "fixed bottom-4 right-4 z-50 flex max-w-sm items-center gap-2.5 rounded-[8px] border bg-surface px-3.5 py-2.5 text-xs shadow-md transition-opacity duration-150 motion-reduce:transition-none",
            toast.kind === "error"
              ? "border-error/40 text-error"
              : "border-border text-foreground",
          )}
        >
          {toast.kind === "error" ? (
            <AlertCircle className="size-4 shrink-0 text-error" aria-hidden="true" />
          ) : (
            <CheckCircle2
              className="size-4 shrink-0 text-success"
              aria-hidden="true"
            />
          )}
          <span className="flex-1">{toast.text}</span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => setToast(null)}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* Compact Workspace Heading */}
      <header className="space-y-1">
        <h1 className="text-[22px] font-semibold leading-tight tracking-tight text-foreground">
          Workspace settings
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>Configure FynFlow to match your workflow.</span>
          <span className="text-border" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground/80">
            <span
              className={cn(
                "size-1.5 rounded-full",
                supabaseStatus.configured ? "bg-success" : "bg-muted-foreground/60",
              )}
              aria-hidden="true"
            />
            {persistenceLabel}
          </span>
        </div>
      </header>

      {/* Underline Tab Navigation */}
      <div className="-mt-1 border-b border-border">
        <nav
          role="tablist"
          aria-label="Settings sections"
          className="flex items-center gap-5 overflow-x-auto"
        >
          {SETTINGS_TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => selectTab(tab.id)}
                className={cn(
                  "shrink-0 border-b-2 pb-2.5 text-[13px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  active
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent font-normal text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Tab Content */}
      <div role="tabpanel" className="space-y-5">
        {/* TAB 1: GENERAL */}
        {activeTab === "general" ? (
          <div className="space-y-4">
            {readOnlyNotice}
            <Card className="overflow-hidden">
              <div className="divide-y divide-border/70">
                <SettingsRow
                  label="Application Name"
                  description="Displayed as your workspace name across exports and reports."
                  htmlFor="set-app-name"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <Input
                    id="set-app-name"
                    disabled={!isAdmin}
                    className="h-[34px] w-full rounded-[7px] text-[13px]"
                    value={settings.general.appName}
                    onChange={(e) =>
                      updateSettings((prev) => ({
                        ...prev,
                        general: { ...prev.general, appName: e.target.value },
                      }))
                    }
                    onBlur={() => showToast("success", "Saved application name.")}
                  />
                </SettingsRow>

                <SettingsRow
                  label="Reporting Timezone"
                  description="Applies to timeline weekly buckets, timestamps, and daily sync boundaries."
                  htmlFor="set-tz"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <NativeSelect
                    id="set-tz"
                    disabled={!isAdmin}
                    className="h-[34px] w-full rounded-[7px] text-[13px]"
                    value={settings.general.timezone}
                    onChange={(e) => {
                      updateSettings((prev) => ({
                        ...prev,
                        general: { ...prev.general, timezone: e.target.value },
                        workingCapacity: {
                          ...prev.workingCapacity,
                          timezone: e.target.value,
                        },
                      }));
                      showToast("success", "Updated reporting timezone.");
                    }}
                  >
                    <option value="Asia/Jakarta">
                      Asia/Jakarta (WIB · UTC+7)
                    </option>
                    <option value="Asia/Singapore">
                      Asia/Singapore (SGT · UTC+8)
                    </option>
                    <option value="UTC">UTC</option>
                  </NativeSelect>
                </SettingsRow>

                <SettingsRow
                  label="Date Format"
                  description="Preferred date format for tables and timeline tooltips."
                  htmlFor="set-date-fmt"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <NativeSelect
                    id="set-date-fmt"
                    disabled={!isAdmin}
                    className="h-[34px] w-full rounded-[7px] text-[13px]"
                    value={settings.general.dateFormat}
                    onChange={(e) => {
                      updateSettings((prev) => ({
                        ...prev,
                        general: {
                          ...prev.general,
                          dateFormat: e.target
                            .value as typeof prev.general.dateFormat,
                        },
                      }));
                      showToast("success", "Updated date format.");
                    }}
                  >
                    <option value="dd MMM yyyy">
                      07 Dec 2026 (dd MMM yyyy)
                    </option>
                    <option value="yyyy-MM-dd">
                      2026-12-07 (ISO yyyy-MM-dd)
                    </option>
                    <option value="MMM dd, yyyy">
                      Dec 07, 2026 (MMM dd, yyyy)
                    </option>
                  </NativeSelect>
                </SettingsRow>

                <SettingsRow
                  label="Default Timeline View"
                  description="Initial granularity selected when opening Master Timeline."
                  htmlFor="set-default-view"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[280px]"
                >
                  <NativeSelect
                    id="set-default-view"
                    disabled={!isAdmin}
                    className="h-[34px] w-full rounded-[7px] text-[13px]"
                    value={settings.general.defaultTimelineView}
                    onChange={(e) => {
                      updateSettings((prev) => ({
                        ...prev,
                        general: {
                          ...prev.general,
                          defaultTimelineView: e.target
                            .value as TimelineViewMode,
                        },
                      }));
                      showToast("success", "Updated default timeline view.");
                    }}
                  >
                    <option value="weekly">Weekly (W1–W4)</option>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </NativeSelect>
                </SettingsRow>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 2: PROJECTS */}
        {activeTab === "projects" ? (
          <div className="space-y-4">
            {readOnlyNotice}
            <Card className="min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-[240px]">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      aria-label="Search projects"
                      placeholder="Search projects or aliases…"
                      value={projectSearch}
                      onChange={(e) => setProjectSearch(e.target.value)}
                      className="h-[32px] rounded-[7px] pl-8 text-xs"
                    />
                  </div>
                  <NativeSelect
                    aria-label="Filter projects by status"
                    value={projectStatusFilter}
                    onChange={(e) =>
                      setProjectStatusFilter(
                        e.target.value as "active" | "all" | "archived",
                      )
                    }
                    className="h-[32px] rounded-[7px] text-xs"
                  >
                    <option value="active">Active projects</option>
                    <option value="all">All projects</option>
                    <option value="archived">Archived</option>
                  </NativeSelect>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {filteredProjects.length}{" "}
                    {filteredProjects.length === 1 ? "project" : "projects"}
                  </span>
                  {isAdmin ? (
                    <Button
                      size="sm"
                      className="h-[32px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                      onClick={() => {
                        setNewProjectName("");
                        setAddProjectError(null);
                        setAddProjectOpen(true);
                      }}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Add Project</span>
                    </Button>
                  ) : null}
                </div>
              </div>

              <div data-lenis-prevent-horizontal className="overflow-x-auto">
                <table className="w-full min-w-[36rem] border-collapse text-[13px]">
                  <thead>
                    <tr className="h-[34px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                      <th className="px-4 text-left font-medium">
                        Project Name
                      </th>
                      <th className="px-4 text-left font-medium">Aliases</th>
                      <th className="px-4 text-left font-medium">
                        Timeline Status
                      </th>
                      <th className="w-12 px-4 text-right font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {filteredProjects.length > 0 ? (
                      filteredProjects.map((project) => {
                        const archived = Boolean(project.isArchived);
                        const inTimeline =
                          !archived && project.inMasterTimeline !== false;
                        const aliasCount = project.aliases?.length ?? 0;

                        return (
                          <tr
                            key={project.id}
                            className={cn(
                              "h-[42px] transition-colors duration-150 hover:bg-muted/35",
                              archived && "opacity-65",
                            )}
                          >
                            <td className="px-4 py-2 font-medium text-foreground">
                              <span className={cn(archived && "line-through")}>
                                {project.name}
                              </span>
                            </td>
                            <td className="px-4 py-2 text-xs text-muted-foreground tabular-nums">
                              {aliasCount === 0
                                ? "None"
                                : `${aliasCount} ${aliasCount === 1 ? "alias" : "aliases"}`}
                            </td>
                            <td className="px-4 py-2">
                              {archived ? (
                                <span className="text-xs text-muted-foreground">
                                  Archived
                                </span>
                              ) : inTimeline ? (
                                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                                  <Check
                                    className="size-3.5 text-success"
                                    aria-hidden="true"
                                  />
                                  <span>In Timeline</span>
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground">
                                  Not in Timeline
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right">
                              {isAdmin ? (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon-sm"
                                      className="h-7 w-7"
                                      aria-label={`Actions for ${project.name}`}
                                    >
                                      <MoreHorizontal
                                        className="size-4 text-muted-foreground"
                                        aria-hidden="true"
                                      />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    align="end"
                                    className="w-48"
                                  >
                                    <DropdownMenuItem
                                      onSelect={() => {
                                        setRenameTarget(project);
                                        setRenameValue(project.name);
                                        setRenameError(null);
                                      }}
                                    >
                                      <Pencil
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Rename project</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onSelect={() => setAliasTarget(project)}
                                    >
                                      <Plus
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Manage aliases</span>
                                    </DropdownMenuItem>
                                    {!archived && !inTimeline ? (
                                      <DropdownMenuItem
                                        onSelect={() => {
                                          addProjectToTimeline(project.id);
                                          showToast(
                                            "success",
                                            `Added "${project.name}" to Master Timeline.`,
                                          );
                                        }}
                                      >
                                        <Check
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Add to timeline</span>
                                      </DropdownMenuItem>
                                    ) : null}
                                    {!archived && inTimeline ? (
                                      <DropdownMenuItem
                                        onSelect={() =>
                                          setRemoveTimelineTarget(project)
                                        }
                                      >
                                        <X
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Remove from timeline</span>
                                      </DropdownMenuItem>
                                    ) : null}
                                    <DropdownMenuSeparator />
                                    {archived ? (
                                      <DropdownMenuItem
                                        onSelect={() => {
                                          restoreProject(project.id);
                                          showToast(
                                            "success",
                                            `Restored "${project.name}".`,
                                          );
                                        }}
                                      >
                                        <ArchiveRestore
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Restore project</span>
                                      </DropdownMenuItem>
                                    ) : (
                                      <DropdownMenuItem
                                        className="text-error focus:text-error"
                                        onSelect={() =>
                                          setArchiveTarget(project)
                                        }
                                      >
                                        <Archive
                                          className="size-3.5"
                                          aria-hidden="true"
                                        />
                                        <span>Archive project</span>
                                      </DropdownMenuItem>
                                    )}
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-6 text-center text-xs text-muted-foreground"
                        >
                          No projects match the current filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 3: STATUSES */}
        {activeTab === "statuses" ? (
          <div className="space-y-4">
            {readOnlyNotice}
            <Card className="min-w-0 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div>
                  <span className="text-[13px] font-medium text-foreground">
                    Activity Statuses
                  </span>
                  <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                    {orderedStatuses.length} configured · Drag rows to reorder
                  </span>
                </div>
                {isAdmin ? (
                  <Button
                    size="sm"
                    className="h-[32px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                    onClick={openAddStatusDialog}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    <span>Add Status</span>
                  </Button>
                ) : null}
              </div>

              <div data-lenis-prevent-horizontal className="overflow-x-auto">
                <table className="w-full min-w-[34rem] border-collapse text-[13px]">
                  <thead>
                    <tr className="h-[34px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                      <th
                        className="w-10 px-3 text-center"
                        aria-label="Reorder"
                      />
                      <th className="px-3 text-left font-medium">
                        Status Name
                      </th>
                      <th className="px-3 text-left font-medium">
                        Color Preview
                      </th>
                      <th className="px-3 text-left font-medium">
                        Color Value
                      </th>
                      <th className="w-12 px-4 text-right font-medium">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {orderedStatuses.map((status) => {
                      const archived = Boolean(status.isArchived);
                      const palette = deriveStatusPalette(status.colorHex);
                      return (
                        <tr
                          key={status.id}
                          draggable={isAdmin}
                          onDragStart={() => isAdmin && setDraggedStatusId(status.id)}
                          onDragOver={(e) => isAdmin && e.preventDefault()}
                          onDrop={() => isAdmin && handleDropStatus(status.id)}
                          onDragEnd={() => setDraggedStatusId(null)}
                          className={cn(
                            "h-[40px] transition-colors duration-150 hover:bg-muted/35",
                            archived && "opacity-60",
                            draggedStatusId === status.id && "bg-muted/50",
                          )}
                        >
                          <td className="px-3 text-center">
                            <button
                              type="button"
                              disabled={!isAdmin}
                              aria-label={`Reorder ${status.name}`}
                              onKeyDown={(e) => {
                                if (!isAdmin) return;
                                if (e.key === "ArrowUp") {
                                  e.preventDefault();
                                  moveStatusByOffset(status.id, -1);
                                } else if (e.key === "ArrowDown") {
                                  e.preventDefault();
                                  moveStatusByOffset(status.id, 1);
                                }
                              }}
                              className="inline-flex h-6 w-6 cursor-grab items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
                            >
                              <GripVertical
                                className="size-3.5"
                                aria-hidden="true"
                              />
                            </button>
                          </td>
                          <td className="px-3 py-2 font-medium text-foreground">
                            <div className="flex items-center gap-2">
                              <span
                                className="size-2 shrink-0 rounded-full"
                                style={{ backgroundColor: palette.hex }}
                                aria-hidden="true"
                              />
                              <span className={cn(archived && "line-through")}>
                                {status.name}
                              </span>
                              {archived ? (
                                <span className="text-[11px] font-normal text-muted-foreground">
                                  Archived
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="px-3 py-2">
                            <span
                              className="inline-flex h-5 w-8 rounded-[4px] border"
                              style={{
                                backgroundColor: palette.lightBg,
                                borderColor: palette.lightBorder,
                              }}
                              aria-hidden="true"
                            />
                          </td>
                          <td className="px-3 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                            {palette.hex}
                          </td>
                          <td className="px-4 py-2 text-right">
                            {isAdmin ? (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon-sm"
                                    className="h-7 w-7"
                                    aria-label={`Actions for ${status.name}`}
                                  >
                                    <MoreHorizontal
                                      className="size-4 text-muted-foreground"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="w-40">
                                  <DropdownMenuItem
                                    onSelect={() => openEditStatusDialog(status)}
                                  >
                                    <Pencil
                                      className="size-3.5"
                                      aria-hidden="true"
                                    />
                                    <span>Edit status</span>
                                  </DropdownMenuItem>
                                  <DropdownMenuSeparator />
                                  {archived ? (
                                    <DropdownMenuItem
                                      onSelect={() => {
                                        restoreStatus(status.id);
                                        showToast(
                                          "success",
                                          `Restored "${status.name}".`,
                                        );
                                      }}
                                    >
                                      <ArchiveRestore
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Restore</span>
                                    </DropdownMenuItem>
                                  ) : (
                                    <DropdownMenuItem
                                      className="text-error focus:text-error"
                                      onSelect={() => {
                                        archiveStatus(status.id);
                                        showToast(
                                          "success",
                                          `Archived "${status.name}".`,
                                        );
                                      }}
                                    >
                                      <Archive
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>Archive</span>
                                    </DropdownMenuItem>
                                  )}
                                </DropdownMenuContent>
                              </DropdownMenu>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 4: CAPACITY */}
        {activeTab === "capacity" ? (
          <div className="space-y-6">
            {readOnlyNotice}

            {/* Section 1: Working Schedule */}
            <div className="space-y-3">
              <SettingsSectionHeader
                title="Working Schedule"
                description="Updates immediately recalculate available capacity on Team Workload and Dashboard."
              />
              <Card className="overflow-hidden">
                <div className="divide-y divide-border/70">
                  <SettingsRow
                    label="Default working hours per day"
                    description="Standard daily capacity per team member (1–16 hours)."
                    htmlFor="set-hours-day"
                    disabled={!isAdmin}
                  >
                    <div className="flex items-center gap-2">
                      <Input
                        id="set-hours-day"
                        type="number"
                        min={1}
                        max={16}
                        step={0.5}
                        disabled={!isAdmin}
                        className="h-[34px] w-24 rounded-[7px] text-right text-[13px] tabular-nums"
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
                      <span className="text-xs text-muted-foreground">
                        hrs / day
                      </span>
                    </div>
                  </SettingsRow>

                  <SettingsRow
                    label="Working days of the week"
                    description={`Non-working days: ${weekendLabels || "None"}`}
                    disabled={!isAdmin}
                  >
                    <div
                      role="group"
                      aria-label="Working days of the week"
                      className="inline-flex flex-wrap rounded-[7px] border border-border bg-muted/40 p-0.5"
                    >
                      {WEEKDAYS.map((wd) => {
                        const active =
                          settings.workingCapacity.workingDays.includes(wd.day);
                        return (
                          <button
                            key={wd.day}
                            type="button"
                            disabled={!isAdmin}
                            aria-pressed={active}
                            onClick={() => toggleWorkingDay(wd.day)}
                            className={cn(
                              "h-7 rounded-[5px] px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer disabled:cursor-not-allowed",
                              active
                                ? "bg-primary text-primary-foreground shadow-2xs"
                                : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {wd.label}
                          </button>
                        );
                      })}
                    </div>
                  </SettingsRow>
                </div>
              </Card>
            </div>

            {/* Section 2: Configured Holidays */}
            <div className="space-y-3">
              <SettingsSectionHeader
                title="Configured Holidays"
                description="Excluded from working days when calculating team workload capacity."
                action={
                  isAdmin ? (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-[32px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                      onClick={() => {
                        setNewHolidayDate("");
                        setNewHolidayName("");
                        setHolidayError(null);
                        setHolidayDialogOpen(true);
                      }}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                      <span>Add Holiday</span>
                    </Button>
                  ) : null
                }
              />

              <Card className="min-w-0 overflow-hidden">
                <div data-lenis-prevent-horizontal className="overflow-x-auto">
                  <table className="w-full min-w-[28rem] border-collapse text-[13px]">
                    <thead>
                      <tr className="h-[34px] border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground">
                        <th className="w-36 px-4 text-left font-medium">
                          Date
                        </th>
                        <th className="px-4 text-left font-medium">
                          Holiday Name
                        </th>
                        <th className="w-14 px-4 text-right font-medium">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {settings.workingCapacity.holidays.length > 0 ? (
                        settings.workingCapacity.holidays.map((h) => (
                          <tr
                            key={h.date}
                            className="h-[40px] transition-colors duration-150 hover:bg-muted/35"
                          >
                            <td className="px-4 py-2 font-mono text-xs text-muted-foreground tabular-nums">
                              {h.date}
                            </td>
                            <td className="px-4 py-2 font-medium text-foreground">
                              {h.name}
                            </td>
                            <td className="px-4 py-2 text-right">
                              {isAdmin ? (
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="h-7 w-7 text-muted-foreground hover:text-error"
                                  aria-label={`Remove holiday ${h.name}`}
                                  onClick={() => removeHoliday(h.date)}
                                >
                                  <Trash2
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                </Button>
                              ) : null}
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td
                            colSpan={3}
                            className="px-4 py-6 text-center text-xs text-muted-foreground"
                          >
                            No holidays configured yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </Card>
            </div>
          </div>
        ) : null}

        {/* TAB 5: TIMELINE */}
        {activeTab === "timeline" ? (
          <div className="space-y-5">
            {readOnlyNotice}

            <div className="space-y-2">
              <SettingsSectionHeader
                title="Weekly Reporting Buckets"
                description="Fixed monthly bucket boundaries in Asia/Jakarta (WIB)."
              />
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {settings.timeline.buckets.map((b) => (
                  <div
                    key={b.week}
                    className="rounded-[8px] border border-border bg-surface px-3.5 py-2.5 text-xs tabular-nums"
                  >
                    <span className="font-semibold text-foreground">
                      {b.label}:
                    </span>{" "}
                    <span className="text-muted-foreground">
                      Day {b.startDay}–{b.week === 4 ? "End" : b.endDay}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <Card className="overflow-hidden">
              <div className="divide-y divide-border/70">
                {[
                  {
                    label: "Show Activity Count",
                    description: "Display numeric counts inside weekly cells.",
                    checked: settings.timeline.showActivityCount,
                    key: "showActivityCount" as const,
                  },
                  {
                    label: "Show Comment Indicators",
                    description:
                      "Display a corner marker on cells containing task titles or notes.",
                    checked: settings.timeline.showCommentIndicators,
                    key: "showCommentIndicators" as const,
                  },
                  {
                    label: "Show Data Source Indicators",
                    description:
                      "Display accessible M / + / P / H source badges alongside cell counts.",
                    checked: settings.timeline.showDataSourceIndicators,
                    key: "showDataSourceIndicators" as const,
                  },
                  {
                    label: "Default Expanded Project Groups",
                    description:
                      "Automatically expand project and group rows when loading the timeline.",
                    checked: settings.timeline.defaultExpanded,
                    key: "defaultExpanded" as const,
                  },
                ].map((item) => (
                  <SettingsRow
                    key={item.key}
                    label={item.label}
                    description={item.description}
                    disabled={!isAdmin}
                  >
                    <Switch
                      checked={item.checked}
                      disabled={!isAdmin}
                      aria-label={item.label}
                      onCheckedChange={(checked) => {
                        updateSettings((prev) => ({
                          ...prev,
                          timeline: { ...prev.timeline, [item.key]: checked },
                        }));
                        showToast("success", "Updated timeline preference.");
                      }}
                    />
                  </SettingsRow>
                ))}

                <SettingsRow
                  label="Cell Color Contrast"
                  description="Choose cell tint intensity across populated weekly buckets."
                  htmlFor="set-color-scheme"
                  disabled={!isAdmin}
                  controlClassName="w-full sm:w-[240px]"
                >
                  <NativeSelect
                    id="set-color-scheme"
                    disabled={!isAdmin}
                    className="h-[34px] w-full rounded-[7px] text-[13px]"
                    value={settings.timeline.colorScheme}
                    onChange={(e) => {
                      updateSettings((prev) => ({
                        ...prev,
                        timeline: {
                          ...prev.timeline,
                          colorScheme: e.target.value as
                            | "default"
                            | "high_contrast",
                        },
                      }));
                      showToast("success", "Updated cell contrast.");
                    }}
                  >
                    <option value="default">Standard Subtle Palette</option>
                    <option value="high_contrast">Higher Contrast Tints</option>
                  </NativeSelect>
                </SettingsRow>
              </div>
            </Card>
          </div>
        ) : null}

        {/* TAB 6: APPEARANCE */}
        {activeTab === "appearance" ? (
          <div className="space-y-5">
            <div className="space-y-3">
              <SettingsSectionHeader
                title="Theme"
                description="Choose how FynFlow looks across this browser."
              />
              <ThemePreviewSelector
                value={settings.appearance.theme}
                onChange={(nextTheme) => {
                  updateSettings((prev) => ({
                    ...prev,
                    appearance: {
                      ...prev.appearance,
                      theme: nextTheme,
                    },
                  }));
                  showToast("success", `Theme set to ${nextTheme}.`);
                }}
              />
            </div>

            <div className="space-y-3">
              <SettingsSectionHeader
                title="Interface Density"
                description="Adjust navigation spacing and spreadsheet row compactness."
              />
              <Card className="overflow-hidden">
                <div className="divide-y divide-border/70">
                  <SettingsRow
                    label="Sidebar Density"
                    description="Controls vertical spacing between navigation items."
                    htmlFor="set-sidebar-density"
                    controlClassName="w-full sm:w-[240px]"
                  >
                    <NativeSelect
                      id="set-sidebar-density"
                      className="h-[34px] w-full rounded-[7px] text-[13px]"
                      value={settings.appearance.sidebarDensity}
                      onChange={(e) => {
                        updateSettings((prev) => ({
                          ...prev,
                          appearance: {
                            ...prev.appearance,
                            sidebarDensity: e.target.value as
                              | "compact"
                              | "comfortable",
                          },
                        }));
                        showToast("success", "Updated sidebar density.");
                      }}
                    >
                      <option value="comfortable">Comfortable</option>
                      <option value="compact">Compact</option>
                    </NativeSelect>
                  </SettingsRow>

                  <SettingsRow
                    label="Table Density"
                    description="Adjust cell spacing in timeline and reporting grids."
                    htmlFor="set-table-density"
                    controlClassName="w-full sm:w-[240px]"
                  >
                    <NativeSelect
                      id="set-table-density"
                      className="h-[34px] w-full rounded-[7px] text-[13px]"
                      value={settings.appearance.tableDensity}
                      onChange={(e) => {
                        updateSettings((prev) => ({
                          ...prev,
                          appearance: {
                            ...prev.appearance,
                            tableDensity: e.target.value as
                              | "compact"
                              | "comfortable",
                          },
                        }));
                        showToast("success", "Updated table density.");
                      }}
                    >
                      <option value="compact">Compact (Spreadsheet)</option>
                      <option value="comfortable">Comfortable</option>
                    </NativeSelect>
                  </SettingsRow>
                </div>
              </Card>
            </div>
          </div>
        ) : null}

        {/* TAB 7: DATA & BACKUP */}
        {activeTab === "data" ? (
          <div className="space-y-5">
            {readOnlyNotice}

            {/* Storage */}
            <div className="space-y-3">
              <SettingsSectionHeader title="Storage" />
              <Card className="overflow-hidden">
                <SettingsRow
                  label="Workspace Connection State"
                  description={
                    supabaseStatus.configured
                      ? "Connected to Supabase PostgreSQL with Row Level Security."
                      : "Running in local browser storage mode without a connected Supabase project."
                  }
                >
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground">
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        supabaseStatus.configured
                          ? "bg-success"
                          : "bg-muted-foreground/70",
                      )}
                      aria-hidden="true"
                    />
                    {persistenceLabel}
                  </span>
                </SettingsRow>
              </Card>
            </div>

            {/* Backup & Migration */}
            <div className="space-y-3">
              <SettingsSectionHeader title="Backup & Migration" />
              <Card className="overflow-hidden">
                <div className="divide-y divide-border/70">
                  <SettingsRow
                    label="Export Local Backup (JSON)"
                    description="Download an offline snapshot of your local projects, timeline records, overrides, and settings."
                    disabled={!isAdmin}
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!isAdmin}
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                      onClick={handleExportJsonBackup}
                    >
                      <Download className="size-3.5" aria-hidden="true" />
                      <span>Export Local Backup (.json)</span>
                    </Button>
                  </SettingsRow>

                  <SettingsRow
                    label="Migrate Local Data to Supabase"
                    description="Run a duplicate-safe upload of local records into your shared Supabase workspace without overwriting existing database rows."
                    supporting={
                      !supabaseStatus.configured
                        ? "Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to enable migration."
                        : undefined
                    }
                    disabled={!isAdmin}
                  >
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!isAdmin || !supabaseStatus.configured || migrating}
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                      onClick={() => void handleMigrateLocalToSupabase()}
                    >
                      <Upload className="size-3.5" aria-hidden="true" />
                      <span>
                        {migrating
                          ? "Migrating…"
                          : "Migrate Local Data to Supabase"}
                      </span>
                    </Button>
                  </SettingsRow>
                </div>
              </Card>
            </div>

            {/* Danger Zone (Local demo mode only) */}
            {isAdmin && !supabaseStatus.configured ? (
              <div className="space-y-3">
                <SettingsSectionHeader title="Danger Zone" />
                <Card className="overflow-hidden border-error/30">
                  <SettingsRow
                    label="Reset Demo Data"
                    description="Restore local projects, timeline entries, overrides, and settings back to the initial FynFlow demonstration dataset."
                  >
                    <Button
                      variant="destructive"
                      size="sm"
                      className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[13px] font-medium"
                      onClick={() => setResetOpen(true)}
                    >
                      <RotateCcw className="size-3.5" aria-hidden="true" />
                      <span>Reset Demo Data</span>
                    </Button>
                  </SettingsRow>
                </Card>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Add Project Dialog */}
      <Dialog open={addProjectOpen} onOpenChange={setAddProjectOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Project</DialogTitle>
            <DialogDescription>
              Create a new project in your FynFlow workspace.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateProject} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-new-project-name"
                className="block text-xs font-medium text-foreground"
              >
                Project Name
              </label>
              <Input
                id="settings-new-project-name"
                placeholder="Enter project name…"
                className="h-[34px] rounded-[7px]"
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
                size="sm"
                className="h-[34px] rounded-[7px]"
                onClick={() => setAddProjectOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-[34px] rounded-[7px]"
              >
                Add Project
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Rename Project Dialog */}
      <Dialog
        open={renameTarget !== null}
        onOpenChange={(open) => !open && setRenameTarget(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleRenameProject} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-rename-project-name"
                className="block text-xs font-medium text-foreground"
              >
                Project Name
              </label>
              <Input
                id="settings-rename-project-name"
                className="h-[34px] rounded-[7px]"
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
                size="sm"
                className="h-[34px] rounded-[7px]"
                onClick={() => setRenameTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-[34px] rounded-[7px]"
              >
                Save Name
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Manage Aliases Dialog */}
      {aliasTarget ? (
        <ProjectAliasesDialog
          key={`${aliasTarget.id}:${(aliasTarget.aliases ?? []).join("|")}`}
          project={aliasTarget}
          open
          onOpenChange={(open) => {
            if (!open) setAliasTarget(null);
          }}
          onSaved={(msg) => showToast("success", msg)}
        />
      ) : null}

      {/* Remove Project from Master Timeline Confirmation */}
      <Dialog
        open={removeTimelineTarget !== null}
        onOpenChange={(open) => !open && setRemoveTimelineTarget(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Remove from Master Timeline?</DialogTitle>
            <DialogDescription>
              Remove “{removeTimelineTarget?.name}” from the Master Timeline? The
              project, historical records, comments, and overrides remain
              preserved, and you can add it back anytime.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-[34px] rounded-[7px]"
              onClick={() => setRemoveTimelineTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-[34px] rounded-[7px]"
              onClick={() => {
                if (removeTimelineTarget) {
                  removeProjectFromTimeline(removeTimelineTarget.id);
                  showToast(
                    "success",
                    `Removed "${removeTimelineTarget.name}" from timeline.`,
                  );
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
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Archive Project?</DialogTitle>
            <DialogDescription>
              Archive “{archiveTarget?.name}”? Historical records, comments, and
              overrides remain preserved, and automatic synchronization will be
              paused until restored.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-[34px] rounded-[7px]"
              onClick={() => setArchiveTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-[34px] rounded-[7px]"
              onClick={() => {
                if (archiveTarget) {
                  archiveProject(archiveTarget.id);
                  showToast("success", `Archived "${archiveTarget.name}".`);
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
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {editingStatus ? "Edit Status" : "Add Status"}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveStatus} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="settings-status-name"
                className="block text-xs font-medium text-foreground"
              >
                Status Name
              </label>
              <Input
                id="settings-status-name"
                placeholder="Enter status name…"
                className="h-[34px] rounded-[7px]"
                value={statusNameInput}
                onChange={(e) => {
                  setStatusNameInput(e.target.value);
                  setStatusFormError(null);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-foreground">Color</div>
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
                          : "border-border hover:scale-105",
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
                  className="h-7 w-24 font-mono text-[11px] tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-foreground">
                Live Preview
              </div>
              <div className="rounded-[8px] border border-border bg-muted/30 px-3 py-2">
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
                size="sm"
                className="h-[34px] rounded-[7px]"
                onClick={() => setStatusDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-[34px] rounded-[7px]"
              >
                {editingStatus ? "Save Changes" : "Add Status"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Add Holiday Dialog */}
      <Dialog open={holidayDialogOpen} onOpenChange={setHolidayDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Add Holiday</DialogTitle>
            <DialogDescription>
              Configured holidays are excluded from working capacity on Team
              Workload.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddHoliday} className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="holiday-date-input"
                className="block text-xs font-medium text-foreground"
              >
                Date
              </label>
              <Input
                id="holiday-date-input"
                type="date"
                className="h-[34px] rounded-[7px] dark:scheme-dark"
                value={newHolidayDate}
                onChange={(e) => {
                  setNewHolidayDate(e.target.value);
                  setHolidayError(null);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="holiday-name-input"
                className="block text-xs font-medium text-foreground"
              >
                Holiday Name
              </label>
              <Input
                id="holiday-name-input"
                placeholder="e.g., National Holiday"
                className="h-[34px] rounded-[7px]"
                value={newHolidayName}
                onChange={(e) => {
                  setNewHolidayName(e.target.value);
                  setHolidayError(null);
                }}
              />
            </div>
            {holidayError ? (
              <p role="alert" className="text-xs text-error">
                {holidayError}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-[34px] rounded-[7px]"
                onClick={() => setHolidayDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="h-[34px] rounded-[7px]"
              >
                Add Holiday
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Demo Data Confirmation */}
      <Dialog open={resetOpen} onOpenChange={setResetOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Reset Demonstration Data</DialogTitle>
            <DialogDescription>
              Restore all projects, timeline cells, manual overrides,
              integrations, and settings to the initial FynFlow demo state?
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              className="h-[34px] rounded-[7px]"
              onClick={() => setResetOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-[34px] rounded-[7px]"
              onClick={() => {
                resetDemoData();
                setResetOpen(false);
                showToast("success", "Restored demonstration data.");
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
