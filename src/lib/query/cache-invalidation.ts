import type { QueryClient } from "@tanstack/react-query";

/**
 * Targeted cache invalidation helpers keyed cleanly by TanStack Query prefix
 * so navigation stays instant while mutations propagate immediately.
 */
export async function invalidateWorkspaceDependentQueries(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["overview-dashboard"] }),
    queryClient.invalidateQueries({ queryKey: ["overview-dashboard-detail"] }),
    queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] }),
    queryClient.invalidateQueries({ queryKey: ["workload-dashboard-drilldown"] }),
    queryClient.invalidateQueries({ queryKey: ["klaarin-project-directory"] }),
  ]);
}

export async function invalidateKlaarinOperationalQueries(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ["overview-dashboard"] }),
    queryClient.invalidateQueries({ queryKey: ["overview-dashboard-detail"] }),
    queryClient.invalidateQueries({ queryKey: ["workload-dashboard"] }),
    queryClient.invalidateQueries({ queryKey: ["workload-dashboard-drilldown"] }),
    queryClient.invalidateQueries({ queryKey: ["klaarin-project-directory"] }),
    queryClient.invalidateQueries({ queryKey: ["klaarin-tasks"] }),
    queryClient.invalidateQueries({ queryKey: ["klaarin-workload-overview"] }),
    queryClient.invalidateQueries({ queryKey: ["klaarin-automation-overview"] }),
  ]);
}
