import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOUBLE_CLICK_DISAMBIGUATION_MS,
  createClickDisambiguator,
  resolveEffectivePopupMode,
  resolveViewModeCommentHtml,
} from "./timeline-cell-interaction";
import type { TimelineCell } from "@/types/domain";

function makeMockCell(overrides: Partial<TimelineCell> = {}): TimelineCell {
  return {
    cellKey: "proj_1:row_1:2026:4:1",
    projectId: "proj_1",
    rowId: "row_1",
    year: 2026,
    month: 4,
    week: 1,
    startDate: "2026-04-01",
    endDate: "2026-04-07",
    dateRangeLabel: "1–7 Apr 2026",
    syncedCount: 0,
    historicalCount: 0,
    manualCount: 0,
    plannedCount: 0,
    baseCount: 0,
    finalCount: 0,
    hasManualOverride: false,
    overrideReason: "",
    manualComment: "",
    commentJson: null,
    commentHtml: null,
    hasCommentOverride: false,
    hasNewerSourceTasks: false,
    cellColor: null,
    hasComment: false,
    hasDetails: false,
    isLocked: false,
    sources: [],
    isMixedSource: false,
    visualTone: "empty",
    generatedComments: [],
    linkedTasks: [],
    entries: [],
    lastUpdatedAt: null,
    ...overrides,
  };
}

describe("timeline-cell-interaction", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens View Mode on single pointer click after disambiguation delay", () => {
    const disambiguator = createClickDisambiguator();
    const onView = vi.fn();
    const onEdit = vi.fn();

    disambiguator.handleClick({ detail: 1, shiftKey: false }, { onView, onEdit });
    expect(onView).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DOUBLE_CLICK_DISAMBIGUATION_MS);
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("opens Edit Mode on double click without flashing View Mode", () => {
    const disambiguator = createClickDisambiguator();
    const onView = vi.fn();
    const onEdit = vi.fn();

    disambiguator.handleClick({ detail: 1, shiftKey: false }, { onView, onEdit });
    vi.advanceTimersByTime(80);
    disambiguator.handleClick({ detail: 2, shiftKey: false }, { onView, onEdit });
    disambiguator.handleDoubleClick(onEdit);

    vi.advanceTimersByTime(DOUBLE_CLICK_DISAMBIGUATION_MS * 2);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onView).not.toHaveBeenCalled();
  });

  it("triggers View Mode immediately with 0 delay for keyboard Enter (detail === 0)", () => {
    const disambiguator = createClickDisambiguator();
    const onView = vi.fn();
    const onEdit = vi.fn();

    disambiguator.handleClick({ detail: 0, shiftKey: false }, { onView, onEdit });
    expect(onView).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it("cancels pending click timers cleanly on cancel()", () => {
    const disambiguator = createClickDisambiguator();
    const onView = vi.fn();
    const onEdit = vi.fn();

    disambiguator.handleClick({ detail: 1, shiftKey: false }, { onView, onEdit });
    disambiguator.cancel();
    vi.advanceTimersByTime(DOUBLE_CLICK_DISAMBIGUATION_MS * 2);

    expect(onView).not.toHaveBeenCalled();
  });

  it("enforces read-only authorization against edit mode", () => {
    expect(resolveEffectivePopupMode("edit", false)).toBe("view");
    expect(resolveEffectivePopupMode("view", false)).toBe("view");
    expect(resolveEffectivePopupMode("edit", true)).toBe("edit");
  });

  it("renders View Mode empty state, comment-only rich HTML, and color-only cells safely", () => {
    const emptyColorOnlyCell = makeMockCell({
      cellColor: "#BAF3DB",
      hasComment: false,
      hasDetails: true,
    });
    expect(resolveViewModeCommentHtml(emptyColorOnlyCell)).toBe("");

    const commentOnlyCell = makeMockCell({
      hasComment: true,
      hasCommentOverride: true,
      manualComment: "Shipped auth fix",
      commentHtml:
        '<p><strong>Shipped</strong> auth fix</p><ul><li>Verified RLS</li></ul><script>alert(1)</script>',
    });
    const html = resolveViewModeCommentHtml(commentOnlyCell);
    expect(html).toContain("<strong>Shipped</strong>");
    expect(html).toContain("<ul><li>Verified RLS</li></ul>");
    expect(html).not.toContain("<script>");

    const plainSourceCell = makeMockCell({
      hasComment: true,
      generatedComments: ["1. Task A & <check>"],
    });
    expect(resolveViewModeCommentHtml(plainSourceCell)).toBe(
      "<p>1. Task A &amp; &lt;check&gt;</p>",
    );
  });
});
