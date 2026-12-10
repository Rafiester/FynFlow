import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { klaarinBadge, KlaarinConnectionCard, type useKlaarinConnection } from "./connection-card";
import { klaarinErrorMessage, type KlaarinConnectionSummary } from "./connection-model";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

type ConnectionState = ReturnType<typeof useKlaarinConnection>;

function makeState(
  summary: KlaarinConnectionSummary,
  overrides: Partial<Pick<ConnectionState, "projects" | "projectError">> = {},
): ConnectionState {
  return {
    query: { data: summary, isPending: false, isError: false, error: null, refetch: vi.fn() } as unknown as ConnectionState["query"],
    action: { isPending: false, isIdle: true, error: null, variables: undefined, mutate: vi.fn() } as unknown as ConnectionState["action"],
    projects: overrides.projects ?? null,
    projectError: overrides.projectError ?? null,
  };
}

const baseDetails = {
  workspaceId: "cmp0x0j9s0002x8r21uuynchk",
  workspaceName: "Floothink",
  accountName: "Rafi Ramadhan",
  workspaceRole: "admin",
  tools: ["get_connection_context", "list_projects"] as ("get_connection_context" | "list_projects")[],
  taskAccess: true,
  archivedTaskAccess: true,
  taskScopeGranted: true,
  refreshCapable: false,
  checkedAt: "2026-12-10T15:20:40.850Z",
  responseTimeMs: 2399,
};

describe("KlaarinConnectionCard UI states", () => {
  it("keeps Connected badge intact and renders inline Retry banner on project discovery failure", () => {
    const state = makeState(
      {
        details: baseDetails,
        expiresAt: "2026-12-10T16:19:55.827Z",
        refreshSupported: false,
        accessTokenExpired: false,
        checks: [{ at: "2026-12-10T15:20:40.850Z", error: null }],
        error: null,
      },
      { projectError: klaarinErrorMessage.response },
    );
    expect(klaarinBadge(state, true)).toEqual({ label: "Connected", variant: "success" });
    const html = renderToStaticMarkup(<KlaarinConnectionCard state={state} canConfigure />);
    expect(html).toContain("Connected");
    expect(html).toContain("Project discovery failed while the Klaarin connection remained active");
    expect(html).toContain(klaarinErrorMessage.response);
    expect(html).toContain(">Retry<");
    expect(html).toContain("Authorization expires");
    expect(html).toContain("Reconnect required after expiry");
  });

  it("shows Reauthorization Required when expired without refresh, and Auto-refresh enabled when supported", () => {
    const expiredLegacy = makeState({
      details: baseDetails,
      expiresAt: "2026-12-10T14:00:00.000Z",
      refreshSupported: false,
      accessTokenExpired: true,
      checks: [{ at: "2026-12-10T13:20:40.850Z", error: null }],
      error: "expired",
    });
    expect(klaarinBadge(expiredLegacy, true)).toEqual({ label: "Reauthorization Required", variant: "warning" });

    const autoRefresh = makeState({
      details: { ...baseDetails, refreshCapable: true },
      expiresAt: "2026-12-10T16:19:55.827Z",
      refreshSupported: true,
      accessTokenExpired: true,
      checks: [{ at: "2026-12-10T15:20:40.850Z", error: null }],
      error: null,
    });
    expect(klaarinBadge(autoRefresh, true)).toEqual({ label: "Connected", variant: "success" });
    const html = renderToStaticMarkup(<KlaarinConnectionCard state={autoRefresh} canConfigure />);
    expect(html).toContain("Access token expires");
    expect(html).toContain("Refreshes automatically on next request");
  });
});
