import {
  CLICK_SHARE_LABEL,
  formatCount,
  NO_RANKINGS,
  rankingItemCaption,
  rankingTotalFontSize,
  ZERO_CLICKS,
  type RankingVisual,
} from "./ranking-visual-data";

const WIDTH = 536;
const PADDING = 24;
const GAP = 16;
const SCALE = 3;
const DONUT_SIZE = 272;
const LEGEND_TOP = PADDING + 58 + DONUT_SIZE + 36;
const BODY = "#202638";
const SECONDARY = "#5C667A";
const BORDER = "#E4E7EF";
const MUTED = "#EEF0F5";

function drawText(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  font: string,
  color = BODY,
  align: CanvasTextAlign = "left",
) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(value, x, y);
}

function wrapName(ctx: CanvasRenderingContext2D, name: string, width: number) {
  const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return name.split(/\r\n|[\n\r]/).flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.replaceAll("\t", "    ").split(/( +)/)) {
      if (ctx.measureText(line + word).width <= width) {
        line += word;
        continue;
      }
      if (line.trimEnd()) lines.push(line.trimEnd());
      line = "";
      if (!word.trim()) continue;
      if (ctx.measureText(word).width <= width) {
        line = word;
        continue;
      }
      for (const { segment } of graphemes.segment(word)) {
        if (line && ctx.measureText(line + segment).width > width) {
          lines.push(line);
          line = "";
        }
        line += segment;
      }
    }
    lines.push(line.trimEnd());
    return lines;
  });
}

function drawDonut(
  ctx: CanvasRenderingContext2D,
  ranking: RankingVisual,
  cx: number,
  cy: number,
  font: (size: number, weight?: number) => string,
) {
  const inner = DONUT_SIZE * 0.31;
  const outer = DONUT_SIZE * 0.485;
  const mid = (inner + outer) / 2;
  const circle = Math.PI * 2;
  const segments = ranking.items.filter(({ clicked }) => clicked > 0);
  let angle = -Math.PI / 2;
  if (segments.length === 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, mid, 0, circle);
    ctx.lineWidth = outer - inner;
    ctx.strokeStyle = MUTED;
    ctx.stroke();
  }
  for (const segment of segments) {
    const end = angle + circle * segment.share;
    ctx.beginPath();
    ctx.arc(cx, cy, outer, angle, end);
    ctx.arc(cx, cy, inner, end, angle, true);
    ctx.closePath();
    ctx.fillStyle = segment.fill;
    ctx.fill();
    if (segments.length > 1) {
      ctx.lineJoin = "round";
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
    }
    angle = end;
  }

  angle = -Math.PI / 2;
  for (const segment of segments) {
    const sweep = circle * segment.share;
    const middle = angle + sweep / 2;
    if (segment.labelOnSegment) {
      drawText(
        ctx,
        segment.shareLabel,
        cx + Math.cos(middle) * mid,
        cy + Math.sin(middle) * mid,
        font(12, 600),
        segment.ink,
        "center",
      );
    }
    angle += sweep;
  }
  drawText(
    ctx,
    ranking.totalLabel,
    cx,
    cy - 8,
    font(rankingTotalFontSize(ranking.totalLabel), 600),
    BODY,
    "center",
  );
  drawText(
    ctx,
    "Total Clicks",
    cx,
    cy + 18,
    font(11, 500),
    SECONDARY,
    "center",
  );
}

export async function downloadRankingVisuals(
  rankings: RankingVisual[],
  period: string,
) {
  const family =
    getComputedStyle(document.documentElement)
      .getPropertyValue("--font-geist-sans")
      .trim() || "Geist, Arial, sans-serif";
  const font = (size: number, weight = 400) => `${weight} ${size}px ${family}`;
  const names = rankings
    .flatMap(({ items }) => items.map(({ name }) => name))
    .join(" ");
  await Promise.all([
    document.fonts.load(font(14), names || "Notifications"),
    document.fonts.load(font(12, 500)),
    document.fonts.load(font(18, 600)),
  ]);
  await document.fonts.ready;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image export is unavailable in this browser.");
  const periodLabel = new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${period}-01T00:00:00Z`));

  const layouts = rankings.map((ranking) => {
    const hasClicks = ranking.total > 0;
    const entries = ranking.items.map((item) => ({
      item,
      count: formatCount.format(item.clicked),
      caption: rankingItemCaption(item, hasClicks),
    }));
    let countWidth = 56;
    for (const { count, caption } of entries) {
      ctx.font = font(14, 600);
      countWidth = Math.max(countWidth, ctx.measureText(count).width);
      ctx.font = font(10);
      countWidth = Math.max(countWidth, ctx.measureText(caption).width);
    }
    const nameX = PADDING + 32;
    const nameWidth = WIDTH - nameX - PADDING - countWidth - 16;
    ctx.font = font(14);
    const rows = entries.map((entry) => {
      const lines = wrapName(ctx, entry.item.name, nameWidth);
      return {
        ...entry,
        lines,
        height: Math.max(38, lines.length * 20 + 12) + 20,
      };
    });
    return {
      ranking,
      rows,
      nameX,
      nameWidth,
      height:
        LEGEND_TOP + rows.reduce((sum, row) => sum + row.height, 0) + PADDING,
    };
  });

  const cardHeight = Math.max(...layouts.map(({ height }) => height));
  const width =
    2 * PADDING + layouts.length * WIDTH + (layouts.length - 1) * GAP;
  const height = 56 + cardHeight + PADDING;
  // Scale exceptional layouts to fit common browser canvas dimension and area limits.
  const scale = Math.min(
    SCALE,
    8192 / Math.max(width, height),
    Math.sqrt(16_000_000 / (width * height)),
  );
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, canvas.width / scale, canvas.height / scale);

  drawText(ctx, periodLabel, PADDING, 30, font(16, 600));
  layouts.forEach(({ ranking, rows, nameX, nameWidth }, index) => {
    ctx.save();
    ctx.translate(PADDING + index * (WIDTH + GAP), 56);
    ctx.beginPath();
    ctx.roundRect(0.5, 0.5, WIDTH - 1, cardHeight - 1, 10);
    ctx.lineWidth = 1;
    ctx.strokeStyle = BORDER;
    ctx.stroke();

    drawText(ctx, ranking.title, PADDING, PADDING + 8, font(18, 600));
    drawText(
      ctx,
      ranking.description,
      PADDING,
      PADDING + 29,
      font(12),
      SECONDARY,
    );
    const chartCenterY = PADDING + 58 + DONUT_SIZE / 2;
    drawDonut(ctx, ranking, WIDTH / 2, chartCenterY, font);
    const caption =
      ranking.total > 0
        ? CLICK_SHARE_LABEL
        : ranking.items.length
          ? ZERO_CLICKS
          : NO_RANKINGS;
    drawText(
      ctx,
      caption,
      WIDTH / 2,
      chartCenterY + DONUT_SIZE / 2 + 12,
      font(11),
      SECONDARY,
      "center",
    );

    let y = LEGEND_TOP;
    for (const { item, lines, height: rowHeight, count, caption } of rows) {
      ctx.fillStyle = BORDER;
      ctx.fillRect(PADDING, y, WIDTH - 2 * PADDING, 1);
      ctx.beginPath();
      ctx.roundRect(PADDING, y + 10, 22, 22, 3);
      ctx.fillStyle = item.fill;
      ctx.fill();
      drawText(
        ctx,
        String(item.rank),
        PADDING + 11,
        y + 21,
        font(11, 600),
        item.ink,
        "center",
      );
      lines.forEach((line, lineIndex) =>
        drawText(ctx, line, nameX, y + 20 + lineIndex * 20, font(14)),
      );
      const barTop = y + 14 + lines.length * 20;
      ctx.beginPath();
      ctx.roundRect(nameX, barTop, nameWidth, 4, 2);
      ctx.fillStyle = MUTED;
      ctx.fill();
      if (item.comparison > 0) {
        ctx.beginPath();
        ctx.roundRect(nameX, barTop, nameWidth * item.comparison, 4, 2);
        ctx.fillStyle = item.fill;
        ctx.fill();
      }
      drawText(
        ctx,
        count,
        WIDTH - PADDING,
        y + 20,
        font(14, 600),
        BODY,
        "right",
      );
      drawText(
        ctx,
        caption,
        WIDTH - PADDING,
        y + 38,
        font(10),
        SECONDARY,
        "right",
      );
      y += rowHeight;
    }
    ctx.restore();
  });

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!blob) throw new Error("Could not create the PNG.");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `push-notifications-${period}-${rankings.length > 1 ? "top-and-bottom" : (rankings[0]?.kind ?? "highlights")}.png`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
