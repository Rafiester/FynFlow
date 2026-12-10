import type ExcelJS from "exceljs";
import type {
  ActivityStatusMaster,
  CellVisualTone,
  Project,
  TimelineCell,
  TimelineRow,
  WeekBucketNumber,
} from "@/types/domain";
import type { TimelineIndex } from "@/lib/calculations/timeline";
import { makeCellKey } from "@/lib/calculations/timeline";
import type { MonthDescriptor } from "@/lib/utils/date";
import { formatTimestampJakarta } from "@/lib/utils/date";
import {
  DEFAULT_ACTIVITY_STATUSES,
  deriveStatusPalette,
} from "@/lib/utils/status-colors";
import {
  NO_COLOR_OVERRIDE,
  resolveEffectiveCellFillHex,
  resolveTimelineDisplayColor,
} from "@/lib/utils/timeline-colors";
import {
  type HeatmapLevel,
  type ProjectWorkloadSummary,
  getHeatmapLevel,
} from "@/lib/calculations/project-workload";
import {
  formatCellCommentPlainText,
  formatMonthlyCellCommentPlainText,
  getActivityRowNotesPlainText,
} from "@/features/excel/timeline-comment-formatter";

export interface ExportMasterTimelineParams {
  projects: Project[];
  rowsByProject: Map<string, TimelineRow[]>;
  months: MonthDescriptor[];
  timelineIndex: TimelineIndex;
  viewMode: "weekly" | "monthly";
  statuses?: ActivityStatusMaster[];
  workloadSummary?: ProjectWorkloadSummary;
  generatedAt?: Date;
}

const WEEKS: WeekBucketNumber[] = [1, 2, 3, 4];
const FONT_FAMILY = "Calibri";

const COLORS = {
  white: "FFFFFFFF",
  darkText: "FF18181B",
  mutedText: "FF52525B",
  subtleText: "FF71717A",
  border: "FFD4D4D8",
  borderStrong: "FFA1A1AA",
  headerBg: "FFF4F4F5",
  subHeaderBg: "FFFAFAFA",
  projectBg: "FFF4F4F5",
  subtotalBg: "FFF4F4F5",
  portfolioBg: "FF18181B",
  altRowBg: "FFFAFAFA",
  // Subtle timeline semantic fills
  syncedBg: "FFDCFCE7",
  syncedText: "FF166534",
  plannedBg: "FFDBEAFE",
  plannedText: "FF1E40AF",
  overrideBg: "FFFEF3C7",
  overrideText: "FF92400E",
  historicalBg: "FFF4F4F5",
  historicalText: "FF3F3F46",
} as const;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: COLORS.border } },
  bottom: { style: "thin", color: { argb: COLORS.border } },
  left: { style: "thin", color: { argb: COLORS.border } },
  right: { style: "thin", color: { argb: COLORS.border } },
};

function getDisplayProjectName(project: Project): string {
  const prefix = `${project.code} — `;
  return project.name.startsWith(prefix)
    ? project.name.slice(prefix.length)
    : project.name;
}

/**
 * Converts a 1-based Excel column index (1 -> A, 27 -> AA) to its column letter.
 */
export function columnNumberToLetter(col: number): string {
  let letter = "";
  let n = col;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

function getMonthShortName(year: number, month: number): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 15)));
}

function getMonthLongName(year: number, month: number): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 15)));
}

export function buildExportPeriodLabel(months: MonthDescriptor[]): string {
  if (months.length === 0) return "No Period Selected";
  const first = months[0]!;
  const last = months[months.length - 1]!;
  if (months.length === 1) return first.label;
  if (
    months.length === 12 &&
    first.month === 1 &&
    last.month === 12 &&
    first.year === last.year
  ) {
    return `Full Year ${first.year}`;
  }
  return `${first.shortLabel} – ${last.shortLabel}`;
}

export function buildExportFilename(
  months: MonthDescriptor[],
  viewMode: "weekly" | "monthly"
): string {
  const modeLabel =
    viewMode === "weekly" ? "Weekly_Timeline" : "Monthly_Timeline";

  if (months.length === 0) {
    return `FynFlow_${modeLabel}.xlsx`;
  }

  const first = months[0]!;
  const last = months[months.length - 1]!;

  if (months.length === 1) {
    const short = getMonthShortName(first.year, first.month);
    return `FynFlow_${modeLabel}_${short}_${first.year}.xlsx`;
  }

  if (
    months.length === 12 &&
    first.month === 1 &&
    last.month === 12 &&
    first.year === last.year
  ) {
    return `FynFlow_${modeLabel}_${first.year}.xlsx`;
  }

  const startShort = getMonthShortName(first.year, first.month);
  const endShort = getMonthShortName(last.year, last.month);
  return `FynFlow_${modeLabel}_${startShort}_${first.year}-${endShort}_${last.year}.xlsx`;
}

function getActivityStatusStyle(
  statusId: string | null | undefined,
  statusesById: Map<string, ActivityStatusMaster>
): { value: string | null; bg: string; text: string } {
  if (!statusId) {
    return { value: null, bg: COLORS.white, text: COLORS.subtleText };
  }
  const status = statusesById.get(statusId);
  if (!status) {
    return { value: null, bg: COLORS.white, text: COLORS.subtleText };
  }
  const palette = deriveStatusPalette(status.colorHex);
  return {
    value: status.name,
    bg: palette.excelBgArgb,
    text: palette.excelTextArgb,
  };
}

function getSummaryHeatmapStyle(level: HeatmapLevel): {
  bg: string;
  text: string;
} {
  switch (level) {
    case 1:
      return { bg: "FFF0FDF4", text: "FF166534" };
    case 2:
      return { bg: "FFDCFCE7", text: "FF166534" };
    case 3:
      return { bg: "FFBBF7D0", text: "FF14532D" };
    case 4:
      return { bg: "FF86EFAC", text: "FF14532D" };
    default:
      return { bg: COLORS.white, text: COLORS.subtleText };
  }
}

function getToneStyle(tone: CellVisualTone): { bg: string; text: string } {
  switch (tone) {
    case "override":
      return { bg: COLORS.overrideBg, text: COLORS.overrideText };
    case "planned":
      return { bg: COLORS.plannedBg, text: COLORS.plannedText };
    case "historical":
      return { bg: COLORS.historicalBg, text: COLORS.historicalText };
    case "synced":
      return { bg: COLORS.syncedBg, text: COLORS.syncedText };
    default:
      return { bg: COLORS.white, text: COLORS.darkText };
  }
}

function resolveMonthlyDominantTone(cells: TimelineCell[]): CellVisualTone {
  let hasOverride = false;
  let hasSynced = false;
  let hasPlanned = false;
  let hasHistorical = false;
  let total = 0;

  for (const c of cells) {
    total += c.finalCount;
    if (c.hasManualOverride) hasOverride = true;
    else if (c.visualTone === "synced") hasSynced = true;
    else if (c.visualTone === "planned") hasPlanned = true;
    else if (c.visualTone === "historical") hasHistorical = true;
  }

  if (hasOverride) return "override";
  if (total <= 0) return "empty";
  if (hasSynced) return "synced";
  if (hasPlanned) return "planned";
  if (hasHistorical) return "historical";
  return "empty";
}

function estimateWrappedRowHeight(
  text: string,
  columnWidthChars: number,
  minHeight = 22,
  lineHeight = 14
): number {
  if (!text) return minHeight;
  const effectiveChars = Math.max(12, Math.floor(columnWidthChars * 0.9));
  const lines = text.split("\n");
  let visualLines = 0;
  for (const line of lines) {
    visualLines += Math.max(1, Math.ceil(line.length / effectiveChars));
  }
  return Math.max(minHeight, Math.min(260, visualLines * lineHeight + 8));
}

function buildSumOfDiscreteRowsFormula(
  colLetter: string,
  rowNumbers: number[]
): string {
  if (rowNumbers.length === 0) return "0";
  if (rowNumbers.length <= 200) {
    return `SUM(${rowNumbers.map((r) => `${colLetter}${r}`).join(",")})`;
  }
  return rowNumbers.map((r) => `${colLetter}${r}`).join("+");
}

/**
 * Generates an ExcelJS Workbook containing:
 * 1. "Master Timeline" — executive-formatted grid matching the active FynFlow view,
 *    with native Excel SUM formulas, subtle semantic fills, and traditional Excel cell notes.
 * 2. "Activity Details" — structured flat table with wrapped plain-text comments,
 *    auto-filter, and frozen header row.
 */
export async function buildMasterTimelineWorkbook(
  params: ExportMasterTimelineParams
): Promise<ExcelJS.Workbook> {
  const ExcelJSModule = await import("exceljs");
  const Excel = ExcelJSModule.default ?? ExcelJSModule;

  const {
    projects,
    rowsByProject,
    months,
    timelineIndex,
    viewMode,
    statuses = DEFAULT_ACTIVITY_STATUSES,
    workloadSummary,
    generatedAt = new Date(),
  } = params;

  const statusesById = new Map(statuses.map((s) => [s.id, s]));

  const workbook = new Excel.Workbook();
  workbook.creator = "FynFlow";
  workbook.lastModifiedBy = "FynFlow";
  workbook.created = generatedAt;
  workbook.modified = generatedAt;
  workbook.calcProperties = { fullCalcOnLoad: true };

  // =========================================================================
  // Worksheet 1: Master Timeline
  // =========================================================================
  const timelineSheet = workbook.addWorksheet("Master Timeline");

  const dataColumnCount =
    viewMode === "weekly" ? months.length * 4 : months.length;
  const statusCol = 2;
  const notesCol = 3;
  const firstDataCol = 4;
  const lastDataCol = Math.max(firstDataCol, firstDataCol + dataColumnCount - 1);
  const totalCol = firstDataCol + dataColumnCount;
  const firstDataColLetter = columnNumberToLetter(firstDataCol);
  const lastDataColLetter = columnNumberToLetter(lastDataCol);
  const totalColLetter = columnNumberToLetter(totalCol);

  // Configure column widths
  timelineSheet.getColumn(1).width = 48;
  timelineSheet.getColumn(statusCol).width = 16;
  timelineSheet.getColumn(notesCol).width = 36;
  for (let c = firstDataCol; c <= lastDataCol; c += 1) {
    timelineSheet.getColumn(c).width = viewMode === "weekly" ? 10 : 15;
  }
  timelineSheet.getColumn(totalCol).width = 11;

  const periodLabel = buildExportPeriodLabel(months);
  const generatedLabel = `${formatTimestampJakarta(generatedAt.toISOString())} WIB`;

  // Report Header (Rows 1–5)
  timelineSheet.mergeCells(1, 1, 1, totalCol);
  const titleCell = timelineSheet.getCell(1, 1);
  titleCell.value = "IT PROJECT PORTFOLIO";
  titleCell.font = {
    name: FONT_FAMILY,
    size: 14,
    bold: true,
    color: { argb: COLORS.darkText },
  };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  timelineSheet.getRow(1).height = 24;

  timelineSheet.mergeCells(2, 1, 2, totalCol);
  const subtitleCell = timelineSheet.getCell(2, 1);
  subtitleCell.value =
    viewMode === "weekly"
      ? "Weekly Timeline Report"
      : "Monthly Timeline Report";
  subtitleCell.font = {
    name: FONT_FAMILY,
    size: 11,
    bold: true,
    color: { argb: COLORS.mutedText },
  };
  subtitleCell.alignment = { vertical: "middle", horizontal: "left" };
  timelineSheet.getRow(2).height = 20;

  timelineSheet.mergeCells(3, 1, 3, totalCol);
  const metaCell1 = timelineSheet.getCell(3, 1);
  metaCell1.value = `Reporting Period: ${periodLabel}   |   Generated: ${generatedLabel}`;
  metaCell1.font = {
    name: FONT_FAMILY,
    size: 9.5,
    color: { argb: COLORS.mutedText },
  };
  metaCell1.alignment = { vertical: "middle", horizontal: "left" };
  timelineSheet.getRow(3).height = 18;

  timelineSheet.mergeCells(4, 1, 4, totalCol);
  const metaCell2 = timelineSheet.getCell(4, 1);
  metaCell2.value = "Prepared by IT Department · FynFlow";
  metaCell2.font = {
    name: FONT_FAMILY,
    size: 9.5,
    color: { argb: COLORS.subtleText },
  };
  metaCell2.alignment = { vertical: "middle", horizontal: "left" };
  timelineSheet.getRow(4).height = 18;

  timelineSheet.getRow(5).height = 10;

  let nextRow = 6;

  // =========================================================================
  // Section A: Weekly / Monthly Project Workload Summary (Klaarin Tasks)
  // =========================================================================
  if (workloadSummary && workloadSummary.rows.length > 0) {
    timelineSheet.mergeCells(nextRow, 1, nextRow, totalCol);
    const secATitle = timelineSheet.getCell(nextRow, 1);
    secATitle.value =
      viewMode === "weekly"
        ? "SECTION A — WEEKLY PROJECT WORKLOAD SUMMARY (KLAARIN TASK VOLUME)"
        : "SECTION A — MONTHLY PROJECT WORKLOAD SUMMARY (UNIQUE KLAARIN TASKS)";
    secATitle.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    secATitle.alignment = { vertical: "middle", horizontal: "left" };
    timelineSheet.getRow(nextRow).height = 20;
    nextRow += 1;

    const secAHeaderStart = nextRow;
    const secAHeaderEnd = viewMode === "weekly" ? nextRow + 1 : nextRow;

    if (viewMode === "weekly") {
      timelineSheet.mergeCells(secAHeaderStart, 1, secAHeaderEnd, 3);
      const projHdr = timelineSheet.getCell(secAHeaderStart, 1);
      projHdr.value = "Project";
      projHdr.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      projHdr.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.headerBg },
      };
      projHdr.alignment = { vertical: "middle", horizontal: "left" };
      for (let r = secAHeaderStart; r <= secAHeaderEnd; r += 1) {
        for (let c = 1; c <= 3; c += 1) {
          timelineSheet.getCell(r, c).border = THIN_BORDER;
        }
      }

      months.forEach((m, idx) => {
        const startC = firstDataCol + idx * 4;
        const endC = startC + 3;
        timelineSheet.mergeCells(secAHeaderStart, startC, secAHeaderStart, endC);
        const mCell = timelineSheet.getCell(secAHeaderStart, startC);
        mCell.value = m.label;
        mCell.font = {
          name: FONT_FAMILY,
          size: 10,
          bold: true,
          color: { argb: COLORS.darkText },
        };
        mCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: COLORS.headerBg },
        };
        mCell.alignment = { vertical: "middle", horizontal: "center" };

        for (let c = startC; c <= endC; c += 1) {
          timelineSheet.getCell(secAHeaderStart, c).border = THIN_BORDER;
          const wkCell = timelineSheet.getCell(secAHeaderEnd, c);
          wkCell.value = `W${c - startC + 1}`;
          wkCell.font = {
            name: FONT_FAMILY,
            size: 9.5,
            bold: true,
            color: { argb: COLORS.mutedText },
          };
          wkCell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: COLORS.subHeaderBg },
          };
          wkCell.alignment = { vertical: "middle", horizontal: "center" };
          wkCell.border = THIN_BORDER;
        }
      });

      timelineSheet.mergeCells(secAHeaderStart, totalCol, secAHeaderEnd, totalCol);
      const totHdr = timelineSheet.getCell(secAHeaderStart, totalCol);
      totHdr.value = "TOTAL";
      totHdr.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      totHdr.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.headerBg },
      };
      totHdr.alignment = { vertical: "middle", horizontal: "center" };
      totHdr.border = THIN_BORDER;
      timelineSheet.getCell(secAHeaderEnd, totalCol).border = THIN_BORDER;

      timelineSheet.getRow(secAHeaderStart).height = 24;
      timelineSheet.getRow(secAHeaderEnd).height = 20;
    } else {
      timelineSheet.mergeCells(secAHeaderStart, 1, secAHeaderStart, 3);
      const projHdr = timelineSheet.getCell(secAHeaderStart, 1);
      projHdr.value = "Project";
      projHdr.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      projHdr.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.headerBg },
      };
      projHdr.alignment = { vertical: "middle", horizontal: "left" };
      timelineSheet.getCell(secAHeaderStart, 1).border = THIN_BORDER;
      timelineSheet.getCell(secAHeaderStart, 2).border = THIN_BORDER;
      timelineSheet.getCell(secAHeaderStart, 3).border = THIN_BORDER;

      months.forEach((m, idx) => {
        const mCell = timelineSheet.getCell(secAHeaderStart, firstDataCol + idx);
        mCell.value = m.shortLabel;
        mCell.font = {
          name: FONT_FAMILY,
          size: 10,
          bold: true,
          color: { argb: COLORS.darkText },
        };
        mCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: COLORS.headerBg },
        };
        mCell.alignment = { vertical: "middle", horizontal: "center" };
        mCell.border = THIN_BORDER;
      });

      const totHdr = timelineSheet.getCell(secAHeaderStart, totalCol);
      totHdr.value = "UNIQUE TOTAL";
      totHdr.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      totHdr.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.headerBg },
      };
      totHdr.alignment = { vertical: "middle", horizontal: "center" };
      totHdr.border = THIN_BORDER;
      timelineSheet.getRow(secAHeaderStart).height = 24;
    }

    nextRow = secAHeaderEnd + 1;
    const secAFirstDataRow = nextRow;
    const maxHeat =
      viewMode === "weekly"
        ? workloadSummary.maxWeeklyTasks
        : workloadSummary.maxMonthlyTasks;

    for (const wRow of workloadSummary.rows) {
      const xlRow = timelineSheet.getRow(nextRow);
      xlRow.height = 22;

      timelineSheet.mergeCells(nextRow, 1, nextRow, 3);
      const pCell = xlRow.getCell(1);
      pCell.value = wRow.displayName;
      pCell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      pCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.white },
      };
      pCell.alignment = { vertical: "middle", horizontal: "left" };
      xlRow.getCell(1).border = THIN_BORDER;
      xlRow.getCell(2).border = THIN_BORDER;
      xlRow.getCell(3).border = THIN_BORDER;

      if (viewMode === "weekly") {
        let colIdx = firstDataCol;
        for (const m of months) {
          for (const w of WEEKS) {
            const cData = wRow.weeklyCells.get(`${m.key}-W${w}`);
            const val = cData && cData.hasCoverage ? cData.taskCount : null;
            const style = getSummaryHeatmapStyle(getHeatmapLevel(val, maxHeat));
            const cell = xlRow.getCell(colIdx);
            cell.value = val !== null ? val : "–";
            cell.font = {
              name: FONT_FAMILY,
              size: 10,
              bold: val !== null && val > 0,
              color: { argb: val === null ? COLORS.subtleText : style.text },
            };
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: style.bg },
            };
            cell.alignment = { vertical: "middle", horizontal: "center" };
            if (val !== null) cell.numFmt = "#,##0";
            cell.border = THIN_BORDER;
            colIdx += 1;
          }
        }
      } else {
        let colIdx = firstDataCol;
        for (const m of months) {
          const cData = wRow.monthlyCells.get(m.key);
          const val = cData && cData.hasCoverage ? cData.taskCount : null;
          const style = getSummaryHeatmapStyle(getHeatmapLevel(val, maxHeat));
          const cell = xlRow.getCell(colIdx);
          cell.value = val !== null ? val : "–";
          cell.font = {
            name: FONT_FAMILY,
            size: 10,
            bold: val !== null && val > 0,
            color: { argb: val === null ? COLORS.subtleText : style.text },
          };
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: style.bg },
          };
          cell.alignment = { vertical: "middle", horizontal: "center" };
          if (val !== null) cell.numFmt = "#,##0";
          cell.border = THIN_BORDER;
          colIdx += 1;
        }
      }

      const rowTotCell = xlRow.getCell(totalCol);
      const expectedTot =
        viewMode === "weekly"
          ? wRow.weeklyOccurrenceTotal
          : wRow.uniquePeriodTaskTotal;
      if (expectedTot === null) {
        rowTotCell.value = "–";
      } else if (viewMode === "weekly") {
        rowTotCell.value = {
          formula: `SUM(${firstDataColLetter}${nextRow}:${lastDataColLetter}${nextRow})`,
          result: expectedTot,
        };
        rowTotCell.numFmt = "#,##0";
      } else {
        rowTotCell.value = expectedTot;
        rowTotCell.numFmt = "#,##0";
      }
      rowTotCell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: {
          argb: expectedTot === null ? COLORS.subtleText : COLORS.darkText,
        },
      };
      rowTotCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.white },
      };
      rowTotCell.alignment = { vertical: "middle", horizontal: "center" };
      rowTotCell.border = THIN_BORDER;

      nextRow += 1;
    }

    const secALastDataRow = nextRow - 1;
    const secAPortfolioRow = timelineSheet.getRow(nextRow);
    secAPortfolioRow.height = 24;
    timelineSheet.mergeCells(nextRow, 1, nextRow, 3);
    const secAPortLabel = secAPortfolioRow.getCell(1);
    secAPortLabel.value = "PORTFOLIO TOTAL (KLAARIN TASKS)";
    secAPortLabel.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.white },
    };
    secAPortLabel.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.portfolioBg },
    };
    secAPortLabel.alignment = { vertical: "middle", horizontal: "left" };
    secAPortfolioRow.getCell(1).border = THIN_BORDER;
    secAPortfolioRow.getCell(2).border = THIN_BORDER;
    secAPortfolioRow.getCell(3).border = THIN_BORDER;

    const secASeries =
      viewMode === "weekly"
        ? workloadSummary.portfolioWeekly
        : workloadSummary.portfolioMonthly;
    secASeries.forEach((b, offset) => {
      const colIdx = firstDataCol + offset;
      const colLetter = columnNumberToLetter(colIdx);
      const cell = secAPortfolioRow.getCell(colIdx);
      if (b.taskTotal === null) {
        cell.value = "–";
      } else {
        cell.value = {
          formula: `SUM(${colLetter}${secAFirstDataRow}:${colLetter}${secALastDataRow})`,
          result: b.taskTotal,
        };
        cell.numFmt = "#,##0";
      }
      cell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.white },
      };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.portfolioBg },
      };
      cell.alignment = { vertical: "middle", horizontal: "center" };
      cell.border = THIN_BORDER;
    });

    const secAGrandCell = secAPortfolioRow.getCell(totalCol);
    const secAExpectedGrand =
      viewMode === "weekly"
        ? workloadSummary.portfolioWeeklyOccurrenceTotal
        : workloadSummary.portfolioUniquePeriodTaskTotal;
    if (secAExpectedGrand === null) {
      secAGrandCell.value = "–";
    } else {
      secAGrandCell.value = {
        formula: `SUM(${totalColLetter}${secAFirstDataRow}:${totalColLetter}${secALastDataRow})`,
        result: secAExpectedGrand,
      };
      secAGrandCell.numFmt = "#,##0";
    }
    secAGrandCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.white },
    };
    secAGrandCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.portfolioBg },
    };
    secAGrandCell.alignment = { vertical: "middle", horizontal: "center" };
    secAGrandCell.border = THIN_BORDER;

    // Spacer + Section B title
    nextRow += 1;
    timelineSheet.getRow(nextRow).height = 14;
    nextRow += 1;

    timelineSheet.mergeCells(nextRow, 1, nextRow, totalCol);
    const secBTitle = timelineSheet.getCell(nextRow, 1);
    secBTitle.value =
      "SECTION B — MASTER TIMELINE (MANAGEMENT REPORTING ACTIVITIES)";
    secBTitle.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    secBTitle.alignment = { vertical: "middle", horizontal: "left" };
    timelineSheet.getRow(nextRow).height = 20;
    nextRow += 1;
  }

  // Table Headers (Section B — Master Timeline)
  const headerStartRow = nextRow;
  const headerEndRow = viewMode === "weekly" ? nextRow + 1 : nextRow;

  if (viewMode === "weekly") {
    timelineSheet.mergeCells(headerStartRow, 1, headerEndRow, 1);
    const colAHeader = timelineSheet.getCell(headerStartRow, 1);
    colAHeader.value = "Project / Activity";
    colAHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    colAHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    colAHeader.alignment = { vertical: "middle", horizontal: "left" };
    colAHeader.border = THIN_BORDER;
    timelineSheet.getCell(headerEndRow, 1).border = THIN_BORDER;

    timelineSheet.mergeCells(headerStartRow, statusCol, headerEndRow, statusCol);
    const statusHeader = timelineSheet.getCell(headerStartRow, statusCol);
    statusHeader.value = "Status";
    statusHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    statusHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    statusHeader.alignment = { vertical: "middle", horizontal: "center" };
    statusHeader.border = THIN_BORDER;
    timelineSheet.getCell(headerEndRow, statusCol).border = THIN_BORDER;

    timelineSheet.mergeCells(headerStartRow, notesCol, headerEndRow, notesCol);
    const notesHeader = timelineSheet.getCell(headerStartRow, notesCol);
    notesHeader.value = "Notes";
    notesHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    notesHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    notesHeader.alignment = { vertical: "middle", horizontal: "center" };
    notesHeader.border = THIN_BORDER;
    timelineSheet.getCell(headerEndRow, notesCol).border = THIN_BORDER;

    months.forEach((m, idx) => {
      const startC = firstDataCol + idx * 4;
      const endC = startC + 3;
      timelineSheet.mergeCells(headerStartRow, startC, headerStartRow, endC);
      const monthCell = timelineSheet.getCell(headerStartRow, startC);
      monthCell.value = m.label;
      monthCell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      monthCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.headerBg },
      };
      monthCell.alignment = { vertical: "middle", horizontal: "center" };

      for (let c = startC; c <= endC; c += 1) {
        timelineSheet.getCell(headerStartRow, c).border = THIN_BORDER;
        const wkCell = timelineSheet.getCell(headerEndRow, c);
        wkCell.value = `W${c - startC + 1}`;
        wkCell.font = {
          name: FONT_FAMILY,
          size: 9.5,
          bold: true,
          color: { argb: COLORS.mutedText },
        };
        wkCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: COLORS.subHeaderBg },
        };
        wkCell.alignment = { vertical: "middle", horizontal: "center" };
        wkCell.border = THIN_BORDER;
      }
    });

    timelineSheet.mergeCells(headerStartRow, totalCol, headerEndRow, totalCol);
    const totHeader = timelineSheet.getCell(headerStartRow, totalCol);
    totHeader.value = "TOTAL";
    totHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    totHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    totHeader.alignment = { vertical: "middle", horizontal: "center" };
    totHeader.border = THIN_BORDER;
    timelineSheet.getCell(headerEndRow, totalCol).border = THIN_BORDER;

    timelineSheet.getRow(headerStartRow).height = 24;
    timelineSheet.getRow(headerEndRow).height = 20;
  } else {
    const colAHeader = timelineSheet.getCell(headerStartRow, 1);
    colAHeader.value = "Project / Activity";
    colAHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    colAHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    colAHeader.alignment = { vertical: "middle", horizontal: "left" };
    colAHeader.border = THIN_BORDER;

    const statusHeader = timelineSheet.getCell(headerStartRow, statusCol);
    statusHeader.value = "Status";
    statusHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    statusHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    statusHeader.alignment = { vertical: "middle", horizontal: "center" };
    statusHeader.border = THIN_BORDER;

    const notesHeader = timelineSheet.getCell(headerStartRow, notesCol);
    notesHeader.value = "Notes";
    notesHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    notesHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    notesHeader.alignment = { vertical: "middle", horizontal: "center" };
    notesHeader.border = THIN_BORDER;

    months.forEach((m, idx) => {
      const c = firstDataCol + idx;
      const mCell = timelineSheet.getCell(headerStartRow, c);
      mCell.value = m.shortLabel;
      mCell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      mCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.headerBg },
      };
      mCell.alignment = { vertical: "middle", horizontal: "center" };
      mCell.border = THIN_BORDER;
    });

    const totHeader = timelineSheet.getCell(headerStartRow, totalCol);
    totHeader.value = "TOTAL";
    totHeader.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    totHeader.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    totHeader.alignment = { vertical: "middle", horizontal: "center" };
    totHeader.border = THIN_BORDER;

    timelineSheet.getRow(headerStartRow).height = 24;
  }

  // Collect flat records for Worksheet 2 ("Activity Details") in the exact same filtered order
  interface ActivityDetailRow {
    project: string;
    activity: string;
    year: number;
    monthName: string;
    weekLabel: string;
    reportedCount: number;
    comment: string;
  }
  const detailRows: ActivityDetailRow[] = [];

  let currentRow = headerEndRow + 1;
  const projectSubtotalRows: number[] = [];
  const grandColComputedTotals = new Array<number>(dataColumnCount).fill(0);

  for (const project of projects) {
    const projectRows = rowsByProject.get(project.id) ?? [];
    if (projectRows.length === 0) continue;
    const displayProjectName = getDisplayProjectName(project);
    const projectColComputedTotals = new Array<number>(dataColumnCount).fill(0);

    // Project Group Header Row (no numbers here — prevents double counting)
    const projRow = timelineSheet.getRow(currentRow);
    projRow.height = 24;
    const projLabelCell = projRow.getCell(1);
    projLabelCell.value = displayProjectName;
    projLabelCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    projLabelCell.alignment = { vertical: "middle", horizontal: "left" };

    for (let c = 1; c <= totalCol; c += 1) {
      const cell = projRow.getCell(c);
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.projectBg },
      };
      cell.border = THIN_BORDER;
    }
    currentRow += 1;

    const firstActivityRow = currentRow;

    // Activity Rows (always included regardless of UI expand/collapse state)
    for (const row of projectRows) {
      const xlRow = timelineSheet.getRow(currentRow);
      const rowNotesText = getActivityRowNotesPlainText(row);
      xlRow.height = Math.max(
        estimateWrappedRowHeight(row.name, 44, 22, 14),
        rowNotesText ? estimateWrappedRowHeight(rowNotesText, 34, 22, 13.5) : 22
      );

      const nameCell = xlRow.getCell(1);
      nameCell.value = row.name;
      nameCell.font = {
        name: FONT_FAMILY,
        size: 10,
        color: { argb: COLORS.darkText },
      };
      nameCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.white },
      };
      nameCell.alignment = {
        vertical: "middle",
        horizontal: "left",
        indent: 2,
        wrapText: true,
      };
      nameCell.border = THIN_BORDER;

      const statusStyle = getActivityStatusStyle(row.statusId, statusesById);
      const statusCell = xlRow.getCell(statusCol);
      statusCell.value = statusStyle.value;
      statusCell.font = {
        name: FONT_FAMILY,
        size: 9.5,
        bold: statusStyle.value !== null,
        color: { argb: statusStyle.text },
      };
      statusCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: statusStyle.bg },
      };
      statusCell.alignment = { vertical: "middle", horizontal: "center" };
      statusCell.border = THIN_BORDER;

      const notesCell = xlRow.getCell(notesCol);
      notesCell.value = rowNotesText || null;
      notesCell.font = {
        name: FONT_FAMILY,
        size: 9.5,
        color: { argb: COLORS.darkText },
      };
      notesCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.white },
      };
      notesCell.alignment = {
        vertical: "top",
        horizontal: "left",
        wrapText: true,
      };
      notesCell.border = THIN_BORDER;

      let computedRowTotal = 0;

      if (viewMode === "weekly") {
        let colIdx = firstDataCol;
        for (const m of months) {
          for (const w of WEEKS) {
            const key = makeCellKey(project.id, row.id, m.year, m.month, w);
            const cellData = timelineIndex.cellsByKey.get(key);
            const count = cellData?.finalCount ?? 0;
            computedRowTotal += count;
            projectColComputedTotals[colIdx - firstDataCol] =
              (projectColComputedTotals[colIdx - firstDataCol] ?? 0) + count;

            const xlCell = xlRow.getCell(colIdx);
            const tone = cellData ? cellData.visualTone : "empty";
            const style = getToneStyle(tone);
            const importedFill = cellData?.entries.find((e) => e.excel)?.excel?.fill;
            const effectiveHex = resolveEffectiveCellFillHex(cellData?.cellColor, importedFill);
            const normalizedSwatch = effectiveHex ? resolveTimelineDisplayColor(effectiveHex) : null;
            const explicitNoColor = cellData?.cellColor === NO_COLOR_OVERRIDE;
            const bgArgb = explicitNoColor
              ? COLORS.white
              : normalizedSwatch
                ? "FF" + normalizedSwatch.lightBg.slice(1)
                : style.bg;
            const textArgb = explicitNoColor || normalizedSwatch ? COLORS.darkText : style.text;

            xlCell.value = count > 0 ? count : null;
            xlCell.font = {
              name: FONT_FAMILY,
              size: 10,
              bold: count > 0,
              color: { argb: textArgb },
            };
            xlCell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: bgArgb },
            };
            xlCell.alignment = { vertical: "middle", horizontal: "center" };
            xlCell.numFmt = "#,##0";
            xlCell.border = THIN_BORDER;

            if (cellData) {
              const commentText = formatCellCommentPlainText(cellData);
              if (commentText) {
                xlCell.note = commentText;
              }
              if (count > 0 || commentText) {
                detailRows.push({
                  project: displayProjectName,
                  activity: row.name,
                  year: m.year,
                  monthName: getMonthLongName(m.year, m.month),
                  weekLabel: `W${w}`,
                  reportedCount: count,
                  comment: commentText,
                });
              }
            }

            colIdx += 1;
          }
        }
      } else {
        let colIdx = firstDataCol;
        for (const m of months) {
          const weekCells: TimelineCell[] = [];
          let monthCount = 0;
          for (const w of WEEKS) {
            const key = makeCellKey(project.id, row.id, m.year, m.month, w);
            const cellData = timelineIndex.cellsByKey.get(key);
            if (cellData) {
              weekCells.push(cellData);
              monthCount += cellData.finalCount;
              const commentText = formatCellCommentPlainText(cellData);
              if (cellData.finalCount > 0 || commentText) {
                detailRows.push({
                  project: displayProjectName,
                  activity: row.name,
                  year: m.year,
                  monthName: getMonthLongName(m.year, m.month),
                  weekLabel: `W${w}`,
                  reportedCount: cellData.finalCount,
                  comment: commentText,
                });
              }
            }
          }
          computedRowTotal += monthCount;
          projectColComputedTotals[colIdx - firstDataCol] =
            (projectColComputedTotals[colIdx - firstDataCol] ?? 0) + monthCount;

          const xlCell = xlRow.getCell(colIdx);
          const tone = resolveMonthlyDominantTone(weekCells);
          const style = getToneStyle(tone);

          xlCell.value = monthCount > 0 ? monthCount : null;
          xlCell.font = {
            name: FONT_FAMILY,
            size: 10,
            bold: monthCount > 0,
            color: { argb: style.text },
          };
          xlCell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: style.bg },
          };
          xlCell.alignment = { vertical: "middle", horizontal: "center" };
          xlCell.numFmt = "#,##0";
          xlCell.border = THIN_BORDER;

          const monthlyNote = formatMonthlyCellCommentPlainText(weekCells);
          if (monthlyNote) {
            xlCell.note = monthlyNote;
          }

          colIdx += 1;
        }
      }

      // Activity Row TOTAL (native SUM formula)
      const rowTotalCell = xlRow.getCell(totalCol);
      rowTotalCell.value =
        dataColumnCount > 0
          ? {
              formula: `SUM(${firstDataColLetter}${currentRow}:${lastDataColLetter}${currentRow})`,
              result: computedRowTotal,
            }
          : 0;
      rowTotalCell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      rowTotalCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.white },
      };
      rowTotalCell.alignment = { vertical: "middle", horizontal: "center" };
      rowTotalCell.numFmt = "#,##0";
      rowTotalCell.border = THIN_BORDER;

      currentRow += 1;
    }

    const lastActivityRow = currentRow - 1;

    // Project Subtotal Row
    const subRow = timelineSheet.getRow(currentRow);
    subRow.height = 23;
    projectSubtotalRows.push(currentRow);

    const subLabel = subRow.getCell(1);
    subLabel.value = "Project Total";
    subLabel.font = {
      name: FONT_FAMILY,
      size: 9.5,
      bold: true,
      color: { argb: COLORS.mutedText },
    };
    subLabel.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.subtotalBg },
    };
    subLabel.alignment = { vertical: "middle", horizontal: "left", indent: 2 };
    subLabel.border = THIN_BORDER;

    const subStatusCell = subRow.getCell(statusCol);
    subStatusCell.value = null;
    subStatusCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.subtotalBg },
    };
    subStatusCell.border = THIN_BORDER;

    const subNotesCell = subRow.getCell(notesCol);
    subNotesCell.value = null;
    subNotesCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.subtotalBg },
    };
    subNotesCell.border = THIN_BORDER;

    let computedProjectGrand = 0;

    for (let offset = 0; offset < dataColumnCount; offset += 1) {
      const colIdx = firstDataCol + offset;
      const colLetter = columnNumberToLetter(colIdx);
      const expected = projectColComputedTotals[offset] ?? 0;
      computedProjectGrand += expected;
      grandColComputedTotals[offset] =
        (grandColComputedTotals[offset] ?? 0) + expected;

      const subCell = subRow.getCell(colIdx);
      subCell.value =
        projectRows.length > 0
          ? {
              formula: `SUM(${colLetter}${firstActivityRow}:${colLetter}${lastActivityRow})`,
              result: expected,
            }
          : 0;
      subCell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: true,
        color: { argb: COLORS.darkText },
      };
      subCell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: COLORS.subtotalBg },
      };
      subCell.alignment = { vertical: "middle", horizontal: "center" };
      subCell.numFmt = "#,##0";
      subCell.border = THIN_BORDER;
    }

    const projTotalCell = subRow.getCell(totalCol);
    projTotalCell.value =
      dataColumnCount > 0
        ? {
            formula: `SUM(${firstDataColLetter}${currentRow}:${lastDataColLetter}${currentRow})`,
            result: computedProjectGrand,
          }
        : 0;
    projTotalCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    projTotalCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.subtotalBg },
    };
    projTotalCell.alignment = { vertical: "middle", horizontal: "center" };
    projTotalCell.numFmt = "#,##0";
    projTotalCell.border = THIN_BORDER;

    currentRow += 1;
  }

  // Final PORTFOLIO TOTAL Row (sums only project subtotal rows — zero double counting)
  const grandRowNum = currentRow;
  const grandRow = timelineSheet.getRow(grandRowNum);
  grandRow.height = 26;

  const grandLabel = grandRow.getCell(1);
  grandLabel.value = "PORTFOLIO TOTAL";
  grandLabel.font = {
    name: FONT_FAMILY,
    size: 10,
    bold: true,
    color: { argb: COLORS.white },
  };
  grandLabel.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: COLORS.portfolioBg },
  };
  grandLabel.alignment = { vertical: "middle", horizontal: "left" };
  grandLabel.border = THIN_BORDER;

  const grandStatusCell = grandRow.getCell(statusCol);
  grandStatusCell.value = null;
  grandStatusCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: COLORS.portfolioBg },
  };
  grandStatusCell.border = THIN_BORDER;

  const grandNotesCell = grandRow.getCell(notesCol);
  grandNotesCell.value = null;
  grandNotesCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: COLORS.portfolioBg },
  };
  grandNotesCell.border = THIN_BORDER;

  let computedGrandTotal = 0;

  for (let offset = 0; offset < dataColumnCount; offset += 1) {
    const colIdx = firstDataCol + offset;
    const colLetter = columnNumberToLetter(colIdx);
    const expected = grandColComputedTotals[offset] ?? 0;
    computedGrandTotal += expected;

    const gCell = grandRow.getCell(colIdx);
    gCell.value =
      projectSubtotalRows.length > 0
        ? {
            formula: buildSumOfDiscreteRowsFormula(
              colLetter,
              projectSubtotalRows
            ),
            result: expected,
          }
        : 0;
    gCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.white },
    };
    gCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.portfolioBg },
    };
    gCell.alignment = { vertical: "middle", horizontal: "center" };
    gCell.numFmt = "#,##0";
    gCell.border = THIN_BORDER;
  }

  const grandTotalCell = grandRow.getCell(totalCol);
  grandTotalCell.value =
    dataColumnCount > 0
      ? {
          formula: `SUM(${firstDataColLetter}${grandRowNum}:${lastDataColLetter}${grandRowNum})`,
          result: computedGrandTotal,
        }
      : 0;
  grandTotalCell.font = {
    name: FONT_FAMILY,
    size: 10.5,
    bold: true,
    color: { argb: COLORS.white },
  };
  grandTotalCell.fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: COLORS.portfolioBg },
  };
  grandTotalCell.alignment = { vertical: "middle", horizontal: "center" };
  grandTotalCell.numFmt = "#,##0";
  grandTotalCell.border = THIN_BORDER;

  // Usability, Freeze Panes, Zoom & Print Layout for Master Timeline
  timelineSheet.views = [
    {
      state: "frozen",
      xSplit: 3,
      ySplit: headerEndRow,
      showGridLines: false,
      zoomScale: totalCol > 16 ? 85 : 95,
    },
  ];

  const shouldFitWidth = totalCol <= 28;
  timelineSheet.pageSetup = {
    orientation: "landscape",
    paperSize: (totalCol > 10 ? 8 : 9) as ExcelJS.PaperSize, // OOXML 8 = A3, 9 = A4
    printTitlesRow: `${headerStartRow}:${headerEndRow}`,
    printArea: `A1:${totalColLetter}${grandRowNum}`,
    fitToPage: shouldFitWidth,
    fitToWidth: shouldFitWidth ? 1 : 0,
    fitToHeight: 0,
    margins: {
      left: 0.4,
      right: 0.4,
      top: 0.5,
      bottom: 0.5,
      header: 0.25,
      footer: 0.25,
    },
  };
  timelineSheet.headerFooter = {
    oddFooter: "&LFynFlow · IT Department&RPage &P of &N",
  };

  // =========================================================================
  // Worksheet 2: Activity Details
  // =========================================================================
  const detailSheet = workbook.addWorksheet("Activity Details");

  detailSheet.columns = [
    { header: "Project", key: "project", width: 32 },
    { header: "Activity", key: "activity", width: 28 },
    { header: "Year", key: "year", width: 9 },
    { header: "Month", key: "monthName", width: 14 },
    { header: "Week", key: "weekLabel", width: 9 },
    { header: "Reported Count", key: "reportedCount", width: 16 },
    { header: "Timeline Comment", key: "comment", width: 72 },
  ];

  const detailHeaderRow = detailSheet.getRow(1);
  detailHeaderRow.height = 24;
  for (let c = 1; c <= 7; c += 1) {
    const hCell = detailHeaderRow.getCell(c);
    hCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.white },
    };
    hCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.portfolioBg },
    };
    hCell.alignment = {
      vertical: "middle",
      horizontal: c >= 3 && c <= 6 ? "center" : "left",
    };
    hCell.border = THIN_BORDER;
  }

  detailRows.forEach((item, idx) => {
    const r = detailSheet.addRow(item);
    const isAlt = idx % 2 === 1;
    const bgColor = isAlt ? COLORS.altRowBg : COLORS.white;

    r.height = Math.max(
      estimateWrappedRowHeight(item.comment, 70, 22, 14),
      estimateWrappedRowHeight(item.activity, 26, 22, 14)
    );

    for (let c = 1; c <= 7; c += 1) {
      const cell = r.getCell(c);
      cell.font = {
        name: FONT_FAMILY,
        size: 10,
        bold: c === 6,
        color: { argb: COLORS.darkText },
      };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: bgColor },
      };
      cell.border = THIN_BORDER;

      if (c >= 3 && c <= 6) {
        cell.alignment = { vertical: "top", horizontal: "center" };
      } else {
        cell.alignment = {
          vertical: "top",
          horizontal: "left",
          wrapText: true,
        };
      }
      if (c === 6) {
        cell.numFmt = "#,##0";
      }
    }
  });

  const lastDetailRow = Math.max(1, detailRows.length + 1);
  detailSheet.autoFilter = `A1:G${lastDetailRow}`;
  detailSheet.views = [
    {
      state: "frozen",
      xSplit: 0,
      ySplit: 1,
      showGridLines: false,
      zoomScale: 95,
    },
  ];
  detailSheet.pageSetup = {
    orientation: "landscape",
    paperSize: 9,
    printTitlesRow: "1:1",
    printArea: `A1:G${lastDetailRow}`,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };
  detailSheet.headerFooter = {
    oddFooter: "&LFynFlow · Activity Details&RPage &P of &N",
  };

  // Ensure Master Timeline is the active worksheet when opened
  workbook.views = [
    {
      x: 0,
      y: 0,
      width: 20000,
      height: 12000,
      firstSheet: 0,
      activeTab: 0,
      visibility: "visible",
    },
  ];

  return workbook;
}

/**
 * Generates and downloads the formatted Master Timeline .xlsx workbook in the browser.
 */
export async function exportMasterTimelineToExcel(
  params: ExportMasterTimelineParams
): Promise<{ fileName: string; rowCount: number }> {
  const workbook = await buildMasterTimelineWorkbook(params);
  const buffer = await workbook.xlsx.writeBuffer();
  const fileName = buildExportFilename(params.months, params.viewMode);

  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { fileName, rowCount: params.projects.length };
}
