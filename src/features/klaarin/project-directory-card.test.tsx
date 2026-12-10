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

describe("KlaarinProjectDirectoryCard UI states", () => {
  it("renders summary metrics, source classifications, suggested matches, and mapping actions cleanly", () => {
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

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinProjectDirectoryCard
          accountId="admin-1"
          connection={{
            details: {
              workspaceId: "w1",
              workspaceName: "Floothink",
              accountName: "Rafi",
              workspaceRole: "admin",
              tools: ["get_connection_context", "list_projects"],
              refreshCapable: true,
              checkedAt: "2026-12-10T02:00:00Z",
              responseTimeMs: 120,
            },
            expiresAt: "2026-12-10T03:00:00Z",
            checks: [{ at: "2026-12-10T02:00:00Z", error: null }],
            error: null,
          }}
        />
      </QueryClientProvider>,
    );

    expect(html).toContain("Projects Directory &amp; Mapping");
    expect(html).toContain("Sync Projects");
    expect(html).toContain("IntraCopenta");
    expect(html).toContain("Manual + Klaarin");
    expect(html).toContain("Hidden from Timeline");
    expect(html).toContain("Suzuki Web Maintenance");
    expect(html).toContain("Suggested Match");
    expect(html).toContain("Review match");
    expect(html).toContain("Register new");
    expect(html).toContain("Change mapping");
    expect(html).toContain("Unlink");
    expect(html).toContain("New Client Portal");
    expect(html).toContain("Restore");
  });
});
