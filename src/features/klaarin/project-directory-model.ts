import { z } from "zod";
import { klaarinId } from "./task-model";

export type ProjectSourceClassification =
  | "Excel"
  | "Manual"
  | "Klaarin"
  | "Excel + Klaarin"
  | "Manual + Klaarin";

export type ProjectMappingStatus =
  | "linked"
  | "suggested"
  | "ambiguous"
  | "unlinked"
  | "ignored"
  | "archived_unavailable";

export interface KlaarinExternalProjectRow {
  workspace_id: string;
  external_project_id: number;
  name: string;
  status: string | null;
  start_date: string | null;
  deadline: string | null;
  url: string | null;
  external_created_at: string | null;
  external_updated_at: string | null;
  is_ignored: boolean;
  ignored_at: string | null;
  is_unavailable: boolean;
  unavailable_at: string | null;
  last_synced_at: string;
}

export interface ProjectSuggestedMatch {
  projectId: string;
  projectName: string;
  projectCode: string;
  matchType: "alias" | "exact_name" | "similarity";
  requiresConfirmation: boolean;
  reason: string;
  ambiguousCandidates: { projectId: string; projectName: string; reason: string }[];
}

export interface KlaarinProjectDirectoryItem {
  externalProjectId: number;
  name: string;
  status: string | null;
  startDate: string | null;
  deadline: string | null;
  url: string | null;
  externalCreatedAt: string | null;
  externalUpdatedAt: string | null;
  isIgnored: boolean;
  ignoredAt: string | null;
  isUnavailable: boolean;
  unavailableAt: string | null;
  lastSyncedAt: string;
  mappingStatus: ProjectMappingStatus;
  linkedProject: {
    projectId: string;
    projectName: string;
    projectCode: string;
    primarySource: "excel" | "klaarin" | "manual";
    sourceClassification: ProjectSourceClassification;
    inMasterTimeline: boolean;
    isArchived: boolean;
    approvedAt: string;
    syncedTaskCount: number;
    timeEntryCount: number;
  } | null;
  suggestedMatch: ProjectSuggestedMatch | null;
}

export interface WorkspaceProjectMappingSummary {
  projectId: string;
  projectCode: string;
  projectName: string;
  aliases: string[];
  primarySource: "excel" | "klaarin" | "manual";
  sourceClassification: ProjectSourceClassification;
  inMasterTimeline: boolean;
  isArchived: boolean;
  mappingStatus: "mapped" | "unmapped" | "unavailable";
  externalProjectId: number | null;
  externalProjectName: string | null;
  externalProjectStatus: string | null;
  externalProjectUrl: string | null;
  isExternalUnavailable: boolean;
  syncedTaskCount: number;
  timeEntryCount: number;
}

export interface KlaarinProjectSyncRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "succeeded" | "failed";
  retrieved: number;
  inserted: number;
  updated: number;
  marked_unavailable: number;
  error: string | null;
}

export interface KlaarinProjectDirectorySummary {
  total: number;
  linked: number;
  unlinked: number;
  suggested: number;
  ignored: number;
  unavailableOrArchived: number;
  lastSyncedAt: string | null;
  items: KlaarinProjectDirectoryItem[];
  workspaceProjects: WorkspaceProjectMappingSummary[];
  history: KlaarinProjectSyncRun[];
}

export const projectDirectoryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sync") }),
  z.object({
    action: z.literal("link"),
    projectId: z.string().min(1).max(200),
    externalProjectId: klaarinId,
    confirmReplaceExternalId: klaarinId.optional(),
  }),
  z.object({
    action: z.literal("register"),
    externalProjectId: klaarinId,
    name: z.string().trim().min(1).max(250).optional(),
    code: z.string().trim().min(1).max(32).optional(),
    inMasterTimeline: z.boolean().default(false),
  }),
  z.object({
    action: z.literal("unlink"),
    projectId: z.string().min(1).max(200),
    externalProjectId: klaarinId,
  }),
  z.object({
    action: z.literal("ignore"),
    externalProjectId: klaarinId,
    ignored: z.boolean(),
  }),
]);

export type ProjectDirectoryAction = z.infer<typeof projectDirectoryActionSchema>;
