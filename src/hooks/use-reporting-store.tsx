"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  activityDeletionImpact,
  hierarchicalDeletionImpact,
  type TimelineDeletionSelection,
  withoutActivities,
  withoutTimelineHierarchy,
} from "@/features/timeline/activity-deletion";
import { createInitialMockDataset } from "@/data/mock-dataset";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { mockReportingRepository } from "@/services/mock/mock-reporting-repository";
import type {
  CreateManualEntryInput,
  CreateProjectInput,
  MockConnectionTestResult,
  SaveCommentOverrideInput,
  SaveTimelineCellEditInput,
  SaveTimelineRowNotesInput,
  UpdateIntegrationInput,
  UpsertCellOverrideInput,
} from "@/services/repositories/reporting-repository";
import type {
  AppSettings,
  ReportingDataset,
  SyncLog,
  TaskMapping,
} from "@/types/domain";

const SERVER_SNAPSHOT: ReportingDataset = createInitialMockDataset();
let clientSnapshot: ReportingDataset | null = null;
const storeListeners = new Set<() => void>();

function subscribeDataset(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => {
    storeListeners.delete(listener);
  };
}

const UI_PREFS_STORAGE_KEY = "pm-cortex-ui-prefs-v1";

function loadPersonalUiPrefs(): Partial<AppSettings["appearance"]> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Partial<AppSettings["appearance"]>;
  } catch {
    return null;
  }
}

function savePersonalUiPrefs(appearance: AppSettings["appearance"]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      UI_PREFS_STORAGE_KEY,
      JSON.stringify(appearance)
    );
  } catch {
    // Ignore storage quota errors
  }
}

function getClientDatasetSnapshot(): ReportingDataset {
  if (clientSnapshot === null) {
    const base = mockReportingRepository.loadDataset();
    const prefs = loadPersonalUiPrefs();
    clientSnapshot = prefs
      ? {
          ...base,
          settings: {
            ...base.settings,
            appearance: { ...base.settings.appearance, ...prefs },
          },
        }
      : base;
  }
  return clientSnapshot;
}

function getServerDatasetSnapshot(): ReportingDataset {
  return SERVER_SNAPSHOT;
}

function setClientDataset(next: ReportingDataset): void {
  clientSnapshot = next;
  for (const listener of storeListeners) {
    listener();
  }
}

export function reviewLocalWorkspace() {
  if (getSupabaseBoundaryStatus().configured) throw Error("Shared workspace requires server review.");
  const revision = mockReportingRepository.getStorageRevision();
  if (revision === null) return {base:getClientDatasetSnapshot(),revision};
  const latest = mockReportingRepository.loadDataset(true);
  const prefs=loadPersonalUiPrefs();
  const base=prefs ? {...latest,settings:{...latest.settings,appearance:{...latest.settings.appearance,...prefs}}} : latest;
  setClientDataset(base);
  return {base,revision};
}

const LOCAL_BACKUP_KEY = "pm-cortex:dataset:v2:backup-pre-restore";

function backupBrowserDatasetOnce(): void {
  if (typeof window === "undefined") return;
  try {
    if (window.localStorage.getItem(LOCAL_BACKUP_KEY)) return;
    const existing = mockReportingRepository.getStorageRevision();
    if (existing) {
      window.localStorage.setItem(LOCAL_BACKUP_KEY, existing);
    }
  } catch {
    // Ignore storage quota errors
  }
}

async function persistLocalWorkspaceFile(dataset: ReportingDataset): Promise<void> {
  if (getSupabaseBoundaryStatus().configured) return;
  try {
    await fetch("/api/workspace/dataset", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dataset }),
    });
  } catch {
    // Keep browser localStorage authoritative if local server sync is unavailable
  }
}

export async function commitLocalImport(base: ReportingDataset, next: ReportingDataset, expected: string | null) {
  if (getSupabaseBoundaryStatus().configured) throw Error("Shared workspace requires server confirmation.");
  await navigator.locks.request("pm-cortex-workspace-import", async () => {
    if (getClientDatasetSnapshot() !== base) throw Error("Local workspace changed. Review again.");
    mockReportingRepository.saveReviewedDataset(next, expected);
    setClientDataset(next);
    await persistLocalWorkspaceFile(next);
  });
}

const subscribeNoop = () => () => {};
const getHydratedClient = () => true;
const getHydratedServer = () => false;

interface ReportingStoreValue {
  dataset: ReportingDataset;
  isHydrated: boolean;
  isSyncing: boolean;
  isGlobalSyncing: boolean;
  syncingProjectIds: string[];
  lastSyncBanner: string | null;
  dismissSyncBanner: () => void;
  createProject: (input: CreateProjectInput) => void;
  renameProject: (projectId: string, newName: string) => void;
  archiveProject: (projectId: string) => void;
  restoreProject: (projectId: string) => void;
  deleteProject: (projectId: string) => void;
  addProjectToTimeline: (projectId: string) => void;
  removeProjectFromTimeline: (projectId: string) => void;
  addTimelineRow: (input: {
    projectId: string;
    name: string;
    isAdditionalRequest: boolean;
  }) => void;
  renameTimelineRow: (rowId: string, newName: string) => void;
  updateTimelineRowStatus: (rowId: string, statusId: string | null) => void;
  saveTimelineRowNotes: (input: SaveTimelineRowNotesInput) => void;
  reorderTimelineRows: (projectRowOrders: Record<string, string[]>) => void;
  createStatus: (input: { name: string; colorHex: string }) => void;
  updateStatus: (
    statusId: string,
    input: { name: string; colorHex: string }
  ) => void;
  reorderStatuses: (orderedIds: string[]) => void;
  archiveStatus: (statusId: string) => void;
  restoreStatus: (statusId: string) => void;
  deleteActivities: (ids: string[], reviewedImpact: string) => Promise<void>;
  deleteTimelineHierarchy: (
    selection: TimelineDeletionSelection,
    reviewedImpact: string
  ) => Promise<void>;
  upsertManualOverride: (input: UpsertCellOverrideInput) => void;
  saveCommentOverride: (input: SaveCommentOverrideInput) => void;
  saveTimelineCellEdit: (input: SaveTimelineCellEditInput) => void;
  restoreCountOverride: (cellKey: string) => void;
  restoreOriginalComment: (cellKey: string) => void;
  resetManualOverride: (cellKey: string) => void;
  addManualEntry: (input: CreateManualEntryInput) => void;
  linkEntryToTask: (entryId: string, klaarinTaskId: string | null) => void;
  updateIntegration: (input: UpdateIntegrationInput) => void;
  disconnectIntegration: (projectId: string) => void;
  mapTaskToRow: (taskId: string, rowId: string) => void;
  addTaskMapping: (input: Omit<TaskMapping, "id">) => void;
  toggleTaskMapping: (mappingId: string) => void;
  simulateSync: (projectId?: string) => Promise<SyncLog>;
  updateSettings: (updater: (prev: AppSettings) => AppSettings) => void;
  resetDemoData: () => void;
  testMockConnection: (klaarinProjectId: number) => MockConnectionTestResult;
  reloadWorkspace: (strict?: boolean) => Promise<void>;
  getLocalBackupDataset: () => ReportingDataset;
}

const ReportingStoreContext = createContext<ReportingStoreValue | null>(null);

export function ReportingStoreProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 60_000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  // Hydration-safe external store: SSR gets SERVER_SNAPSHOT, client hydrates localStorage cleanly
  const dataset = useSyncExternalStore(
    subscribeDataset,
    getClientDatasetSnapshot,
    getServerDatasetSnapshot
  );
  const isHydrated = useSyncExternalStore(
    subscribeNoop,
    getHydratedClient,
    getHydratedServer
  );
  const [isGlobalSyncing, setIsGlobalSyncing] = useState(false);
  const [syncingProjectIds, setSyncingProjectIds] = useState<string[]>([]);
  const isSyncing = isGlobalSyncing || syncingProjectIds.length > 0;
  const [lastSyncBanner, setLastSyncBanner] = useState<string | null>(null);
  const remoteActiveRef = useRef(false);

  const reloadWorkspace = useCallback(async (strict = false) => {
    const supabaseConfigured = getSupabaseBoundaryStatus().configured;
    try {
      const res = await fetch("/api/workspace/dataset", { cache: "no-store" });
      if (!res.ok) {
        if (supabaseConfigured) throw Error("Workspace reload failed.");
        return;
      }
      const payload = (await res.json()) as {
        dataset?: ReportingDataset | null;
      };
      if (!payload.dataset) {
        if (supabaseConfigured) throw Error("Workspace data missing.");
        return;
      }
      const prefs = loadPersonalUiPrefs();
      const merged: ReportingDataset = prefs
        ? {
            ...payload.dataset,
            settings: {
              ...payload.dataset.settings,
              appearance: { ...payload.dataset.settings.appearance, ...prefs },
            },
          }
        : payload.dataset;
      if (supabaseConfigured) {
        remoteActiveRef.current = true;
      } else {
        backupBrowserDatasetOnce();
        mockReportingRepository.saveDataset(merged);
      }
      setClientDataset(merged);
    } catch (error) {
      if (strict) throw error;
      // Preserve existing state on transient network failure
    }
  }, []);

  useEffect(() => {
    void reloadWorkspace();
  }, [reloadWorkspace]);

  // Sync theme class on <html>
  const theme = dataset.settings.appearance.theme;
  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = (mode: "light" | "dark") => {
      root.classList.toggle("dark", mode === "dark");
      root.style.colorScheme = mode;
    };

    if (theme === "system") {
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      applyTheme(media.matches ? "dark" : "light");
      const onChange = (e: MediaQueryListEvent) =>
        applyTheme(e.matches ? "dark" : "light");
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }

    applyTheme(theme);
    return undefined;
  }, [theme]);

  const mutate = useCallback(
    (updater: (current: ReportingDataset) => ReportingDataset) => {
      const current = getClientDatasetSnapshot();
      const next = updater(current);
      savePersonalUiPrefs(next.settings.appearance);

      if (remoteActiveRef.current && getSupabaseBoundaryStatus().configured) {
        setClientDataset(next);
        void (async () => {
          try {
            const res = await fetch("/api/workspace/dataset", {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                dataset: next,
                expectedWorkspaceUpdatedAt: current.workspaceUpdatedAt,
              }),
            });
            if (res.status === 409) {
              setLastSyncBanner(
                "Another user modified shared workspace data. Reloading latest data."
              );
              await reloadWorkspace();
              return;
            }
            if (!res.ok) {
              const errData = (await res.json().catch(() => ({}))) as {
                error?: string;
              };
              setLastSyncBanner(
                errData.error ?? "Unable to save shared workspace changes."
              );
              await reloadWorkspace();
              return;
            }
            const okData = (await res.json()) as {
              workspaceUpdatedAt?: string;
            };
            if (okData.workspaceUpdatedAt) {
              setClientDataset({
                ...getClientDatasetSnapshot(),
                workspaceUpdatedAt: okData.workspaceUpdatedAt,
              });
            }
          } catch {
            setLastSyncBanner(
              "Network error while saving workspace changes. Please retry."
            );
          }
        })();
        return;
      }

      mockReportingRepository.saveDataset(next);
      setClientDataset(next);
      void persistLocalWorkspaceFile(next);
    },
    [reloadWorkspace]
  );

  const createProject = useCallback(
    (input: CreateProjectInput) =>
      mutate((curr) => mockReportingRepository.createProject(curr, input)),
    [mutate]
  );

  const renameProject = useCallback(
    (projectId: string, newName: string) =>
      mutate((curr) =>
        mockReportingRepository.renameProject(curr, projectId, newName)
      ),
    [mutate]
  );

  const archiveProject = useCallback(
    (projectId: string) =>
      mutate((curr) => mockReportingRepository.archiveProject(curr, projectId)),
    [mutate]
  );

  const restoreProject = useCallback(
    (projectId: string) =>
      mutate((curr) => mockReportingRepository.restoreProject(curr, projectId)),
    [mutate]
  );

  const deleteProject = useCallback(
    (projectId: string) =>
      mutate((curr) => mockReportingRepository.deleteProject(curr, projectId)),
    [mutate]
  );

  const addProjectToTimeline = useCallback(
    (projectId: string) =>
      mutate((curr) =>
        mockReportingRepository.addProjectToTimeline(curr, projectId)
      ),
    [mutate]
  );

  const removeProjectFromTimeline = useCallback(
    (projectId: string) =>
      mutate((curr) =>
        mockReportingRepository.removeProjectFromTimeline(curr, projectId)
      ),
    [mutate]
  );

  const addTimelineRow = useCallback(
    (input: { projectId: string; name: string; isAdditionalRequest: boolean }) =>
      mutate((curr) => mockReportingRepository.addTimelineRow(curr, input)),
    [mutate]
  );

  const renameTimelineRow = useCallback(
    (rowId: string, newName: string) =>
      mutate((curr) =>
        mockReportingRepository.renameTimelineRow(curr, rowId, newName)
      ),
    [mutate]
  );

  const updateTimelineRowStatus = useCallback(
    (rowId: string, statusId: string | null) =>
      mutate((curr) =>
        mockReportingRepository.updateTimelineRowStatus(curr, rowId, statusId)
      ),
    [mutate]
  );

  const saveTimelineRowNotes = useCallback(
    (input: SaveTimelineRowNotesInput) =>
      mutate((curr) => mockReportingRepository.saveTimelineRowNotes(curr, input)),
    [mutate]
  );

  const reorderTimelineRows = useCallback(
    (projectRowOrders: Record<string, string[]>) =>
      mutate((curr) =>
        mockReportingRepository.reorderTimelineRows(curr, projectRowOrders)
      ),
    [mutate]
  );

  const createStatus = useCallback(
    (input: { name: string; colorHex: string }) =>
      mutate((curr) => mockReportingRepository.createStatus(curr, input)),
    [mutate]
  );

  const updateStatus = useCallback(
    (statusId: string, input: { name: string; colorHex: string }) =>
      mutate((curr) =>
        mockReportingRepository.updateStatus(curr, statusId, input)
      ),
    [mutate]
  );

  const reorderStatuses = useCallback(
    (orderedIds: string[]) =>
      mutate((curr) =>
        mockReportingRepository.reorderStatuses(curr, orderedIds)
      ),
    [mutate]
  );

  const archiveStatus = useCallback(
    (statusId: string) =>
      mutate((curr) => mockReportingRepository.archiveStatus(curr, statusId)),
    [mutate]
  );

  const restoreStatus = useCallback(
    (statusId: string) =>
      mutate((curr) => mockReportingRepository.restoreStatus(curr, statusId)),
    [mutate]
  );

  const deleteTimelineHierarchy = useCallback(
    async (selection: TimelineDeletionSelection, reviewedImpact: string) => {
      if (getSupabaseBoundaryStatus().configured) {
        const response = await fetch("/api/workspace/activities", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...selection, reviewedImpact }),
        });
        const result = await response.json();
        if (!response.ok) {
          if (response.status === 409) await reloadWorkspace();
          throw Error(result.error ?? "Could not complete deletion.");
        }
        const latest = getClientDatasetSnapshot();
        setClientDataset({
          ...withoutTimelineHierarchy(latest, selection),
          workspaceUpdatedAt:
            result.workspaceUpdatedAt ?? latest.workspaceUpdatedAt,
        });
        await reloadWorkspace();
        return;
      }
      const { base, revision } = reviewLocalWorkspace();
      const impact = hierarchicalDeletionImpact(base, selection);
      if (impact.hasBlockers) {
        const blocked =
          impact.projects.find((p) => p.blockers.length)?.blockers[0] ??
          impact.groups.find((g) => g.blockers.length)?.blockers[0] ??
          impact.activities.find((a) => a.blockers.length)?.blockers[0] ??
          "Selection contains protected records.";
        throw Error(blocked);
      }
      if (impact.isEmpty || JSON.stringify(impact) !== reviewedImpact)
        throw Error("The deletion impact changed. Review the updated selection.");
      await commitLocalImport(
        base,
        withoutTimelineHierarchy(base, selection),
        revision
      );
    },
    [reloadWorkspace]
  );

  const deleteActivities = useCallback(async (ids: string[], reviewedImpact: string) => {
    if (getSupabaseBoundaryStatus().configured) {
      const response = await fetch("/api/workspace/activities", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, reviewedImpact }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) await reloadWorkspace();
        throw Error(result.error ?? "Could not delete activities.");
      }
      const latest = getClientDatasetSnapshot();
      setClientDataset({
        ...withoutActivities(latest, ids),
        workspaceUpdatedAt: result.workspaceUpdatedAt ?? latest.workspaceUpdatedAt,
      });
      await reloadWorkspace();
      return;
    }
    const { base, revision } = reviewLocalWorkspace();
    const impact = activityDeletionImpact(base, ids);
    const blocked = impact.find(activity => activity.blockers.length);
    if (blocked) throw Error(blocked.blockers.join(" "));
    if (!impact.length || JSON.stringify(impact) !== reviewedImpact)
      throw Error("The deletion impact changed. Review the updated selection.");
    await commitLocalImport(base, withoutActivities(base, ids), revision);
  }, [reloadWorkspace]);

  const upsertManualOverride = useCallback(
    (input: UpsertCellOverrideInput) =>
      mutate((curr) =>
        mockReportingRepository.upsertManualOverride(curr, input)
      ),
    [mutate]
  );

  const saveCommentOverride = useCallback(
    (input: SaveCommentOverrideInput) =>
      mutate((curr) =>
        mockReportingRepository.saveCommentOverride(curr, input)
      ),
    [mutate]
  );

  const saveTimelineCellEdit = useCallback(
    (input: SaveTimelineCellEditInput) =>
      mutate((curr) =>
        mockReportingRepository.saveTimelineCellEdit(curr, input)
      ),
    [mutate]
  );

  const restoreCountOverride = useCallback(
    (cellKey: string) =>
      mutate((curr) =>
        mockReportingRepository.restoreCountOverride(curr, cellKey)
      ),
    [mutate]
  );

  const restoreOriginalComment = useCallback(
    (cellKey: string) =>
      mutate((curr) =>
        mockReportingRepository.restoreOriginalComment(curr, cellKey)
      ),
    [mutate]
  );

  const resetManualOverride = useCallback(
    (cellKey: string) =>
      mutate((curr) =>
        mockReportingRepository.resetManualOverride(curr, cellKey)
      ),
    [mutate]
  );

  const addManualEntry = useCallback(
    (input: CreateManualEntryInput) =>
      mutate((curr) => mockReportingRepository.addManualEntry(curr, input)),
    [mutate]
  );

  const linkEntryToTask = useCallback(
    (entryId: string, klaarinTaskId: string | null) =>
      mutate((curr) =>
        mockReportingRepository.linkEntryToTask(curr, entryId, klaarinTaskId)
      ),
    [mutate]
  );

  const updateIntegration = useCallback(
    (input: UpdateIntegrationInput) =>
      mutate((curr) => mockReportingRepository.updateIntegration(curr, input)),
    [mutate]
  );

  const disconnectIntegration = useCallback(
    (projectId: string) =>
      mutate((curr) =>
        mockReportingRepository.disconnectIntegration(curr, projectId)
      ),
    [mutate]
  );

  const mapTaskToRow = useCallback(
    (taskId: string, rowId: string) =>
      mutate((curr) =>
        mockReportingRepository.mapTaskToRow(curr, taskId, rowId)
      ),
    [mutate]
  );

  const addTaskMapping = useCallback(
    (input: Omit<TaskMapping, "id">) =>
      mutate((curr) => mockReportingRepository.addTaskMapping(curr, input)),
    [mutate]
  );

  const toggleTaskMapping = useCallback(
    (mappingId: string) =>
      mutate((curr) =>
        mockReportingRepository.toggleTaskMapping(curr, mappingId)
      ),
    [mutate]
  );

  const simulateSync = useCallback(
    async (projectId?: string) => {
      // Prevent concurrent global sync or concurrent sync for the same project
      if (!projectId && (isGlobalSyncing || syncingProjectIds.length > 0)) {
        return getClientDatasetSnapshot().syncLogs[0]!;
      }
      if (projectId && (isGlobalSyncing || syncingProjectIds.includes(projectId))) {
        return getClientDatasetSnapshot().syncLogs[0]!;
      }

      if (projectId) {
        setSyncingProjectIds((prev) => [...prev, projectId]);
      } else {
        setIsGlobalSyncing(true);
      }

      try {
        await new Promise((resolve) => setTimeout(resolve, 420));
        const current = getClientDatasetSnapshot();
        const result = mockReportingRepository.simulateSync(current, projectId);
        mockReportingRepository.saveDataset(result.dataset);
        setClientDataset(result.dataset);
        setLastSyncBanner(result.log.message);
        return result.log;
      } finally {
        if (projectId) {
          setSyncingProjectIds((prev) => prev.filter((id) => id !== projectId));
        } else {
          setIsGlobalSyncing(false);
        }
      }
    },
    [isGlobalSyncing, syncingProjectIds]
  );

  const updateSettings = useCallback(
    (updater: (prev: AppSettings) => AppSettings) => {
      const current = getClientDatasetSnapshot();
      const nextSettings = updater(current.settings);
      savePersonalUiPrefs(nextSettings.appearance);

      // Personal appearance preferences remain local per user/device without requiring Admin DB write
      const appearanceOnlyChanged =
        nextSettings.general === current.settings.general &&
        nextSettings.workingCapacity === current.settings.workingCapacity &&
        nextSettings.timeline === current.settings.timeline &&
        nextSettings.sync === current.settings.sync &&
        nextSettings.appearance !== current.settings.appearance;

      if (appearanceOnlyChanged && remoteActiveRef.current) {
        setClientDataset({ ...current, settings: nextSettings });
        return;
      }

      mutate((curr) => mockReportingRepository.updateSettings(curr, updater));
    },
    [mutate]
  );

  const getLocalBackupDataset = useCallback(
    () => mockReportingRepository.loadDataset(),
    []
  );

  const resetDemoData = useCallback(() => {
    const fresh = mockReportingRepository.resetDataset();
    setClientDataset(fresh);
    setLastSyncBanner("Demo data restored to initial baseline.");
  }, []);

  const testMockConnection = useCallback(
    (klaarinProjectId: number) =>
      mockReportingRepository.testMockConnection(klaarinProjectId),
    []
  );

  const dismissSyncBanner = useCallback(() => setLastSyncBanner(null), []);

  const value = useMemo<ReportingStoreValue>(
    () => ({
      dataset,
      isHydrated,
      isSyncing,
      isGlobalSyncing,
      syncingProjectIds,
      lastSyncBanner,
      dismissSyncBanner,
      createProject,
      renameProject,
      archiveProject,
      restoreProject,
      deleteProject,
      addProjectToTimeline,
      removeProjectFromTimeline,
      addTimelineRow,
      renameTimelineRow,
      updateTimelineRowStatus,
      saveTimelineRowNotes,
      reorderTimelineRows,
      createStatus,
      updateStatus,
      reorderStatuses,
      archiveStatus,
      restoreStatus,
      deleteActivities,
      deleteTimelineHierarchy,
      upsertManualOverride,
      saveCommentOverride,
      saveTimelineCellEdit,
      restoreCountOverride,
      restoreOriginalComment,
      resetManualOverride,
      addManualEntry,
      linkEntryToTask,
      updateIntegration,
      disconnectIntegration,
      mapTaskToRow,
      addTaskMapping,
      toggleTaskMapping,
      simulateSync,
      updateSettings,
      resetDemoData,
      testMockConnection,
      reloadWorkspace,
      getLocalBackupDataset,
    }),
    [
      dataset,
      isHydrated,
      isSyncing,
      isGlobalSyncing,
      syncingProjectIds,
      lastSyncBanner,
      dismissSyncBanner,
      createProject,
      renameProject,
      archiveProject,
      restoreProject,
      deleteProject,
      addProjectToTimeline,
      removeProjectFromTimeline,
      addTimelineRow,
      renameTimelineRow,
      updateTimelineRowStatus,
      saveTimelineRowNotes,
      reorderTimelineRows,
      createStatus,
      updateStatus,
      reorderStatuses,
      archiveStatus,
      restoreStatus,
      deleteActivities,
      deleteTimelineHierarchy,
      upsertManualOverride,
      saveCommentOverride,
      saveTimelineCellEdit,
      restoreCountOverride,
      restoreOriginalComment,
      resetManualOverride,
      addManualEntry,
      linkEntryToTask,
      updateIntegration,
      disconnectIntegration,
      mapTaskToRow,
      addTaskMapping,
      toggleTaskMapping,
      simulateSync,
      updateSettings,
      resetDemoData,
      testMockConnection,
      reloadWorkspace,
      getLocalBackupDataset,
    ]
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ReportingStoreContext.Provider value={value}>
        {children}
      </ReportingStoreContext.Provider>
    </QueryClientProvider>
  );
}

export function useReportingStore(): ReportingStoreValue {
  const ctx = useContext(ReportingStoreContext);
  if (!ctx) {
    throw new Error(
      "useReportingStore must be used inside ReportingStoreProvider"
    );
  }
  return ctx;
}
