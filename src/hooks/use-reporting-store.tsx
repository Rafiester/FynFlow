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
} from "@/features/timeline/activity-deletion";
import { assertWorkspace, emptyWorkspace } from "@/lib/persistence/workspace";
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

const SERVER_SNAPSHOT: ReportingDataset = emptyWorkspace();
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
  return clientSnapshot ?? SERVER_SNAPSHOT;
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

let writable = false;
let pendingWrites = 0;
let writes: Promise<void> = Promise.resolve();
let revision: string | null = null;
let storedAppearance: AppSettings["appearance"] | undefined;

export function reviewLocalWorkspace() {
  if (getSupabaseBoundaryStatus().configured || !writable || pendingWrites)
    throw Error("Wait for the local workspace to finish loading or saving.");
  return { base: getClientDatasetSnapshot(), revision };
}

async function saveWorkspace(next: ReportingDataset, expected: string | null) {
  const response = await fetch("/api/workspace/dataset", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dataset: {
        ...next,
        settings: { ...next.settings, appearance: storedAppearance ?? next.settings.appearance },
      },
      expectedWorkspaceUpdatedAt: expected,
    }),
  });
  const result = await response.json();
  if (!response.ok || !(result.revision ?? result.workspaceUpdatedAt))
    throw Error(result.error ?? "Workspace save failed.");
  return (result.revision ?? result.workspaceUpdatedAt) as string;
}

export async function saveReviewedLocalEdit(
  base: ReportingDataset,
  next: ReportingDataset,
  expected: string | null
) {
  const current = reviewLocalWorkspace();
  if (current.base !== base || current.revision !== expected)
    throw Error("Workspace changed. Review again.");
  writable = false;
  pendingWrites++;
  try {
    revision = await saveWorkspace(next, expected);
    setClientDataset({ ...next, workspaceUpdatedAt: revision });
  } finally {
    pendingWrites--;
    writable = true;
  }
}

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
  testMockConnection: (klaarinProjectId: number) => MockConnectionTestResult;
  reloadWorkspace: (strict?: boolean) => Promise<void>;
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
  const [state, setState] = useState<
    "loading" | "ready" | "empty-shared" | "new-local" | "error"
  >("loading");
  const [storageError, setStorageError] = useState("");
  const isHydrated = state === "ready";
  const [isGlobalSyncing, setIsGlobalSyncing] = useState(false);
  const [syncingProjectIds, setSyncingProjectIds] = useState<string[]>([]);
  const isSyncing = isGlobalSyncing || syncingProjectIds.length > 0;
  const [lastSyncBanner, setLastSyncBanner] = useState<string | null>(null);
  const remoteActiveRef = useRef(false);

  const acceptedEmpty = useRef(false);
  const loadSequence = useRef(0);
  const reloadWorkspace = useCallback(async (strict = false, signal?: AbortSignal) => {
    if (pendingWrites) throw Error("Wait for pending saves before reloading.");
    const attempt = ++loadSequence.current;
    writable = false;
    try {
      const response = await fetch("/api/workspace/dataset", {
        cache: "no-store", signal,
      });
      if (!response.ok)
        throw Error(
          "Workspace storage unavailable. Check the server and retry."
        );
      const payload = await response.json();
      if (signal?.aborted || attempt !== loadSequence.current) return;
      const base = payload.dataset;
      if (base === null && payload.source === "local_file") {
        if (mockReportingRepository.getStorageRevision())
          throw Error(
            "A browser workspace exists but the server file is missing. Recover the saved workspace before editing."
          );
        setState("new-local");
        return;
      }
      assertWorkspace(base);
      revision = payload.revision ?? base.workspaceUpdatedAt ?? null;
      storedAppearance = base.settings.appearance;
      remoteActiveRef.current = getSupabaseBoundaryStatus().configured;
      const prefs = loadPersonalUiPrefs();
      setClientDataset(
        prefs
          ? {
              ...base,
              settings: {
                ...base.settings,
                appearance: { ...base.settings.appearance, ...prefs },
              },
            }
          : base
      );
      if (
        remoteActiveRef.current &&
        !base.projects.length &&
        !base.timelineEntries.length &&
        !acceptedEmpty.current
      ) {
        setState("empty-shared");
      } else {
        writable = true;
        setState("ready");
      }
    } catch (error) {
      if (signal?.aborted || attempt !== loadSequence.current) return;
      setStorageError(
        error instanceof Error ? error.message : "Workspace load failed."
      );
      setState("error");
      if (strict) throw error;
    }
  }, []);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (pendingWrites) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) return reloadWorkspace(false, controller.signal);
    });
    return () => {
      controller.abort();
      writable = false;
    };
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
      if (!writable) throw Error("Workspace is unavailable for edits.");
      const current = getClientDatasetSnapshot();
      const next = updater(current);
      if (next === current) return;
      setClientDataset(next);
      pendingWrites++;
      writes = writes
        .then(async () => {
          if (!writable) return;
          revision = await saveWorkspace(next, revision);
          if (!remoteActiveRef.current && getClientDatasetSnapshot() === next)
            setClientDataset({ ...next, workspaceUpdatedAt: revision });
        })
        .catch((error) => {
          writable = false;
          setStorageError(
            error instanceof Error ? error.message : "Workspace save failed."
          );
          setState("error");
        })
        .finally(() => {
          pendingWrites--;
        });
    },
    []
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
      if (!writable || pendingWrites) throw Error("Wait for workspace saves.");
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
        await reloadWorkspace();
    },
    [reloadWorkspace]
  );

  const deleteActivities = useCallback(
    async (ids: string[], reviewedImpact: string) => {
      if (
        JSON.stringify(
          activityDeletionImpact(getClientDatasetSnapshot(), ids)
        ) !== reviewedImpact
      )
        throw Error("Deletion impact changed. Review again.");
      await deleteTimelineHierarchy(
        { projectIds: [], groupIds: [], activityIds: ids },
        JSON.stringify(
          hierarchicalDeletionImpact(getClientDatasetSnapshot(), {
            projectIds: [],
            groupIds: [],
            activityIds: ids,
          })
        )
      );
    },
    [deleteTimelineHierarchy]
  );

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
        if (remoteActiveRef.current) {
          // Existing shared simulation is a preview. Its result never replaces database records.
          setLastSyncBanner(result.log.message);
          return result.log;
        }
        mutate(() => result.dataset);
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
    [isGlobalSyncing, syncingProjectIds, mutate]
  );

  const updateSettings = useCallback(
    (updater: (prev: AppSettings) => AppSettings) => {
      const current = getClientDatasetSnapshot();
      const nextSettings = updater(current.settings);
      savePersonalUiPrefs(nextSettings.appearance);
      if (!remoteActiveRef.current && current.settings.appearance !== nextSettings.appearance) storedAppearance = nextSettings.appearance;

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
      testMockConnection,
      reloadWorkspace,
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
      testMockConnection,
      reloadWorkspace,
    ]
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ReportingStoreContext.Provider value={value}>
        {state === "ready" ? (
          children
        ) : (
          <main className="p-6" role="status">
            {state === "loading" ? (
              "Loading saved workspace…"
            ) : state === "new-local" ? (
              <>
                This storage directory contains no workspace. Restore a backup
                or{" "}
                <button
                  onClick={async () => {
                    try {
                      const res = await fetch("/api/workspace/dataset", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ initialize: true }),
                      });
                      if (!res.ok) throw Error();
                      await reloadWorkspace();
                    } catch {
                      setStorageError(
                        "Could not initialize workspace. Check storage and reload."
                      );
                      setState("error");
                    }
                  }}
                >
                  Create an empty workspace
                </button>
              </>
            ) : state === "empty-shared" ? (
              <>
                This Supabase workspace has no saved reporting records. Your
                local data is still stored separately.{" "}
                <button
                  onClick={() => {
                    acceptedEmpty.current = true;
                    void reloadWorkspace();
                  }}
                >
                  Open empty workspace
                </button>
              </>
            ) : (
              <>
                {storageError}{" "}
                <button onClick={() => void reloadWorkspace()}>
                  Reload workspace
                </button>
              </>
            )}
          </main>
        )}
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
