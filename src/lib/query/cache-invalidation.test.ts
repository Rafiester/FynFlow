import type { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import {
  invalidateKlaarinOperationalQueries,
  invalidateWorkspaceDependentQueries,
} from "./cache-invalidation";

describe("query cache invalidation helpers", () => {
  it("invalidates workspace-dependent overview, workload, and directory prefixes", async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    const client = { invalidateQueries } as unknown as QueryClient;

    await invalidateWorkspaceDependentQueries(client);

    const keys = invalidateQueries.mock.calls.map((c) => c[0].queryKey);
    expect(keys).toEqual([
      ["overview-dashboard"],
      ["overview-dashboard-detail"],
      ["workload-dashboard"],
      ["workload-dashboard-drilldown"],
      ["klaarin-project-directory"],
    ]);
  });

  it("invalidates all Klaarin operational caches including tasks, workload overview, and automation", async () => {
    const invalidateQueries = vi.fn().mockResolvedValue(undefined);
    const client = { invalidateQueries } as unknown as QueryClient;

    await invalidateKlaarinOperationalQueries(client);

    const keys = invalidateQueries.mock.calls.map((c) => c[0].queryKey);
    expect(keys).toContainEqual(["overview-dashboard"]);
    expect(keys).toContainEqual(["workload-dashboard"]);
    expect(keys).toContainEqual(["klaarin-tasks"]);
    expect(keys).toContainEqual(["klaarin-workload-overview"]);
    expect(keys).toContainEqual(["klaarin-automation-overview"]);
  });
});
