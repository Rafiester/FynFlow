import type {
  AppSettings,
  Project,
  ProjectIntegration,
  ReportingDataset,
  RichTextJson,
  SyncLog,
  TaskMapping,
  TimelineEntry,
  TimelineRow,
  WeekBucketNumber,
} from "@/types/domain";

export interface CreateProjectInput {
  name: string;
  code?: string;
  department?: string;
  status?: Project["status"];
  klaarinProjectId?: number | null;
  klaarinProjectName?: string | null;
  syncStartDate?: string | null;
  defaultRows?: string[];
}

export interface UpsertCellOverrideInput {
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  overriddenCount: number | null;
  reason: string;
  manualComment: string;
  isLocked: boolean;
}

export interface SaveCommentOverrideInput {
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  plainText: string;
  commentJson: RichTextJson;
  commentHtml: string;
  sourceSnapshot: string;
}

export interface SaveTimelineRowNotesInput {
  rowId: string;
  plainText: string;
  notesJson: RichTextJson | null;
  notesHtml: string | null;
  updatedBy?: string | null;
}

export interface SaveTimelineCellEditInput {
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  overriddenCount: number | null;
  isLocked: boolean;
  comment?: {
    plainText: string;
    commentJson: RichTextJson;
    commentHtml: string;
    sourceSnapshot: string;
  };
}

export interface CreateManualEntryInput {
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  title: string;
  assigneeId: string | null;
  estimatedHours: number | null;
  isPlanned: boolean;
  isAdditionalRequest: boolean;
  notes?: string;
}

export interface UpdateIntegrationInput {
  projectId: string;
  klaarinProjectId: number | null;
  klaarinProjectName: string | null;
  syncStartDate: string | null;
  autoSync: boolean;
  defaultActivityRowName: string;
}

export interface MockConnectionTestResult {
  ok: boolean;
  isMock: true;
  klaarinProjectId: number;
  simulatedProjectName: string;
  simulatedTaskCount: number;
  message: string;
}

/**
 * Persistence boundary for PM Cortex.
 * Phase 01 uses LocalStorageMockReportingRepository.
 * Phase 02+ implements SupabaseReportingRepository against Postgres + RLS
 * without rewriting UI components or domain calculation functions.
 */
export interface IReportingRepository {
  loadDataset(): ReportingDataset;
  saveDataset(dataset: ReportingDataset): void;
  resetDataset(): ReportingDataset;
  createProject(dataset: ReportingDataset, input: CreateProjectInput): ReportingDataset;
  renameProject(
    dataset: ReportingDataset,
    projectId: string,
    newName: string
  ): ReportingDataset;
  archiveProject(dataset: ReportingDataset, projectId: string): ReportingDataset;
  restoreProject(dataset: ReportingDataset, projectId: string): ReportingDataset;
  addProjectToTimeline(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset;
  removeProjectFromTimeline(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset;
  addTimelineRow(
    dataset: ReportingDataset,
    input: { projectId: string; name: string; isAdditionalRequest: boolean }
  ): ReportingDataset;
  renameTimelineRow(
    dataset: ReportingDataset,
    rowId: string,
    newName: string
  ): ReportingDataset;
  updateTimelineRowStatus(
    dataset: ReportingDataset,
    rowId: string,
    statusId: string | null
  ): ReportingDataset;
  saveTimelineRowNotes(
    dataset: ReportingDataset,
    input: SaveTimelineRowNotesInput
  ): ReportingDataset;
  reorderTimelineRows(
    dataset: ReportingDataset,
    projectRowOrders: Record<string, string[]>
  ): ReportingDataset;
  createStatus(
    dataset: ReportingDataset,
    input: { name: string; colorHex: string }
  ): ReportingDataset;
  updateStatus(
    dataset: ReportingDataset,
    statusId: string,
    input: { name: string; colorHex: string }
  ): ReportingDataset;
  reorderStatuses(
    dataset: ReportingDataset,
    orderedIds: string[]
  ): ReportingDataset;
  archiveStatus(dataset: ReportingDataset, statusId: string): ReportingDataset;
  restoreStatus(dataset: ReportingDataset, statusId: string): ReportingDataset;
  removeTimelineRow(dataset: ReportingDataset, rowId: string): ReportingDataset;
  upsertManualOverride(
    dataset: ReportingDataset,
    input: UpsertCellOverrideInput
  ): ReportingDataset;
  saveCommentOverride(
    dataset: ReportingDataset,
    input: SaveCommentOverrideInput
  ): ReportingDataset;
  saveTimelineCellEdit(
    dataset: ReportingDataset,
    input: SaveTimelineCellEditInput
  ): ReportingDataset;
  restoreCountOverride(
    dataset: ReportingDataset,
    cellKey: string
  ): ReportingDataset;
  restoreOriginalComment(
    dataset: ReportingDataset,
    cellKey: string
  ): ReportingDataset;
  resetManualOverride(dataset: ReportingDataset, cellKey: string): ReportingDataset;
  addManualEntry(
    dataset: ReportingDataset,
    input: CreateManualEntryInput
  ): ReportingDataset;
  linkEntryToTask(
    dataset: ReportingDataset,
    entryId: string,
    klaarinTaskId: string | null
  ): ReportingDataset;
  updateIntegration(
    dataset: ReportingDataset,
    input: UpdateIntegrationInput
  ): ReportingDataset;
  disconnectIntegration(
    dataset: ReportingDataset,
    projectId: string
  ): ReportingDataset;
  mapTaskToRow(
    dataset: ReportingDataset,
    taskId: string,
    rowId: string
  ): ReportingDataset;
  addTaskMapping(
    dataset: ReportingDataset,
    input: Omit<TaskMapping, "id">
  ): ReportingDataset;
  toggleTaskMapping(dataset: ReportingDataset, mappingId: string): ReportingDataset;
  simulateSync(
    dataset: ReportingDataset,
    projectId?: string
  ): { dataset: ReportingDataset; log: SyncLog };
  updateSettings(
    dataset: ReportingDataset,
    updater: (prev: AppSettings) => AppSettings
  ): ReportingDataset;
  testMockConnection(klaarinProjectId: number): MockConnectionTestResult;
}

export type { ProjectIntegration, TimelineEntry, TimelineRow };
