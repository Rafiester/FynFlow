import { describe, expect, it } from "vitest";
import {
  computeKlaarinWorkloadDashboard, resolveWorkloadPeriodBounds,
  type DashboardCalcInput,
} from "./klaarin-workload-dashboard";

function baseInput(overrides: Partial<DashboardCalcInput> = {}): DashboardCalcInput {
  return {
    mode: "monthly",
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    monthFrom: "2026-12-01",
    monthTo: "2026-12-31",
    cutoffDate: "2026-12-31",
    weekBucket: null,
    periodLabel: "2026-12",
    teamIdFilter: null,
    memberIdFilter: null,
    projectFilter: "all",
    monthlyTargetPct: 70,
    underallocatedThresholdPct: 50,
    workingDays: [1, 2, 3, 4, 5],
    klaarinConnected: true,
    teams: [
      {
        workspace_id: "ws-1", external_team_id: 10, name: "IT", parent_team_id: null,
        is_selected: true, external_created_at: null, external_updated_at: null, last_synced_at: "2026-12-10T10:00:00Z",
      },
      {
        workspace_id: "ws-1", external_team_id: 11, name: "Backend", parent_team_id: 10,
        is_selected: false, external_created_at: null, external_updated_at: null, last_synced_at: "2026-12-10T10:00:00Z",
      },
    ],
    members: [
      { external_user_id: "u1", display_name: "Dina", workspace_role: "member", is_active: true, last_synced_at: "2026-12-10T10:00:00Z" },
      { external_user_id: "u2", display_name: "Budi", workspace_role: "member", is_active: true, last_synced_at: "2026-12-10T10:00:00Z" },
    ],
    memberships: [
      { external_team_id: 10, external_user_id: "u1" },
      { external_team_id: 11, external_user_id: "u1" }, // multi-team membership -> must never duplicate u1 hours!
      { external_team_id: 11, external_user_id: "u2" },
    ],
    timeEntries: [],
    snapshots: [
      {
        external_user_id: "u1", display_name: "Dina", workspace_role: "member", period_mode: "monthly",
        period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 2,
        todo_hours: 0, in_progress_hours: 10, internal_review_hours: 0, client_review_hours: 0,
        completed_hours: 20, active_hours: 10, remaining_hours: 10, total_capacity_hours: 176,
        utilization_percentage: 40, unavailable_reason: null, working_hours_per_day: 8, working_days_per_month: 22,
        total_monthly_hours: 176, time_data_available: true, retrieved_at: "2026-12-10T10:00:00Z",
      },
      {
        external_user_id: "u2", display_name: "Budi", workspace_role: "member", period_mode: "monthly",
        period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 1,
        todo_hours: 0, in_progress_hours: 4, internal_review_hours: 0, client_review_hours: 0,
        completed_hours: 4, active_hours: 4, remaining_hours: 4, total_capacity_hours: 88,
        utilization_percentage: 20, unavailable_reason: null, working_hours_per_day: 8, working_days_per_month: 22,
        total_monthly_hours: 176, time_data_available: true, retrieved_at: "2026-12-10T10:00:00Z",
      },
    ],
    holidays: [],
    tasks: [],
    projectLinks: [{ project_id: "p-1", external_project_id: 8, external_project_name: "Core Web", localName: "Core Web", localCode: "CW" }],
    freshness: {
      lastTeamSyncAt: "2026-12-10T10:00:00Z",
      lastTimeSyncAt: "2026-12-10T10:00:00Z",
      lastWorkloadSyncAt: "2026-12-10T10:00:00Z",
      lastCalendarSyncAt: "2026-12-10T10:00:00Z",
      referenceNowMs: Date.parse("2026-12-10T10:00:00Z"),
    },
    ...overrides,
  };
}

describe("Phase 4B Klaarin workload dashboard calculations", () => {
  it("calculates exact full-month utilization, target hours, remaining target, attainment, and weighted team utilization", () => {
    // 176h * 70% = 123.2h target; 56h actual => 31.818% util, 67.2h remaining, attainment 45.45%
    const res = computeKlaarinWorkloadDashboard(baseInput({
      timeEntries: [
        {
          external_entry_id: 1, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T10:00:00Z", duration_seconds: 56 * 3600,
          is_running: false, task_is_archived: true,
        },
        // Duplicate entry ID -> must be ignored!
        {
          external_entry_id: 1, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T10:00:00Z", duration_seconds: 56 * 3600,
          is_running: false, task_is_archived: true,
        },
        // Running timer -> must NOT be counted in finalized hours!
        {
          external_entry_id: 2, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-02T02:00:00Z", end_at: null, duration_seconds: null,
          is_running: true, task_is_archived: false,
        },
        // u2 logs 88h / 88h capacity = 100% -> Target Achieved!
        {
          external_entry_id: 3, external_user_id: "u2", external_task_id: 101, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-03T02:00:00Z", end_at: "2026-12-03T10:00:00Z", duration_seconds: 88 * 3600,
          is_running: false, task_is_archived: false,
        },
      ],
    }));

    const u1 = res.members.find((m) => m.externalUserId === "u1")!;
    const u2 = res.members.find((m) => m.externalUserId === "u2")!;

    expect(u1.actualMonthHours).toBe(56);
    expect(u1.runningTimerCount).toBe(1);
    expect(u1.fullMonthTargetHours).toBeCloseTo(123.2, 5);
    expect(u1.fullMonthUtilizationPct).toBeCloseTo((56 / 176) * 100, 5);
    expect(u1.remainingHoursToTarget).toBeCloseTo(67.2, 5);
    expect(u1.targetAttainmentPct).toBeCloseTo((56 / 123.2) * 100, 5);
    expect(u1.progressStatus).toBe("Behind Target Pace");

    expect(u2.actualMonthHours).toBe(88);
    expect(u2.fullMonthUtilizationPct).toBeCloseTo(100, 5);
    expect(u2.remainingHoursToTarget).toBe(0);
    expect(u2.progressStatus).toBe("Target Achieved");

    // Weighted team utilization = (56 + 88) / (176 + 88) = 144 / 264 = 54.545% (NOT unweighted avg 65.9%!)
    expect(res.summary.teamActualUtilizationPct).toBeCloseTo((144 / 264) * 100, 5);
  });

  it("handles month-to-date expected pace, partial months, and insufficient remaining capacity accurately", () => {
    // 2026-12-10 WIB cutoff: Dec 1..10 Mon-Fri = 8 working days * 8h = 64h elapsed capacity
    // Expected through elapsed = 64 * 70% = 44.8h. Logging 45h -> On Track even though full month is 25.6%!
    const onTrackRes = computeKlaarinWorkloadDashboard(baseInput({
      cutoffDate: "2026-12-10",
      timeEntries: [
        {
          external_entry_id: 10, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-08T02:00:00Z", end_at: "2026-12-08T10:00:00Z", duration_seconds: 45 * 3600,
          is_running: false, task_is_archived: false,
        },
        // Dec 22 entry falls AFTER cutoff -> counts in full month, NOT in MTD cutoff!
        {
          external_entry_id: 11, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-22T02:00:00Z", end_at: "2026-12-22T04:00:00Z", duration_seconds: 2 * 3600,
          is_running: false, task_is_archived: false,
        },
      ],
    }));

    const u1 = onTrackRes.members.find((m) => m.externalUserId === "u1")!;
    expect(u1.elapsedMonthCapacityHours).toBe(64);
    expect(u1.expectedHoursThroughElapsed).toBeCloseTo(44.8, 5);
    expect(u1.actualMonthToCutoffHours).toBe(45);
    expect(u1.actualMonthHours).toBe(47);
    expect(u1.monthToDateUtilizationPct).toBeCloseTo((45 / 64) * 100, 5);
    expect(u1.progressStatus).toBe("On Track");
    expect(u1.remainingMonthCapacityHours).toBe(112); // 176 - 64
    expect(u1.risks.insufficientRemainingCapacity).toBe(false); // 76.2 rem <= 112 cap

    // Test insufficient remaining capacity when very little month capacity remains (Dec 29 cutoff -> 16h remaining)
    const lateRes = computeKlaarinWorkloadDashboard(baseInput({
      cutoffDate: "2026-12-29",
      timeEntries: [
        {
          external_entry_id: 12, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-02T02:00:00Z", end_at: "2026-12-02T10:00:00Z", duration_seconds: 50 * 3600,
          is_running: false, task_is_archived: false,
        },
      ],
    }));
    const lateU1 = lateRes.members.find((m) => m.externalUserId === "u1")!;
    expect(lateU1.risks.insufficientRemainingCapacity).toBe(true);
  });

  it("handles zero capacity (holiday/weekend), native leave without double deduction, and utilization above 100%", () => {
    // Daily mode on persisted holiday -> capacity 0, actual util null (Not Applicable), status Unavailable
    const holidayDaily = computeKlaarinWorkloadDashboard(baseInput({
      mode: "daily",
      periodFrom: "2026-12-25",
      periodTo: "2026-12-25",
      holidays: [{ holiday_date: "2026-12-25", name: "Christmas", external_holiday_id: "h1", last_synced_at: "2026-12-10T10:00:00Z" }],
      snapshots: [
        {
          ...baseInput().snapshots[0]!,
          period_mode: "daily", period_from: "2026-12-25", period_to: "2026-12-25",
          total_capacity_hours: 0, unavailable_reason: "holiday",
        },
      ],
    }));
    const u1Hol = holidayDaily.members.find((m) => m.externalUserId === "u1")!;
    expect(u1Hol.effectivePeriodCapacityHours).toBe(0);
    expect(u1Hol.actualPeriodUtilizationPct).toBeNull();
    expect(u1Hol.progressStatus).toBe("Unavailable");

    // Monthly native snapshot already deducted 1 day leave & 1 holiday -> must NOT deduct holiday again!
    const nativeWithLeave = computeKlaarinWorkloadDashboard(baseInput({
      holidays: [{ holiday_date: "2026-12-25", name: "Christmas", external_holiday_id: "h1", last_synced_at: "2026-12-10T10:00:00Z" }],
      snapshots: [
        {
          ...baseInput().snapshots[0]!,
          total_capacity_hours: 168, // native already subtracted holiday (Dec 25) + leave
          unavailable_reason: null,
        },
      ],
      timeEntries: [
        // >100% utilization (200h / 168h = 119.05%)
        {
          external_entry_id: 21, external_user_id: "u1", external_task_id: 100, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T10:00:00Z", duration_seconds: 200 * 3600,
          is_running: false, task_is_archived: false,
        },
      ],
    }));
    const u1Over = nativeWithLeave.members.find((m) => m.externalUserId === "u1")!;
    expect(u1Over.effectivePeriodCapacityHours).toBe(168);
    expect(u1Over.actualPeriodUtilizationPct).toBeCloseTo((200 / 168) * 100, 4);
    expect(u1Over.risks.highActualUtilization).toBe(true);
    expect(u1Over.progressStatus).toBe("Target Achieved");
  });

  it("distinguishes missing time data from confirmed zero hours, splits overnight WIB entries, and separates estimates", () => {
    // Missing time sync => Data Unavailable (null), NEVER misleading 0!
    const unsynced = computeKlaarinWorkloadDashboard(baseInput({
      freshness: {
        lastTeamSyncAt: "2026-12-10T10:00:00Z",
        lastTimeSyncAt: null,
        lastWorkloadSyncAt: "2026-12-10T10:00:00Z",
        lastCalendarSyncAt: null,
      },
      tasks: [
        {
          external_task_id: 77, external_project_id: 8, project_id: "p-1",
          payload: {
            assignee: { id: "u1" }, name: "Build dashboard", status: "in_progress",
            startDate: "2026-12-01", deadline: "2026-12-10",
            customEstimatedDays: "2", customEstimatedHours: null, customEstimatedMinutes: null,
          },
        },
      ],
    }));
    const unsyncedU1 = unsynced.members.find((m) => m.externalUserId === "u1")!;
    expect(unsyncedU1.actualPeriodHours).toBeNull();
    expect(unsyncedU1.progressStatus).toBe("Data Unavailable");
    // Estimated effort: 2 days * 8h/day = 16h counted ONCE for the period (not multiplied per day)
    expect(unsyncedU1.estimatedAssignedHours).toBe(16);

    // Overnight entry: 2026-12-07 22:00 WIB (15:00Z) to 2026-12-08 02:00 WIB (19:00Z) => 2h in W1 (Dec 1-7) + 2h in W2 (Dec 8-14)
    const w1Bounds = resolveWorkloadPeriodBounds({ mode: "weekly", from: "2026-12-01", week: 1, referenceTodayWib: "2026-12-10" });
    const w1Res = computeKlaarinWorkloadDashboard(baseInput({
      mode: "weekly",
      periodFrom: w1Bounds.periodFrom,
      periodTo: w1Bounds.periodTo,
      weekBucket: 1,
      timeEntries: [
        {
          external_entry_id: 30, external_user_id: "u1", external_task_id: 77, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-07T15:00:00.000Z", end_at: "2026-12-07T19:00:00.000Z", duration_seconds: 14400,
          is_running: false, task_is_archived: false,
        },
      ],
    }));
    expect(w1Res.members.find((m) => m.externalUserId === "u1")!.actualPeriodHours).toBe(2);
    expect(w1Res.members.find((m) => m.externalUserId === "u2")!.actualPeriodHours).toBe(0);
    expect(w1Res.members.find((m) => m.externalUserId === "u2")!.progressStatus).toBe("No Logged Activity");
  });

  it("uses member total capacity as denominator for project-filtered views and avoids false underutilization flags", () => {
    const filtered = computeKlaarinWorkloadDashboard(baseInput({
      projectFilter: "ext:8",
      timeEntries: [
        {
          external_entry_id: 40, external_user_id: "u1", external_task_id: 77, external_project_id: 8, project_id: "p-1",
          start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T10:00:00Z", duration_seconds: 22 * 3600,
          is_running: false, task_is_archived: false,
        },
        // Unmapped project entry excluded by filter ext:8, still tracked in coverage!
        {
          external_entry_id: 41, external_user_id: "u1", external_task_id: 88, external_project_id: 99, project_id: null,
          start_at: "2026-12-02T02:00:00Z", end_at: "2026-12-02T10:00:00Z", duration_seconds: 100 * 3600,
          is_running: false, task_is_archived: false,
        },
      ],
    }));
    const u1 = filtered.members.find((m) => m.externalUserId === "u1")!;
    expect(filtered.filters.isProjectFiltered).toBe(true);
    expect(u1.effectivePeriodCapacityHours).toBe(176); // member total capacity (NOT reduced!)
    expect(u1.actualPeriodHours).toBe(22);
    expect(u1.actualPeriodUtilizationPct).toBeCloseTo((22 / 176) * 100, 5); // 12.5% contribution
    expect(u1.risks.underallocated).toBe(false);
    expect(u1.risks.behindTargetPace).toBe(false);
  });
});
