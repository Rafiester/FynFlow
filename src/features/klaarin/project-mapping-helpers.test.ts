import { describe, expect, it } from "vitest";
import {
  classifyMappingOperation,
  formatConciseProjectLabel,
} from "./project-mapping-helpers";
import type {
  KlaarinProjectDirectoryItem,
  WorkspaceProjectMappingSummary,
} from "./project-directory-model";

function makeExternalItem(overrides: Partial<KlaarinProjectDirectoryItem> = {}): KlaarinProjectDirectoryItem {
  return {
    externalProjectId: 74,
    name: "Star Wagen Indonesia",
    status: "in-progress",
    startDate: null,
    deadline: null,
    url: "https://klaarin.com/dashboard/tasks?project=74",
    externalCreatedAt: null,
    externalUpdatedAt: null,
    isIgnored: false,
    ignoredAt: null,
    isUnavailable: false,
    unavailableAt: null,
    lastSyncedAt: "2026-12-10T02:00:00Z",
    mappingStatus: "linked",
    linkedProject: null,
    suggestedMatch: null,
    ...overrides,
  };
}

function makeLocalProject(overrides: Partial<WorkspaceProjectMappingSummary> = {}): WorkspaceProjectMappingSummary {
  return {
    projectId: "proj-swi",
    projectCode: "SWI",
    projectName: "SWI",
    aliases: ["Star Wagen Indonesia"],
    primarySource: "excel",
    sourceClassification: "Excel + Klaarin",
    inMasterTimeline: true,
    isArchived: false,
    mappingStatus: "mapped",
    externalProjectId: 74,
    externalProjectName: "Star Wagen Indonesia",
    externalProjectStatus: "in-progress",
    externalProjectUrl: null,
    isExternalUnavailable: false,
    syncedTaskCount: 12,
    timeEntryCount: 4,
    ...overrides,
  };
}

describe("project-mapping-helpers", () => {
  it("treats identical internal + external mapping as an idempotent no-op without Remap Impact warning", () => {
    const swiExternal = makeExternalItem({
      externalProjectId: 74,
      linkedProject: {
        projectId: "proj-swi",
        projectName: "SWI",
        projectCode: "SWI",
        primarySource: "excel",
        sourceClassification: "Excel + Klaarin",
        inMasterTimeline: true,
        isArchived: false,
        approvedAt: "2026-12-10T02:00:00Z",
        syncedTaskCount: 12,
        timeEntryCount: 4,
      },
    });
    const swiLocal = makeLocalProject({ projectId: "proj-swi", externalProjectId: 74 });

    const result = classifyMappingOperation(swiExternal, swiLocal);
    expect(result.kind).toBe("identical");
    expect(result.isNoOp).toBe(true);
    expect(result.requiresConfirmationWarning).toBe(false);
  });

  it("identifies replacing a different external project on the target local project", () => {
    const ext = makeExternalItem({ externalProjectId: 80, name: "New Portal", linkedProject: null, mappingStatus: "unlinked" });
    const sipLocal = makeLocalProject({
      projectId: "proj-sip",
      projectCode: "SIP",
      projectName: "SIP",
      externalProjectId: 55,
      externalProjectName: "Legacy SIP",
      syncedTaskCount: 7,
    });

    const result = classifyMappingOperation(ext, sipLocal);
    expect(result.kind).toBe("replace_target");
    expect(result.isNoOp).toBe(false);
    expect(result.requiresConfirmationWarning).toBe(true);
    expect(result.replacedExternalProjectId).toBe(55);
    expect(result.replacedTaskCount).toBe(7);
  });

  it("identifies remapping an external project from one local project to another unlinked local project", () => {
    const ext = makeExternalItem({
      externalProjectId: 74,
      linkedProject: {
        projectId: "proj-swi",
        projectName: "SWI",
        projectCode: "SWI",
        primarySource: "excel",
        sourceClassification: "Excel + Klaarin",
        inMasterTimeline: true,
        isArchived: false,
        approvedAt: "2026-12-10T02:00:00Z",
        syncedTaskCount: 12,
        timeEntryCount: 4,
      },
    });
    const unlinkedLocal = makeLocalProject({
      projectId: "proj-sis",
      projectCode: "SIS",
      projectName: "SIS",
      mappingStatus: "unmapped",
      externalProjectId: null,
      externalProjectName: null,
      syncedTaskCount: 0,
    });

    const result = classifyMappingOperation(ext, unlinkedLocal);
    expect(result.kind).toBe("remap_external");
    expect(result.isNoOp).toBe(false);
    expect(result.requiresConfirmationWarning).toBe(true);
    expect(result.currentLocalProjectName).toBe("SWI");
    expect(result.currentLocalTaskCount).toBe(12);
  });

  it("omits redundant project code badges when project name and code match", () => {
    expect(formatConciseProjectLabel("SWI", "SWI")).toEqual({ title: "SWI", codeBadge: null });
    expect(formatConciseProjectLabel("Star Industries", "SIP")).toEqual({
      title: "Star Industries",
      codeBadge: "SIP",
    });
  });
});
