import { describe, expect, it } from "vitest";
import {
  buildKlaarinProjectDirectorySummary,
  buildSafeProjectCode,
  deriveProjectSourceClassification,
  type MatchingWorkspaceProjectInput,
} from "./klaarin-project-matching";

function makeLocalProject(overrides: Partial<MatchingWorkspaceProjectInput>): MatchingWorkspaceProjectInput {
  return {
    id: "p1",
    code: "P1",
    name: "Project One",
    aliases: [],
    primarySource: "excel",
    inMasterTimeline: true,
    isArchived: false,
    ...overrides,
  };
}

describe("Phase 2B Klaarin project matching & source classification", () => {
  it("classifies all five combined data sources deterministically", () => {
    expect(deriveProjectSourceClassification("excel", false)).toBe("Excel");
    expect(deriveProjectSourceClassification("excel", true)).toBe("Excel + Klaarin");
    expect(deriveProjectSourceClassification("manual", false)).toBe("Manual");
    expect(deriveProjectSourceClassification("manual", true)).toBe("Manual + Klaarin");
    expect(deriveProjectSourceClassification("klaarin", true)).toBe("Klaarin");
    expect(deriveProjectSourceClassification("klaarin", false)).toBe("Klaarin");
  });

  it("follows strict matching priority: approved link > explicit alias > exact normalized name > similarity, and flags ambiguous candidates", () => {
    const workspaceProjects: MatchingWorkspaceProjectInput[] = [
      makeLocalProject({ id: "p-sis", code: "SIS", name: "SIS", aliases: ["Suzuki Web Maintenance"] }),
      makeLocalProject({ id: "p-swi", code: "SWI", name: "SWI", aliases: [] }),
      makeLocalProject({ id: "p-intra", code: "INT", name: "IntraCopenta", primarySource: "manual" }),
      makeLocalProject({ id: "p-amb1", code: "A1", name: "Alpha Web", aliases: ["Portal"] }),
      makeLocalProject({ id: "p-amb2", code: "A2", name: "Beta Web", aliases: ["Portal"] }),
    ];

    const summary = buildKlaarinProjectDirectorySummary({
      workspaceProjects,
      approvedLinks: [
        { project_id: "p-intra", external_project_id: 30, external_project_name: "Old Name", approved_at: "2026-12-10T01:00:00Z" },
      ],
      externalProjects: [
        {
          workspace_id: "w1", external_project_id: 10, name: "Suzuki Web Maintenance", status: "in-progress",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 20, name: "Star Wagen Indonesia", status: "active",
          start_date: "2026-01-01", deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 30, name: "IntraCopenta V2 Renamed", status: "in-progress",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 40, name: "Portal", status: "in-progress",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 50, name: "Ignored Sample", status: "active",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: true, ignored_at: "2026-12-10T01:30:00Z", is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 60, name: "Removed External Project", status: "archived",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: true, unavailable_at: "2026-12-10T02:00:00Z", last_synced_at: "2026-12-10T02:00:00Z",
        },
      ],
      taskCountsByPair: new Map([["p-intra:30", 14]]),
      timeEntryCountsByExtProject: new Map([[30, 6]]),
      history: [],
      lastSyncedAt: "2026-12-10T02:00:00Z",
    });

    const sisItem = summary.items.find((i) => i.externalProjectId === 10)!;
    expect(sisItem.mappingStatus).toBe("suggested");
    expect(sisItem.suggestedMatch?.matchType).toBe("alias");
    expect(sisItem.suggestedMatch?.projectId).toBe("p-sis");

    const swiItem = summary.items.find((i) => i.externalProjectId === 20)!;
    expect(swiItem.mappingStatus).toBe("suggested");
    expect(swiItem.suggestedMatch?.matchType).toBe("similarity");
    expect(swiItem.suggestedMatch?.projectId).toBe("p-swi");
    expect(swiItem.suggestedMatch?.requiresConfirmation).toBe(true);

    const intraItem = summary.items.find((i) => i.externalProjectId === 30)!;
    expect(intraItem.mappingStatus).toBe("linked");
    expect(intraItem.linkedProject?.projectId).toBe("p-intra");
    expect(intraItem.linkedProject?.sourceClassification).toBe("Manual + Klaarin");
    expect(intraItem.linkedProject?.syncedTaskCount).toBe(14);

    const ambItem = summary.items.find((i) => i.externalProjectId === 40)!;
    expect(ambItem.mappingStatus).toBe("ambiguous");
    expect(ambItem.suggestedMatch?.ambiguousCandidates).toHaveLength(2);

    const ignoredItem = summary.items.find((i) => i.externalProjectId === 50)!;
    expect(ignoredItem.mappingStatus).toBe("ignored");

    const unavailItem = summary.items.find((i) => i.externalProjectId === 60)!;
    expect(unavailItem.mappingStatus).toBe("archived_unavailable");

    expect(summary).toMatchObject({
      total: 6,
      linked: 1,
      suggested: 3,
      ignored: 1,
      unavailableOrArchived: 1,
      unlinked: 0,
    });
  });

  it("generates unique short project codes cleanly", () => {
    const existing = new Set(["swi", "swi2"]);
    expect(buildSafeProjectCode("Star Wagen Indonesia", existing)).toBe("SWI3");
  });
});
