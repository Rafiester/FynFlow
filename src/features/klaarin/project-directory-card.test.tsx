import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { KlaarinProjectDirectoryCard } from "./project-directory-card";
import { buildKlaarinProjectDirectorySummary } from "@/lib/calculations/klaarin-project-matching";

vi.mock("@/hooks/use-reporting-store", () => ({
  useReportingStore: () => ({
    reloadWorkspace: vi.fn(),
  }),
}));

const baseConnection = {
  details: {
    workspaceId: "w1",
    workspaceName: "Floothink",
    accountName: "Rafi",
    workspaceRole: "admin",
    tools: ["get_connection_context", "list_projects"] as ("get_connection_context" | "list_projects")[],
    refreshCapable: true,
    checkedAt: "2026-12-10T02:00:00Z",
    responseTimeMs: 120,
  },
  expiresAt: "2026-12-10T03:00:00Z",
  checks: [{ at: "2026-12-10T02:00:00Z", error: null }],
  error: null,
};

describe("KlaarinProjectDirectoryCard UI states", () => {
  it("defaults to Mapped Projects view and keeps Suggested, Ignored, and All views cleanly separated", () => {
    const queryClient = new QueryClient();
    const summary = buildKlaarinProjectDirectorySummary({
      workspaceProjects: [
        { id: "p-excel", code: "SIS", name: "SIS", aliases: ["Suzuki Web Maintenance"], primarySource: "excel", inMasterTimeline: true, isArchived: false },
        { id: "p-manual", code: "INT", name: "IntraCopenta", aliases: [], primarySource: "manual", inMasterTimeline: false, isArchived: false },
      ],
      approvedLinks: [
        { project_id: "p-manual", external_project_id: 12, external_project_name: "IntraCopenta", approved_at: "2026-12-10T02:00:00Z" },
      ],
      externalProjects: [
        {
          workspace_id: "w1", external_project_id: 12, name: "IntraCopenta", status: "in-progress",
          start_date: "2026-01-01", deadline: "2026-12-31", url: "https://klaarin.com/dashboard/tasks?project=12",
          external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 8, name: "Suzuki Web Maintenance", status: "active",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: false, ignored_at: null, is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
        {
          workspace_id: "w1", external_project_id: 9, name: "New Client Portal", status: "active",
          start_date: null, deadline: null, url: null, external_created_at: null, external_updated_at: null,
          is_ignored: true, ignored_at: "2026-12-10T02:00:00Z", is_unavailable: false, unavailable_at: null, last_synced_at: "2026-12-10T02:00:00Z",
        },
      ],
      taskCountsByPair: new Map([["p-manual:12", 5]]),
      timeEntryCountsByExtProject: new Map([[12, 2]]),
      history: [],
      lastSyncedAt: "2026-12-10T02:00:00Z",
    });

    queryClient.setDefaultOptions({ queries: { initialData: summary } });

    const defaultHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinProjectDirectoryCard accountId="admin-1" connection={baseConnection} />
      </QueryClientProvider>,
    );

    expect(defaultHtml).toContain("Projects Directory &amp; Mapping");
    expect(defaultHtml).toContain("Sync Projects");
    expect(defaultHtml).toContain("Mapped Projects");
    expect(defaultHtml).toContain("IntraCopenta");
    expect(defaultHtml).toContain("Manual + Klaarin");
    expect(defaultHtml).toContain("Hidden from Timeline");
    expect(defaultHtml).toContain("Manage Mapping");
    expect(defaultHtml).toContain("More actions for IntraCopenta");
    expect(defaultHtml).not.toContain("New Client Portal");

    const suggestedHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinProjectDirectoryCard accountId="admin-1" connection={baseConnection} initialView="suggested" />
      </QueryClientProvider>,
    );
    expect(suggestedHtml).toContain("Suzuki Web Maintenance");
    expect(suggestedHtml).toContain("Suggested Match");
    expect(suggestedHtml).toContain("Link Project");
    expect(suggestedHtml).toContain("More actions for Suzuki Web Maintenance");

    const ignoredHtml = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinProjectDirectoryCard accountId="admin-1" connection={baseConnection} initialView="ignored" />
      </QueryClientProvider>,
    );
    expect(ignoredHtml).toContain("New Client Portal");
    expect(ignoredHtml).toContain("Restore");
  });

  it("paginates directory records with a default page size of 10", () => {
    const queryClient = new QueryClient();
    const externalProjects = Array.from({ length: 12 }, (_, idx) => ({
      workspace_id: "w1",
      external_project_id: 100 + idx,
      name: `External Project ${idx + 1}`,
      status: "in-progress",
      start_date: null,
      deadline: null,
      url: null,
      external_created_at: null,
      external_updated_at: null,
      is_ignored: false,
      ignored_at: null,
      is_unavailable: false,
      unavailable_at: null,
      last_synced_at: "2026-12-10T02:00:00Z",
    }));

    const summary = buildKlaarinProjectDirectorySummary({
      workspaceProjects: [],
      approvedLinks: [],
      externalProjects,
      taskCountsByPair: new Map(),
      timeEntryCountsByExtProject: new Map(),
      history: [],
      lastSyncedAt: "2026-12-10T02:00:00Z",
    });
    queryClient.setDefaultOptions({ queries: { initialData: summary } });

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinProjectDirectoryCard accountId="admin-1" connection={baseConnection} initialView="all" />
      </QueryClientProvider>,
    );
    expect(html).toContain("Showing 1–10 of 12 matching (12 total)");
    expect(html).toContain("Page 1 of 2");
    expect(html).toContain("External Project 10");
    expect(html).not.toContain("External Project 11");
  });
});
