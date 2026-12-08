import { canvasPng, captureCreative } from "./capture-creative";
import {
  CREATIVE_BOX,
  REPORT_HEIGHT,
  REPORT_WIDTH,
  REPORT_HEADERS,
  REPORT_NOTE,
  STATISTICS_BOX,
  TABLE_COLUMNS,
  type CampaignReport,
  type PreparedCampaignReport,
} from "./campaign-report-model";
import type { CreativeResult } from "./creative-model";

const DARK = "#202638";
const SECONDARY = "#566175";
const BORDER = "#dbe0ea";
const HIGHLIGHT = "#eef0ff";
const TABLE_TOP = 126;
const ROW_HEIGHT = 63;
const LONG_LABEL = "Creative excerpt · full email available separately";
export type ExportKind = "report" | "creative" | "statistics" | "pptx" | "zip";

export async function prepareReports(
  reports: CampaignReport[],
  lookup: (id: string) => Promise<CreativeResult>,
  onProgress: (completed: number) => void,
): Promise<PreparedCampaignReport[]> {
  const prepared: PreparedCampaignReport[] = [];
  for (let index = 0; index < reports.length; index += 2) {
    // Bound Mailjet calls while rendering browser canvases one at a time.
    const pair = reports.slice(index, index + 2);
    const sources = await Promise.allSettled(pair.map(({ id }) => lookup(id)));
    for (const [position, report] of pair.entries()) {
      const source = sources[position]!;
      try {
        if (source.status === "rejected") throw source.reason;
        if (source.value.status === "unavailable") {
          prepared.push({ report, reason: source.value.reason });
        } else {
          prepared.push({
            report,
            creative: await captureCreative(source.value.creative),
          });
        }
      } catch (error) {
        prepared.push({
          report,
          reason:
            error instanceof Error
              ? error.message
              : "The original creative could not be prepared.",
        });
      }
      onProgress(prepared.length);
    }
  }
  return prepared;
}

function surface(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Image export is unavailable in this browser.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  return { canvas, context };
}

async function reportFont() {
  const family =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--font-poppins")
      .trim() || "Arial, sans-serif";
  await Promise.all([
    document.fonts.load(`400 25px ${family}`),
    document.fonts.load(`600 35px ${family}`),
  ]);
  await document.fonts.ready;
  return family;
}

function drawText(
  context: CanvasRenderingContext2D,
  content: string,
  x: number,
  y: number,
  font: string,
  color = DARK,
  alignment: CanvasTextAlign = "left",
  maxWidth?: number,
) {
  context.font = font;
  context.fillStyle = color;
  context.textBaseline = "middle";
  context.textAlign = alignment;
  context.fillText(content, x, y, maxWidth);
}

function drawStatistics(
  context: CanvasRenderingContext2D,
  report: CampaignReport,
  x: number,
  family: string,
) {
  const { w } = STATISTICS_BOX;
  drawText(
    context,
    report.publishDate,
    x,
    73,
    `600 38px ${family}`,
    DARK,
    "left",
    w,
  );
  const rows = [REPORT_HEADERS, ...report.rows];
  rows.forEach((row, i) => {
    const y = TABLE_TOP + i * ROW_HEIGHT;
    if (i <= 1) {
      context.fillStyle = i === 1 ? HIGHLIGHT : "#f4f6f9";
      context.fillRect(x, y, w, ROW_HEIGHT);
    }
    let left = x;
    row.forEach((value, column) => {
      const span = w * TABLE_COLUMNS[column]!;
      context.strokeStyle = BORDER;
      context.lineWidth = 1;
      context.strokeRect(left + 0.5, y + 0.5, span, ROW_HEIGHT);
      drawText(
        context,
        value,
        column ? left + span - 22 : left + 22,
        y + ROW_HEIGHT / 2,
        `${i <= 1 ? 600 : 400} 28px ${family}`,
        DARK,
        column ? "right" : "left",
        span - 44,
      );
      left += span;
    });
  });
  drawText(
    context,
    "Notes: Campaign statistics are dynamic and may change as",
    x,
    869,
    `400 24px ${family}`,
    SECONDARY,
  );
  drawText(
    context,
    "recipients continue to open and interact with sent emails.",
    x,
    907,
    `400 24px ${family}`,
    SECONDARY,
  );
  drawText(
    context,
    `Statistics retrieved: ${report.statsRetrievedAt}`,
    x,
    971,
    `400 19px ${family}`,
    SECONDARY,
  );
}

function imageBounds(width: number, height: number, long: boolean) {
  const { x, y, w, h } = CREATIVE_BOX;
  const scale = Math.min(w / width, (h - (long ? 49 : 0)) / height);
  return {
    x: x + (w - width * scale) / 2,
    y,
    w: width * scale,
    h: height * scale,
  };
}

export async function reportPng(
  prepared: PreparedCampaignReport,
  statisticsOnly = false,
) {
  const family = await reportFont();
  const { canvas, context } = surface(
    statisticsOnly ? STATISTICS_BOX.w + 96 : REPORT_WIDTH,
    REPORT_HEIGHT,
  );
  drawStatistics(
    context,
    prepared.report,
    statisticsOnly ? 48 : STATISTICS_BOX.x,
    family,
  );
  if (!statisticsOnly) {
    if (prepared.creative?.image) {
      const { image, width, height, fullImage } = prepared.creative;
      const bounds = imageBounds(width, height, Boolean(fullImage));
      const bitmap = await createImageBitmap(image!);
      try {
        context.drawImage(bitmap, bounds.x, bounds.y, bounds.w, bounds.h);
      } finally {
        bitmap.close();
      }
      if (fullImage)
        drawText(
          context,
          LONG_LABEL,
          CREATIVE_BOX.x + CREATIVE_BOX.w / 2,
          1010,
          `400 21px ${family}`,
          SECONDARY,
          "center",
        );
    } else {
      drawText(
        context,
        prepared.creative?.fullImage
          ? "Creative exceeds slide height"
          : "Statistics only",
        CREATIVE_BOX.x + 32,
        120,
        `600 31px ${family}`,
      );
      drawText(
        context,
        prepared.creative?.fullImage
          ? "See the full creative PNG"
          : "Original email creative unavailable",
        CREATIVE_BOX.x + 32,
        173,
        `400 24px ${family}`,
        SECONDARY,
      );
    }
  }
  return canvasPng(canvas);
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function presentation(reports: PreparedCampaignReport[]) {
  const { default: PptxGenJS } = await import("pptxgenjs");
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = "Email Marketing Report";
  const inch = (pixels: number) => pixels / 144;
  for (const { report, creative, reason } of reports) {
    const slide = deck.addSlide();
    slide.background = { color: "FFFFFF" };
    const text = (
      value: string,
      x: number,
      y: number,
      w: number,
      h: number,
      fontSize: number,
      options = {},
    ) =>
      slide.addText(value, {
        x: inch(x),
        y: inch(y),
        w: inch(w),
        h: inch(h),
        fontFace: "Arial",
        fontSize,
        color: "202638",
        margin: 0,
        valign: "middle",
        ...options,
      });
    if (creative?.image) {
      const box = imageBounds(
        creative.width,
        creative.height,
        Boolean(creative.fullImage),
      );
      slide.addImage({
        data: await dataUrl(creative.image),
        x: inch(box.x),
        y: inch(box.y),
        w: inch(box.w),
        h: inch(box.h),
        altText: `Original email creative for ${report.name}`,
      });
      if (creative.fullImage)
        text(LONG_LABEL, CREATIVE_BOX.x, 986, CREATIVE_BOX.w, 40, 10, {
          align: "center",
          color: "566175",
        });
    } else {
      text(
        creative?.fullImage
          ? "Creative exceeds slide height"
          : "Statistics only",
        CREATIVE_BOX.x + 32,
        94,
        680,
        46,
        18,
        {
          bold: true,
        },
      );
      text(
        creative?.fullImage
          ? "See the full creative PNG"
          : "Original email creative unavailable",
        CREATIVE_BOX.x + 32,
        147,
        680,
        46,
        13,
        { color: "566175" },
      );
    }

    const { x, w } = STATISTICS_BOX;
    text(report.publishDate, x, 49, w, 55, 22, { bold: true });
    slide.addTable(
      [REPORT_HEADERS, ...report.rows].map((row, i) =>
        row.map((value, column) => ({
          text: value,
          options: {
            align: column ? ("right" as const) : ("left" as const),
            bold: i <= 1,
            ...(i <= 1
              ? { fill: { color: i === 1 ? "EEF0FF" : "F4F6F9" } }
              : {}),
          },
        })),
      ),
      {
        x: inch(x),
        y: inch(TABLE_TOP),
        w: inch(w),
        colW: TABLE_COLUMNS.map((ratio) => inch(ratio * w)),
        rowH: inch(ROW_HEIGHT),
        autoPage: false,
        fontFace: "Arial",
        fontSize: 15.5,
        color: "202638",
        margin: [5, 9, 5, 9],
        border: { type: "solid", color: "DBE0EA", pt: 0.55 },
        valign: "middle",
      },
    );
    text(REPORT_NOTE, x, 839, w, 105, 12, { color: "566175" });
    slide.addNotes(
      `${report.name}\nStatistics retrieved: ${report.statsRetrievedAt}\n${reason ?? (creative?.fullImage ? LONG_LABEL : "")}`,
    );
  }
  const output = await deck.write({ outputType: "blob" });
  if (!(output instanceof Blob))
    throw new Error("Could not generate the PowerPoint file.");
  return output;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function zipReports(
  entries: PreparedCampaignReport[],
  companionsOnly: boolean,
  excluded: PreparedCampaignReport[] = [],
) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const item of entries) {
    if (!companionsOnly)
      zip.file(`${item.report.filename}.png`, await reportPng(item));
    if (item.creative?.fullImage)
      zip.file(
        `Full_Creatives/${item.report.filename}_Creative.png`,
        item.creative.fullImage,
      );
  }
  const snapshot = [...entries, ...excluded].map(({ report, reason }) =>
    [
      report.name,
      report.publishDate,
      `Statistics retrieved: ${report.statsRetrievedAt}`,
      reason ? `Creative unavailable: ${reason}` : "",
      excluded.some((item) => item.report.id === report.id)
        ? "Excluded by the available-creatives-only selection."
        : "",
    ]
      .filter(Boolean)
      .join(" | "),
  );
  zip.file("Report_Snapshot.txt", snapshot.join("\n"));
  return zip.generateAsync({ type: "blob" });
}

export async function exportReport(
  kind: ExportKind,
  entries: PreparedCampaignReport[],
  filename: string,
  excluded: PreparedCampaignReport[] = [],
) {
  const first = entries[0];
  if (!first) return;
  if (kind === "pptx")
    downloadBlob(await presentation(entries), `${filename}.pptx`);
  else if (kind === "zip")
    downloadBlob(await zipReports(entries, false, excluded), `${filename}.zip`);
  else if (kind === "report")
    downloadBlob(await reportPng(first), `${filename}_Report.png`);
  else if (kind === "statistics")
    downloadBlob(await reportPng(first, true), `${filename}_Statistics.png`);
  else {
    const image = first.creative?.fullImage ?? first.creative?.image;
    if (image) downloadBlob(image, `${filename}_Creative.png`);
  }
}

export async function exportFullCreatives(
  entries: PreparedCampaignReport[],
  filename: string,
) {
  downloadBlob(
    await zipReports(
      entries.filter(({ creative }) => creative?.fullImage),
      true,
    ),
    `${filename}_Full_Creatives.zip`,
  );
}
