import { describe, expect, it } from "vitest";
import {
  computeManagementOverview, determineProjectHealth,
  type OverviewCalculationInput,
} from "./management-overview";

function makeInput(overrides: Partial<OverviewCalculationInput> = {}): OverviewCalculationInput {
  return {
    projects: [
      { id: "p-active", code: "ACT", name: "Active Portal", status: "active", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" },
      { id: "p-hold", code: "HLD", name: "Legacy App", status: "on_hold", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" },
      { id: "p-unmapped", code: "UNM", name: "Manual Only Project", status: "active", is_archived: false, sync_start_date: null, last_updated_at: "2026-12-10T00:00:00Z" },
    ],
    lastTaskSyncAt: "2026-12-10T09:00:00Z",
    latestScheduledSyncStatus: "succeeded",
    requiresReauthorization: false,
    upcomingDays: 7,
    reviewStaleDays: 3,
    referenceTodayWib: "2026-12-10",
    workloadInput: {
      mode: "monthly",
      periodFrom: "2026-12-01",
      periodTo: "2026-12-31",
      monthFrom: "2026-12-01",
      monthTo: "2026-12-31",
      cutoffDate: "2026-12-10",
      weekBucket: null,
      periodLabel: "2026-12",
      teamIdFilter: null,
      memberIdFilter: null,
      projectFilter: "all",
      monthlyTargetPct: 70,
      underallocatedThresholdPct: 50,
      workingDays: [1, 2, 3, 4, 5],
      klaarinConnected: true,
      teams: [{ workspace_id: "w1", external_team_id: 10, name: "IT", parent_team_id: null, is_selected: true, external_created_at: null, external_updated_at: null, last_synced_at: "2026-12-10T09:00:00Z" }],
      members: [{ external_user_id: "u1", display_name: "Dina", workspace_role: "member", is_active: true, last_synced_at: "2026-12-10T09:00:00Z" }],
      memberships: [{ external_team_id: 10, external_user_id: "u1" }],
      timeEntries: [],
      snapshots: [{
        external_user_id: "u1", display_name: "Dina", workspace_role: "member", period_mode: "monthly",
        period_from: "2026-12-01", period_to: "2026-12-31", external_project_id: 0, task_count: 3,
        todo_hours: 0, in_progress_hours: 8, internal_review_hours: 0, client_review_hours: 0, completed_hours: 8,
        active_hours: 8, remaining_hours: 8, total_capacity_hours: 176, utilization_percentage: 20,
        unavailable_reason: null, working_hours_per_day: 8, working_days_per_month: 22, total_monthly_hours: 176,
        time_data_available: true, retrieved_at: "2026-12-10T09:00:00Z",
      }],
      holidays: [],
      tasks: [],
      projectLinks: [{ project_id: "p-active", external_project_id: 8, external_project_name: "Active Portal", localName: "Active Portal", localCode: "ACT" }],
      freshness: {
        lastTeamSyncAt: "2026-12-10T09:00:00Z",
        lastTimeSyncAt: "2026-12-10T09:00:00Z",
        lastWorkloadSyncAt: "2026-12-10T09:00:00Z",
        lastCalendarSyncAt: "2026-12-10T09:00:00Z",
        referenceNowMs: Date.parse("2026-12-10T12:00:00Z"),
      },
    },
    ...overrides,
  };
}

describe("Phase 6A deterministic Project Health & Management Overview", () => {
  it("enforces deterministic project health precedence and refuses to mark 0-task unmapped projects On Track", () => {
    expect(determineProjectHealth({
      nativeStatus: "on_hold", isArchived: false, isMapped: true, projectDeadline: null,
      todayWib: "2026-12-10", eligibleTotalTasks: 10, completedTasks: 0, overdueTasks: 5,
      criticalOverdueTasks: 2, blockedTasks: 2, staleReviewTasks: 1, upcomingDeadlines: 0,
      hasFreshTaskSync: true, lastTaskSyncAt: "2026-12-10T09:00:00Z",
    }).health).toBe("On Hold");

    expect(determineProjectHealth({
      nativeStatus: "active", isArchived: false, isMapped: false, projectDeadline: null,
      todayWib: "2026-12-10", eligibleTotalTasks: 0, completedTasks: 0, overdueTasks: 0,
      criticalOverdueTasks: 0, blockedTasks: 0, staleReviewTasks: 0, upcomingDeadlines: 0,
      hasFreshTaskSync: false, lastTaskSyncAt: null,
    }).health).toBe("Data Unavailable");

    // Low completion (20%) with zero overdue/blocked/stale must remain On Track
    expect(determineProjectHealth({
      nativeStatus: "active", isArchived: false, isMapped: true, projectDeadline: null,
      todayWib: "2026-12-10", eligibleTotalTasks: 10, completedTasks: 2, overdueTasks: 0,
      criticalOverdueTasks: 0, blockedTasks: 0, staleReviewTasks: 0, upcomingDeadlines: 0,
      hasFreshTaskSync: true, lastTaskSyncAt: "2026-12-10T09:00:00Z",
    }).health).toBe("On Track");

    // 1 critical overdue >=8d => At Risk
    expect(determineProjectHealth({
      nativeStatus: "active", isArchived: false, isMapped: true, projectDeadline: null,
      todayWib: "2026-12-10", eligibleTotalTasks: 5, completedTasks: 1, overdueTasks: 1,
      criticalOverdueTasks: 1, blockedTasks: 0, staleReviewTasks: 0, upcomingDeadlines: 0,
      hasFreshTaskSync: true, lastTaskSyncAt: "2026-12-10T09:00:00Z",
    }).health).toBe("At Risk");
  });

  it("handles task completion denominators, Asia/Jakarta today deadline vs overdue, and review stale activity", () => {
    const base = makeInput();
    const res = computeManagementOverview(makeInput({
      workloadInput: {
        ...base.workloadInput,
        tasks: [
          // Completed archived task -> counted in numerator & denominator
          {
            external_task_id: 1, external_project_id: 8, project_id: "p-active",
            payload: { assignee: { id: "u1" }, name: "Done archived", status: "completed", archived: true, deadline: "2026-12-01", updatedAt: "2026-12-01T10:00:00Z" },
          },
          // Duplicate external_task_id -> deduplicated!
          {
            external_task_id: 1, external_project_id: 8, project_id: "p-active",
            payload: { assignee: { id: "u1" }, name: "Done archived", status: "completed", archived: true, deadline: "2026-12-01", updatedAt: "2026-12-01T10:00:00Z" },
          },
          // Cancelled -> excluded from eligibleTotalTasks
          {
            external_task_id: 2, external_project_id: 8, project_id: "p-active",
            payload: { assignee: { id: "u1" }, name: "Dropped", status: "cancelled", deadline: "2026-12-01", updatedAt: "2026-12-01T10:00:00Z" },
          },
          // Deadline TODAY (2026-12-10) -> Due Today (Upcoming), NOT overdue!
          {
            external_task_id: 3, external_project_id: 8, project_id: "p-active",
            payload: { assignee: { id: "u1" }, name: "Due today", status: "in_progress", deadline: "2026-12-10", updatedAt: "2026-12-10T02:00:00Z" },
          },
          // Overdue by 9 days + internal_review stale since Dec 1 -> Critically overdue & stale review!
          {
            external_task_id: 4, external_project_id: 8, project_id: "p-active",
            payload: { assignee: { id: "u1" }, name: "Blocked API review", status: "internal_review", deadline: "2026-12-01", updatedAt: "2026-12-05T02:00:00Z" },
          },
          // Unfinished missing deadline -> NOT counted as overdue
          {
            external_task_id: 5, external_project_id: 8, project_id: "p-active",
            payload: { assignee: { id: "u1" }, name: "No deadline task", status: "todo", deadline: null, updatedAt: "2026-12-09T02:00:00Z" },
          },
        ],
      },
    }));

    const activeProj = res.projects.find((p) => p.projectId === "p-active")!;
    expect(activeProj.eligibleTotalTasks).toBe(4); // #1 (deduped), #3, #4, #5; #2 excluded
    expect(activeProj.completedTasks).toBe(1);
    expect(activeProj.excludedTasks).toBe(1);
    expect(activeProj.taskCompletionPct).toBeCloseTo(25, 5);
    expect(activeProj.overdueTasks).toBe(1);
    expect(activeProj.criticalOverdueTasks).toBe(1);
    expect(activeProj.upcomingDeadlines).toBe(1); // #3 due today
    expect(activeProj.missingDeadlines).toBe(1); // #5
    expect(activeProj.staleReviewTasks).toBe(1); // #4 (5d since update)
    expect(activeProj.health).toBe("At Risk");

    expect(res.overdueTasks).toHaveLength(1);
    expect(res.overdueTasks[0]).toMatchObject({ externalTaskId: 4, overdueDays: 9, overdueSeverity: "Critically overdue" });
    expect(res.upcomingDeadlines).toHaveLength(1);
    expect(res.upcomingDeadlines[0]).toMatchObject({ externalTaskId: 3, remainingDays: 0 });
    expect(res.reviewBottlenecks[0]).toMatchObject({ externalTaskId: 4, daysSinceLastUpdate: 5 });
    expect(res.attentionItems.some((item) => item.entityType === "project" && item.severity === "high")).toBe(true);
    expect(res.freshness.hasHistoricalProjectSnapshots).toBe(false);
  });

  it("groups unmapped external project hours distinctly and computes share of team hours without double-counting", () => {
    const base = makeInput();
    const res = computeManagementOverview(makeInput({
      projectDetailId: "local:p-active",
      workloadInput: {
        ...base.workloadInput,
        memberships: [
          { external_team_id: 10, external_user_id: "u1" },
          { external_team_id: 11, external_user_id: "u1" },
        ],
        timeEntries: [
          {
            external_entry_id: 100, external_user_id: "u1", external_task_id: 1, external_project_id: 8, project_id: "p-active",
            start_at: "2026-12-01T02:00:00Z", end_at: "2026-12-01T10:00:00Z", duration_seconds: 28_800,
            is_running: false, task_is_archived: false,
          },
          {
            external_entry_id: 101, external_user_id: "u1", external_task_id: 99, external_project_id: 77, project_id: null,
            start_at: "2026-12-02T02:00:00Z", end_at: "2026-12-02T04:00:00Z", duration_seconds: 7_200,
            is_running: false, task_is_archived: false,
          },
        ],
      },
    }));

    expect(res.projectHours.map((p) => ({ name: p.projectName, hours: p.actualHours, share: p.shareOfTeamHoursPct, mapped: p.isMapped }))).toEqual([
      { name: "Active Portal", hours: 8, share: 80, mapped: true },
      { name: "Unmapped Klaarin Project #77", hours: 2, share: 20, mapped: false },
    ]);
    expect(res.projectDetail?.project.projectId).toBe("p-active");
    expect(res.projectDetail?.hasAuthoritativeTransitionHistory).toBe(false);
    expect(res.projectDetail?.memberContributions[0]).toMatchObject({ externalUserId: "u1", actualHours: 8 });
  });
});
