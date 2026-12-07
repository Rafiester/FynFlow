import type { DataSource, TimelineEntry, TimelineRow } from "@/types/domain";

/**
 * Future Excel historical baseline import/export boundary (Phase 02+).
 *
 * Note on Excel comments:
 * Legacy Excel workbooks may mix classic VML cell notes (`note`) and
 * Office 365 threaded comments (`threaded`). Future Phase 02 importers
 * should combine ExcelJS with a dedicated OOXML comment reader fallback
 * so neither comment format is lost.
 */
export interface ParsedExcelComment {
  cellRef: string;
  format: "note" | "threaded";
  author?: string;
  body: string;
}

export interface ExcelBaselineParseResult {
  fileName: string;
  sheetNames: string[];
  rows: TimelineRow[];
  entries: TimelineEntry[];
  comments: ParsedExcelComment[];
  warnings: string[];
  source: Extract<DataSource, "excel">;
}

export interface IExcelBaselineAdapter {
  parseWorkbook(buffer: ArrayBuffer, fileName: string): Promise<ExcelBaselineParseResult>;
}
