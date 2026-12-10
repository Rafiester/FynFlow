import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { evaluateAutomationReadiness, type KlaarinAutomationOverview } from "./schedule-model";
import { KlaarinScheduledSyncCard } from "./scheduled-sync-card";

describe("Automation runtime readiness evaluation & UI states", () => {
  it("never reports Enabled when pg_cron is inactive or secrets/Vault are pending", () => {
    const missingSetup = evaluateAutomationReadiness({
      dailyAutoSyncEnabled: true,
      migrationApplied: true,
      cronSecretConfigured: false,
      vaultConfigured: false,
      vaultUrlConfigured: false,
      vaultSecretConfigured: false,
      jobActive: false,
      klaarinConnected: true,
    });
    expect(missingSetup.effectiveStatus).toBe("setup_required");
    expect(missingSetup.label).toBe("Setup Required");
    expect(missingSetup.mandatoryConfigReady).toBe(false);
    expect(missingSetup.manualSyncReady).toBe(true);
    expect(missingSetup.nextScheduledWindowGuaranteed).toBe(false);

    const inactiveJobWithSecrets = evaluateAutomationReadiness({
      dailyAutoSyncEnabled: true,
      migrationApplied: true,
      cronSecretConfigured: true,
      vaultConfigured: true,
      jobActive: false,
      klaarinConnected: true,
    });
    expect(inactiveJobWithSecrets.effectiveStatus).toBe("setup_required");

    const pausedByAdmin = evaluateAutomationReadiness({
      dailyAutoSyncEnabled: false,
      migrationApplied: true,
      cronSecretConfigured: true,
      vaultConfigured: true,
      jobActive: false,
      klaarinConnected: true,
    });
    expect(pausedByAdmin.effectiveStatus).toBe("disabled");
    expect(pausedByAdmin.label).toBe("Disabled");

    expect(
      evaluateAutomationReadiness({
        dailyAutoSyncEnabled: true,
        migrationApplied: false,
        cronSecretConfigured: true,
        vaultConfigured: true,
        jobActive: false,
        klaarinConnected: true,
      }).effectiveStatus,
    ).toBe("status_unavailable");

    expect(
      evaluateAutomationReadiness({
        dailyAutoSyncEnabled: true,
        migrationApplied: true,
        cronSecretConfigured: true,
        vaultConfigured: true,
        jobActive: true,
        klaarinConnected: false,
      }).effectiveStatus,
    ).toBe("reauth_required");

    expect(
      evaluateAutomationReadiness({
        dailyAutoSyncEnabled: true,
        migrationApplied: true,
        cronSecretConfigured: true,
        vaultConfigured: true,
        jobActive: true,
        klaarinConnected: true,
        latestRunStatus: "partial",
      }).effectiveStatus,
    ).toBe("degraded");

    expect(
      evaluateAutomationReadiness({
        dailyAutoSyncEnabled: true,
        migrationApplied: true,
        cronSecretConfigured: true,
        vaultConfigured: true,
        jobActive: true,
        klaarinConnected: true,
        latestRunStatus: "running",
      }).effectiveStatus,
    ).toBe("running");

    const active = evaluateAutomationReadiness({
      dailyAutoSyncEnabled: true,
      migrationApplied: true,
      cronSecretConfigured: true,
      vaultConfigured: true,
      jobActive: true,
      klaarinConnected: true,
      latestRunStatus: "succeeded",
    });
    expect(active.effectiveStatus).toBe("enabled");
    expect(active.nextScheduledWindowGuaranteed).toBe(true);
  });

  it("renders Setup Required, inactive cron status, manual sync availability, and zero secret exposure", () => {
    const queryClient = new QueryClient();
    const fixture: KlaarinAutomationOverview = {
      dailyAutoSyncEnabled: true,
      schedule: {
        jobName: "klaarin-daily-sync",
        cronUtc: "0 2 * * *",
        localTimeWib: "09:00",
        timezone: "Asia/Jakarta",
        nextRunAt: "2026-12-12T02:00:00Z",
        dbTimezone: "UTC",
        jobActive: false,
        migrationApplied: true,
        cronSecretConfigured: false,
        vaultConfigured: false,
        vaultUrlConfigured: false,
        vaultSecretConfigured: false,
      },
      freshness: {
        klaarinConnected: true,
        refreshSupported: true,
        overallStatus: "missing",
        domains: [],
      },
      runs: [],
      cronRuns: [],
      httpResponses: [],
    };
    queryClient.setDefaultOptions({ queries: { initialData: fixture } });

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <KlaarinScheduledSyncCard
          accountId="admin-1"
          connection={{
            details: {
              workspaceId: "w1",
              workspaceName: "Floothink",
              accountName: "Rafi",
              workspaceRole: "admin",
              tools: ["get_connection_context"],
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

    expect(html).toContain("Setup Required");
    expect(html).toContain("Inactive");
    expect(html).toContain("Not scheduled (cron inactive)");
    expect(html).toContain("Manual synchronization remains available");
    expect(html).toContain("Run Full Sync Now");
    expect(html).toContain("Secret values are never exposed");
  });
});
