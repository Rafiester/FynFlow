import { describe, expect, it } from "vitest";
import {
  aggregatePeriodTimeEntries, allocateTimeEntrySecondsByJakartaDay, resolveDescendantTeamIds,
  resolveMonthTargetBaseline, splitJakartaDateRange, toJakartaUtcRange,
} from "./klaarin-workload";

describe("Phase 4A Klaarin pure workload & WIB date helpers", () => {
  it("converts Asia/Jakarta inclusive dates to exact UTC bounds and chunks ranges cleanly", () => {
    expect(toJakartaUtcRange("2026-12-01", "2026-12-01")).toEqual({
      startIso: "2026-11-30T17:00:00.000Z",
      endIso: "2026-12-01T16:59:59.999Z",
    });
    expect(splitJakartaDateRange("2026-12-01", "2026-12-16", 7)).toEqual([
      { from: "2026-12-01", to: "2026-12-07" },
      { from: "2026-12-08", to: "2026-12-14" },
      { from: "2026-12-15", to: "2026-12-16" },
    ]);
  });

  it("resolves nested parent/child team hierarchies without infinite loops", () => {
    const teams = [
      { external_team_id: 10, parent_team_id: null },
      { external_team_id: 11, parent_team_id: 10 },
      { external_team_id: 12, parent_team_id: 11 },
      { external_team_id: 20, parent_team_id: null },
    ];
    expect(resolveDescendantTeamIds(teams, [10])).toEqual([10, 11, 12]);
  });

  it("splits midnight-crossing time entries accurately in Asia/Jakarta and excludes running timers", () => {
    // 2026-12-01 22:00 WIB (= 15:00Z) -> 2026-12-02 02:00 WIB (= 19:00Z) => 2h on Dec 1 + 2h on Dec 2
    const crossMidnight = allocateTimeEntrySecondsByJakartaDay({
      startAt: "2026-12-01T15:00:00.000Z",
      endAt: "2026-12-01T19:00:00.000Z",
      durationSeconds: 14400,
      isRunning: false,
    });
    expect([...crossMidnight.entries()]).toEqual([
      ["2026-12-01", 7200],
      ["2026-12-02", 7200],
    ]);

    const agg = aggregatePeriodTimeEntries(
      [
        {
          startAt: "2026-12-07T16:00:00.000Z", // 23:00 WIB Dec 7 (W1) -> 01:00 WIB Dec 8 (W2)
          endAt: "2026-12-07T18:00:00.000Z",
          durationSeconds: 7200,
          isRunning: false,
        },
        {
          startAt: "2026-12-09T03:00:00.000Z",
          endAt: null,
          durationSeconds: null,
          isRunning: true,
        },
      ],
      2026,
      12,
    );
    expect(agg.totalFinalizedSeconds).toBe(7200);
    expect(agg.runningTimerCount).toBe(1);
    expect(agg.weeklySeconds).toEqual({ 1: 3600, 2: 3600, 3: 0, 4: 0 });
  });

  it("preserves null when only missing/running entries exist and prepares separate 70% monthly target metrics", () => {
    const emptyAgg = aggregatePeriodTimeEntries(
      [{ startAt: "2026-12-09T03:00:00.000Z", endAt: null, durationSeconds: null, isRunning: false }],
      2026,
      12,
    );
    expect(emptyAgg.totalFinalizedSeconds).toBeNull();

    const baseline = resolveMonthTargetBaseline({
      monthlyCapacityHours: 140,
      elapsedCapacityHours: 70,
      actualLoggedHours: 56,
      estimatedHours: 112,
    });
    expect(baseline).toEqual({
      targetPct: 70,
      fullMonthTargetHours: 98,
      monthToDateExpectedHours: 49,
      actualUtilizationPct: 40,
      estimatedUtilizationPct: 80,
      remainingActualHoursToTarget: 42,
    });
  });
});
