import type { ExcelPosition } from "@/features/excel/parser-boundary";

export type DataSource = "excel" | "klaarin" | "manual";

export type ProjectStatus =
  | "active"
  | "maintenance"
  | "on_hold"
  | "completed"
  | "planned";

export type IntegrationMode = "klaarin_connected" | "standalone" | "hybrid";

export type WeekBucketNumber = 1 | 2 | 3 | 4;

export type TimelineViewMode = "weekly" | "monthly" | "yearly";

export type TaskStatus =
  | "planned"
  | "active"
  | "in_review"
  | "completed"
  | "blocked"
  | "removed";

export type UserRole =
  | "administrator"
  | "project_manager"
  | "management_viewer";

export type AccountStatus = "invited" | "active" | "deactivated";

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AuthSessionContext {
  authenticated: boolean;
  supabaseConfigured: boolean;
  user: UserProfile | null;
}

export type WorkloadStatusLabel =
  | "Low Recorded Allocation"
  | "Within Capacity"
  | "Near Capacity"
  | "Potential Overallocation"
  | "Insufficient Data";

export type CellVisualTone =
  | "empty"
  | "synced"
  | "planned"
  | "override"
  | "historical";

export interface WeekBucketConfig {
  week: WeekBucketNumber;
  label: string;
  startDay: number;
  endDay: number;
}

export interface HolidayRecord {
  date: string; // YYYY-MM-DD in Asia/Jakarta
  name: string;
}

export interface WorkingCapacity {
  hoursPerDay: number;
  workingDays: number[]; // 0 = Sun, 1 = Mon ... 6 = Sat
  holidays: HolidayRecord[];
  timezone: string;
  monthlyTargetPct?: number;
}

export interface ReportingPeriod {
  startYear: number;
  startMonth: number; // 1..12
  endYear: number;
  endMonth: number; // 1..12
  selectedWeek: WeekBucketNumber | "all";
  viewMode: TimelineViewMode;
}

export interface Project {
  aliases?: string[];
  importOrder?: number;
  id: string;
  code: string;
  name: string;
  department: string;
  status: ProjectStatus;
  integrationMode: IntegrationMode;
  klaarinProjectId: number | null;
  primarySource: DataSource;
  syncStartDate: string | null;
  lastUpdatedAt: string;
  isArchived?: boolean;
  inMasterTimeline?: boolean;
  description?: string;
}

export interface ProjectIntegration {
  id: string;
  projectId: string;
  provider: "klaarin";
  klaarinProjectId: number | null;
  klaarinProjectName: string | null;
  mode: IntegrationMode;
  syncStartDate: string | null;
  lastSyncedAt: string | null;
  autoSync: boolean;
  defaultActivityRowName: string;
  connectionStatus: "connected_mock" | "standalone" | "paused" | "error";
}

export interface ActivityStatusMaster {
  id: string;
  name: string;
  colorHex: string;
  order: number;
  isArchived?: boolean;
}

export interface ActivityGroup {
  id: string;
  projectId: string;
  name: string;
  order: number;
}

export interface TimelineRow {
  groupId?: string | null;
  excelSource?: { worksheet: string; row: number; project: string; label: string; status: string; mappedStatusId?: string | null };

  id: string;
  projectId: string;
  name: string;
  order: number;
  isAdditionalRequest: boolean;
  source: DataSource;
  statusId?: string | null;
  /** Preserves original legacy status label (e.g. "Approval") when migrated to unselected */
  historicalStatus?: string | null;
  /** @deprecated Legacy field migrated to statusId */
  status?: string | null;
  /** Activity-level rich-text notes (independent from cell timeline comments) */
  notes?: string | null;
  notesJson?: RichTextJson | null;
  notesHtml?: string | null;
  notesUpdatedAt?: string | null;
  notesUpdatedBy?: string | null;
}

export interface TimelineEntry {
  excel?: ExcelPosition & { worksheet: string; createdAt: string };
  id: string;
  projectId: string;
  rowId: string;
  source: DataSource;
  klaarinTaskId: string | null;
  linkedKlaarinTaskId: string | null;
  title: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status: TaskStatus;
  isPlanned: boolean;
  assigneeId: string | null;
  estimatedHours: number | null;
  actualHours: number | null;
  isAdditionalRequest: boolean;
  notes?: string;
  excelCommentType?: "note" | "threaded" | null;
  importBatchId?: string | null;
  updatedAt: string;
}

export interface KlaarinTask {
  id: string;
  klaarinTaskId: string;
  klaarinProjectId: number;
  projectId: string;
  rowId: string | null; // null indicates Unmapped Task
  title: string;
  assigneeId: string | null;
  status: TaskStatus;
  startDate: string; // YYYY-MM-DD
  deadline: string; // YYYY-MM-DD
  estimatedHours: number | null;
  actualHours: number | null;
  taskUrl: string;
  tags: string[];
  category: string;
  timelineId: string | null;
  isAdditionalRequest: boolean;
  updatedAt: string;
}

export interface TaskMapping {
  id: string;
  projectId: string;
  ruleType: "tag" | "category" | "timeline_id" | "manual";
  matchValue: string;
  targetRowId: string;
  targetRowName: string;
  enabled: boolean;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  department: string;
  dailyCapacityHours: number | null;
  active: boolean;
}

export interface TimeEntry {
  id: string;
  teamMemberId: string;
  projectId: string;
  klaarinTaskId: string | null;
  entryId: string | null;
  date: string; // YYYY-MM-DD
  hours: number;
  source: DataSource;
}

export type RichTextJson = Record<string, unknown>;

export interface ManualOverride {
  id: string;
  cellKey: string;
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  overriddenCount: number | null;
  reason: string;
  manualComment: string;
  commentJson?: RichTextJson | null;
  commentHtml?: string | null;
  hasCommentOverride?: boolean;
  commentSourceSnapshot?: string;
  /** Optional color override: null/undefined = inherit, "none" = explicit No Color, "#RRGGBB" = custom fill. */
  cellColor?: string | null;
  isLocked: boolean;
  version?: number;
  updatedBy: string;
  updatedAt: string;
}

export interface TimelineCell {
  cellKey: string;
  projectId: string;
  rowId: string;
  year: number;
  month: number;
  week: WeekBucketNumber;
  startDate: string;
  endDate: string;
  dateRangeLabel: string;
  syncedCount: number;
  historicalCount: number;
  manualCount: number;
  plannedCount: number;
  baseCount: number;
  finalCount: number;
  hasManualOverride: boolean;
  overrideReason: string;
  manualComment: string;
  commentJson: RichTextJson | null;
  commentHtml: string | null;
  hasCommentOverride: boolean;
  hasNewerSourceTasks: boolean;
  cellColor: string | null;
  hasComment: boolean;
  isLocked: boolean;
  sources: DataSource[];
  isMixedSource: boolean;
  visualTone: CellVisualTone;
  entries: TimelineEntry[];
  linkedTasks: KlaarinTask[];
  generatedComments: string[];
  hasDetails: boolean;
  lastUpdatedAt: string | null;
}

export interface SyncLog {
  id: string;
  projectId: string | null;
  projectName: string;
  timestamp: string;
  trigger: "automatic" | "manual";
  jobName: string;
  status: "simulated_success" | "partial" | "failed";
  tasksProcessed: number;
  newTasks: number;
  updatedTasks: number;
  unchangedTasks: number;
  overridesPreserved: number;
  errorDetails?: string | null;
  message: string;
}

export type AuditActionType =
  | "sync_simulated"
  | "cell_override"
  | "override_reset"
  | "comment_updated"
  | "cell_locked"
  | "cell_unlocked"
  | "entry_added"
  | "entry_linked"
  | "project_created"
  | "project_renamed"
  | "project_archived"
  | "project_restored"
  | "project_deleted"
  | "timeline_project_added"
  | "timeline_project_removed"
  | "row_added"
  | "row_renamed"
  | "row_status_updated"
  | "row_notes_updated"
  | "rows_reordered"
  | "row_removed"
  | "status_created"
  | "status_updated"
  | "status_reordered"
  | "status_archived"
  | "status_restored"
  | "integration_updated"
  | "task_mapped"
  | "settings_updated"
  | "user_invited"
  | "user_updated"
  | "user_deactivated"
  | "user_deleted"
  | "user_reactivated"
  | "workspace_migrated";

export interface AuditLog {
  id: string;
  timestamp: string;
  actor: string;
  actorUserId?: string | null;
  action: AuditActionType;
  entityType: "cell" | "project" | "row" | "task" | "integration" | "settings" | "user" | "workspace";
  entityId: string;
  cellKey?: string;
  projectId?: string;
  summary: string;
}

export interface ImportBatch {
  details?: {
    mappings?: {
      projects: Record<string, string>;
      groups?: Record<string, string>;
      statuses: Record<string, string>;
      activities: Record<string, string>;
    };
    projectIds?: string[];
    fingerprint: string;
    worksheet: string;
    start: string;
    end: string;
    counts: Record<string, number>;
    warnings: number;
    conflicts: number;
  };
  id: string;
  fileName: string;
  importedAt: string;
  importedBy: string;
  rowCount: number;
  commentFormatSupport: ("note" | "threaded")[];
  status: "baseline_loaded";
}

export interface AppSettings {
  general: {
    appName: string;
    timezone: string;
    dateFormat: "dd MMM yyyy" | "yyyy-MM-dd" | "MMM dd, yyyy";
    defaultTimelineView: TimelineViewMode;
    defaultStartYear: number;
    defaultStartMonth: number;
    defaultEndYear: number;
    defaultEndMonth: number;
  };
  workingCapacity: WorkingCapacity;
  timeline: {
    buckets: WeekBucketConfig[];
    showActivityCount: boolean;
    showCommentIndicators: boolean;
    showDataSourceIndicators: boolean;
    defaultExpanded: boolean;
    colorScheme: "default" | "high_contrast";
  };
  sync: {
    dailyAutoSyncEnabled: boolean;
    scheduledTimeWib: string;
    cronExpressionUtc: string;
    jobName: string;
    protectManualOverrides: boolean;
    unmappedTaskBehavior: "queue_unmapped" | "use_default_row";
    preserveHistoricalData: boolean;
  };
  appearance: {
    theme: "light" | "dark" | "system";
    sidebarDensity: "compact" | "comfortable";
    tableDensity: "compact" | "comfortable";
  };
}

export interface ReportingDataset {
  version: number;
  lastSyncedAt: string;
  projects: Project[];
  statuses: ActivityStatusMaster[];
  integrations: ProjectIntegration[];
  activityGroups?: ActivityGroup[];
  timelineRows: TimelineRow[];
  timelineEntries: TimelineEntry[];
  klaarinTasks: KlaarinTask[];
  taskMappings: TaskMapping[];
  teamMembers: TeamMember[];
  timeEntries: TimeEntry[];
  manualOverrides: ManualOverride[];
  syncLogs: SyncLog[];
  auditLogs: AuditLog[];
  importBatches: ImportBatch[];
  settings: AppSettings;
  workspaceUpdatedAt?: string;
}

export interface GlobalFilterState {
  year: number | "all";
  month: number | "all";
  week: WeekBucketNumber | "all";
  projectId: string | "all";
  department: string | "all";
}
