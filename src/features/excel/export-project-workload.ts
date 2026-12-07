import type ExcelJS from "exceljs";
import type {
  HeatmapLevel,
  OverviewMetric,
  ProjectWorkloadSummary,
} from "@/lib/calculations/project-workload";
import { getHeatmapLevel } from "@/lib/calculations/project-workload";
import { formatTimestampJakarta } from "@/lib/utils/date";
import type { WeekBucketNumber } from "@/types/domain";
import {
  buildExportPeriodLabel,
  columnNumberToLetter,
} from "@/features/excel/export-master-timeline";

export interface ExportProjectWorkloadParams {
  summary: ProjectWorkloadSummary;
  viewMode: "weekly" | "monthly";
  metric: OverviewMetric;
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
  headerBg: "FFF4F4F5",
  subHeaderBg: "FFFAFAFA",
  portfolioBg: "FF18181B",
  // Subtle green heatmap fills (0..4)
  heat0Bg: "FFFFFFFF",
  heat0Text: "FF71717A",
  heat1Bg: "FFF0FDF4",
  heat1Text: "FF166534",
  heat2Bg: "FFDCFCE7",
  heat2Text: "FF166534",
  heat3Bg: "FFBBF7D0",
  heat3Text: "FF14532D",
  heat4Bg: "FF86EFAC",
  heat4Text: "FF14532D",
} as const;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: "thin", color: { argb: COLORS.border } },
  bottom: { style: "thin", color: { argb: COLORS.border } },
  left: { style: "thin", color: { argb: COLORS.border } },
  right: { style: "thin", color: { argb: COLORS.border } },
};

export function getExcelHeatmapStyle(level: HeatmapLevel): {
  bg: string;
  text: string;
} {
  switch (level) {
    case 1:
      return { bg: COLORS.heat1Bg, text: COLORS.heat1Text };
    case 2:
      return { bg: COLORS.heat2Bg, text: COLORS.heat2Text };
    case 3:
      return { bg: COLORS.heat3Bg, text: COLORS.heat3Text };
    case 4:
      return { bg: COLORS.heat4Bg, text: COLORS.heat4Text };
    default:
      return { bg: COLORS.heat0Bg, text: COLORS.heat0Text };
  }
}

function getMonthShortName(year: number, month: number): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 15)));
}

export function buildProjectWorkloadFilename(
  summary: ProjectWorkloadSummary,
  metric: OverviewMetric
): string {
  const months = summary.months;
  const suffix = metric === "hours" ? "_Hours" : "";
  if (months.length === 0) {
    return `PM_Cortex_Project_Workload${suffix}.xlsx`;
  }
  const first = months[0]!;
  const last = months[months.length - 1]!;
  if (months.length === 1) {
    return `PM_Cortex_Project_Workload${suffix}_${getMonthShortName(first.year, first.month)}_${first.year}.xlsx`;
  }
  if (
    months.length === 12 &&
    first.month === 1 &&
    last.month === 12 &&
    first.year === last.year
  ) {
    return `PM_Cortex_Project_Workload${suffix}_${first.year}.xlsx`;
  }
  return `PM_Cortex_Project_Workload${suffix}_${getMonthShortName(first.year, first.month)}_${first.year}-${getMonthShortName(last.year, last.month)}_${last.year}.xlsx`;
}

/**
 * Generates an executive ExcelJS workbook for the Overview Project Workload Summary.
 */
export async function buildProjectWorkloadWorkbook(
  params: ExportProjectWorkloadParams
): Promise<ExcelJS.Workbook> {
  const ExcelJSModule = await import("exceljs");
  const Excel = ExcelJSModule.default ?? ExcelJSModule;

  const { summary, viewMode, metric, generatedAt = new Date() } = params;
  const { months, rows } = summary;

  const workbook = new Excel.Workbook();
  workbook.creator = "PM Cortex";
  workbook.lastModifiedBy = "PM Cortex";
  workbook.created = generatedAt;
  workbook.modified = generatedAt;
  workbook.calcProperties = { fullCalcOnLoad: true };

  const sheet = workbook.addWorksheet("Project Workload");

  const dataColumnCount =
    viewMode === "weekly" ? months.length * 4 : months.length;
  const firstDataCol = 2;
  const lastDataCol = Math.max(firstDataCol, firstDataCol + dataColumnCount - 1);
  const totalCol = firstDataCol + dataColumnCount;
  const firstDataColLetter = columnNumberToLetter(firstDataCol);
  const lastDataColLetter = columnNumberToLetter(lastDataCol);
  const totalColLetter = columnNumberToLetter(totalCol);
  const numFmt = metric === "hours" ? "#,##0.0" : "#,##0";

  // Column widths
  sheet.getColumn(1).width = 38;
  for (let c = firstDataCol; c <= lastDataCol; c += 1) {
    sheet.getColumn(c).width = viewMode === "weekly" ? 10 : 14;
  }
  sheet.getColumn(totalCol).width = 12;

  const periodLabel = buildExportPeriodLabel(months);
  const generatedLabel = `${formatTimestampJakarta(generatedAt.toISOString())} WIB`;
  const metricLabel =
    metric === "hours"
      ? "Estimated Task Effort (Hours)"
      : "Klaarin Task Volume";

  // Report Header (Rows 1–5)
  sheet.mergeCells(1, 1, 1, totalCol);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = "IT PROJECT PORTFOLIO";
  titleCell.font = {
    name: FONT_FAMILY,
    size: 14,
    bold: true,
    color: { argb: COLORS.darkText },
  };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  sheet.getRow(1).height = 24;

  sheet.mergeCells(2, 1, 2, totalCol);
  const subtitleCell = sheet.getCell(2, 1);
  subtitleCell.value =
    viewMode === "weekly"
      ? `Weekly Project Workload Summary — ${metricLabel}`
      : `Monthly Project Workload Summary — ${metricLabel}`;
  subtitleCell.font = {
    name: FONT_FAMILY,
    size: 11,
    bold: true,
    color: { argb: COLORS.mutedText },
  };
  subtitleCell.alignment = { vertical: "middle", horizontal: "left" };
  sheet.getRow(2).height = 20;

  sheet.mergeCells(3, 1, 3, totalCol);
  const metaCell1 = sheet.getCell(3, 1);
  metaCell1.value = `Reporting Period: ${periodLabel}   |   Generated: ${generatedLabel}`;
  metaCell1.font = {
    name: FONT_FAMILY,
    size: 9.5,
    color: { argb: COLORS.mutedText },
  };
  metaCell1.alignment = { vertical: "middle", horizontal: "left" };
  sheet.getRow(3).height = 18;

  sheet.mergeCells(4, 1, 4, totalCol);
  const metaCell2 = sheet.getCell(4, 1);
  metaCell2.value =
    "Source: Klaarin Task Records · Prepared by IT Department · PM Cortex";
  metaCell2.font = {
    name: FONT_FAMILY,
    size: 9.5,
    color: { argb: COLORS.subtleText },
  };
  metaCell2.alignment = { vertical: "middle", horizontal: "left" };
  sheet.getRow(4).height = 18;

  sheet.getRow(5).height = 10;

  // Table Headers
  const headerStartRow = 6;
  const headerEndRow = viewMode === "weekly" ? 7 : 6;

  if (viewMode === "weekly") {
    sheet.mergeCells(6, 1, 7, 1);
    const colA = sheet.getCell(6, 1);
    colA.value = "Project";
    colA.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    colA.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    colA.alignment = { vertical: "middle", horizontal: "left" };
    colA.border = THIN_BORDER;
    sheet.getCell(7, 1).border = THIN_BORDER;

    months.forEach((m, idx) => {
      const startC = firstDataCol + idx * 4;
      const endC = startC + 3;
      sheet.mergeCells(6, startC, 6, endC);
      const mCell = sheet.getCell(6, startC);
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
        sheet.getCell(6, c).border = THIN_BORDER;
        const wkCell = sheet.getCell(7, c);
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

    sheet.mergeCells(6, totalCol, 7, totalCol);
    const totHeader = sheet.getCell(6, totalCol);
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
    sheet.getCell(7, totalCol).border = THIN_BORDER;

    sheet.getRow(6).height = 24;
    sheet.getRow(7).height = 20;
  } else {
    const colA = sheet.getCell(6, 1);
    colA.value = "Project";
    colA.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    colA.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.headerBg },
    };
    colA.alignment = { vertical: "middle", horizontal: "left" };
    colA.border = THIN_BORDER;

    months.forEach((m, idx) => {
      const mCell = sheet.getCell(6, firstDataCol + idx);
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

    const totHeader = sheet.getCell(6, totalCol);
    totHeader.value = metric === "tasks" ? "UNIQUE TOTAL" : "TOTAL";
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
    sheet.getRow(6).height = 24;
  }

  const maxCellValue =
    viewMode === "weekly"
      ? metric === "hours"
        ? summary.maxWeeklyHours
        : summary.maxWeeklyTasks
      : metric === "hours"
        ? summary.maxMonthlyHours
        : summary.maxMonthlyTasks;

  const firstProjectRow = headerEndRow + 1;
  let currentRow = firstProjectRow;

  for (const row of rows) {
    const xlRow = sheet.getRow(currentRow);
    xlRow.height = 22;

    const nameCell = xlRow.getCell(1);
    nameCell.value = row.displayName;
    nameCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: { argb: COLORS.darkText },
    };
    nameCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.white },
    };
    nameCell.alignment = { vertical: "middle", horizontal: "left" };
    nameCell.border = THIN_BORDER;

    if (viewMode === "weekly") {
      let colIdx = firstDataCol;
      for (const m of months) {
        for (const w of WEEKS) {
          const cellData = row.weeklyCells.get(`${m.key}-W${w}`);
          const val =
            cellData && cellData.hasCoverage
              ? metric === "hours"
                ? cellData.estimatedHours
                : cellData.taskCount
              : null;
          const level = getHeatmapLevel(val, maxCellValue);
          const style = getExcelHeatmapStyle(level);

          const xlCell = xlRow.getCell(colIdx);
          xlCell.value = val !== null ? val : "–";
          xlCell.font = {
            name: FONT_FAMILY,
            size: 10,
            bold: val !== null && val > 0,
            color: { argb: val === null ? COLORS.subtleText : style.text },
          };
          xlCell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: style.bg },
          };
          xlCell.alignment = { vertical: "middle", horizontal: "center" };
          if (val !== null) xlCell.numFmt = numFmt;
          xlCell.border = THIN_BORDER;
          colIdx += 1;
        }
      }
    } else {
      let colIdx = firstDataCol;
      for (const m of months) {
        const cellData = row.monthlyCells.get(m.key);
        const val =
          cellData && cellData.hasCoverage
            ? metric === "hours"
              ? cellData.estimatedHours
              : cellData.taskCount
            : null;
        const level = getHeatmapLevel(val, maxCellValue);
        const style = getExcelHeatmapStyle(level);

        const xlCell = xlRow.getCell(colIdx);
        xlCell.value = val !== null ? val : "–";
        xlCell.font = {
          name: FONT_FAMILY,
          size: 10,
          bold: val !== null && val > 0,
          color: { argb: val === null ? COLORS.subtleText : style.text },
        };
        xlCell.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: style.bg },
        };
        xlCell.alignment = { vertical: "middle", horizontal: "center" };
        if (val !== null) xlCell.numFmt = numFmt;
        xlCell.border = THIN_BORDER;
        colIdx += 1;
      }
    }

    // Row Total
    const rowTotalCell = xlRow.getCell(totalCol);
    const computedRowTotal =
      metric === "hours"
        ? row.estimatedHoursTotal
        : viewMode === "weekly"
          ? row.weeklyOccurrenceTotal
          : row.uniquePeriodTaskTotal;

    if (computedRowTotal === null) {
      rowTotalCell.value = "–";
    } else if (viewMode === "weekly" || metric === "hours") {
      rowTotalCell.value =
        dataColumnCount > 0
          ? {
              formula: `SUM(${firstDataColLetter}${currentRow}:${lastDataColLetter}${currentRow})`,
              result: computedRowTotal,
            }
          : 0;
      rowTotalCell.numFmt = numFmt;
    } else {
      // Monthly unique task total across period (not a simple sum of months)
      rowTotalCell.value = computedRowTotal;
      rowTotalCell.numFmt = numFmt;
    }
    rowTotalCell.font = {
      name: FONT_FAMILY,
      size: 10,
      bold: true,
      color: {
        argb: computedRowTotal === null ? COLORS.subtleText : COLORS.darkText,
      },
    };
    rowTotalCell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: COLORS.white },
    };
    rowTotalCell.alignment = { vertical: "middle", horizontal: "center" };
    rowTotalCell.border = THIN_BORDER;

    currentRow += 1;
  }

  const lastProjectRow = currentRow - 1;

  // PORTFOLIO TOTAL Row
  const grandRowNum = currentRow;
  const grandRow = sheet.getRow(grandRowNum);
  grandRow.height = 25;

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

  const portfolioSeries =
    viewMode === "weekly" ? summary.portfolioWeekly : summary.portfolioMonthly;

  portfolioSeries.forEach((bucket, offset) => {
    const colIdx = firstDataCol + offset;
    const colLetter = columnNumberToLetter(colIdx);
    const expected =
      metric === "hours" ? bucket.estimatedHoursTotal : bucket.taskTotal;
    const gCell = grandRow.getCell(colIdx);

    if (expected === null) {
      gCell.value = "–";
    } else if (rows.length > 0) {
      gCell.value = {
        formula: `SUM(${colLetter}${firstProjectRow}:${colLetter}${lastProjectRow})`,
        result: expected,
      };
      gCell.numFmt = numFmt;
    } else {
      gCell.value = 0;
      gCell.numFmt = numFmt;
    }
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
    gCell.border = THIN_BORDER;
  });

  const grandTotalCell = grandRow.getCell(totalCol);
  const expectedGrandTotal =
    metric === "hours"
      ? summary.portfolioEstimatedHoursTotal
      : viewMode === "weekly"
        ? summary.portfolioWeeklyOccurrenceTotal
        : summary.portfolioUniquePeriodTaskTotal;

  if (expectedGrandTotal === null) {
    grandTotalCell.value = "–";
  } else if (rows.length > 0) {
    grandTotalCell.value = {
      formula: `SUM(${totalColLetter}${firstProjectRow}:${totalColLetter}${lastProjectRow})`,
      result: expectedGrandTotal,
    };
    grandTotalCell.numFmt = numFmt;
  } else {
    grandTotalCell.value = 0;
    grandTotalCell.numFmt = numFmt;
  }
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
  grandTotalCell.border = THIN_BORDER;

  sheet.views = [
    {
      state: "frozen",
      xSplit: 1,
      ySplit: headerEndRow,
      showGridLines: false,
      zoomScale: totalCol > 16 ? 85 : 95,
    },
  ];

  const shouldFitWidth = totalCol <= 28;
  sheet.pageSetup = {
    orientation: "landscape",
    paperSize: (totalCol > 10 ? 8 : 9) as ExcelJS.PaperSize,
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
  sheet.headerFooter = {
    oddFooter: "&LPM Cortex · IT Department&RPage &P of &N",
  };

  return workbook;
}

export async function exportProjectWorkloadToExcel(
  params: ExportProjectWorkloadParams
): Promise<{ fileName: string }> {
  const workbook = await buildProjectWorkloadWorkbook(params);
  const buffer = await workbook.xlsx.writeBuffer();
  const fileName = buildProjectWorkloadFilename(params.summary, params.metric);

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

  return { fileName };
}
