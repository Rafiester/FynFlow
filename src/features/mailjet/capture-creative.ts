import type { CachedCreative } from "./creative-model";
import { CREATIVE_BOX, type CapturedCreative } from "./campaign-report-model";

type Box = { top: number; bottom: number };
type Rgb = { r: number; g: number; b: number; a: number };
const FOOTER =
  /^(?:unsubscribe\b|manage (?:email )?preferences\b|privacy policy\b|terms (?:and conditions|of use)\b|view (?:in (?:your )?browser|online)\b|all rights reserved\b|copyright\b|©|you (?:are receiving|received) this email\b|this (?:email|message) (?:was|is) sent\b)/i;

export function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error("Could not create the PNG.")),
      "image/png",
    ),
  );
}

function visibleRect(element: Element) {
  const rect = element.getBoundingClientRect();
  const style = element.ownerDocument.defaultView!.getComputedStyle(element);
  return rect.height > 1 &&
    rect.width > 1 &&
    style.visibility !== "hidden" &&
    style.opacity !== "0"
    ? rect
    : null;
}

function visibleBox(element: Element): Box | null {
  const rect = visibleRect(element);
  return rect ? { top: rect.top, bottom: rect.bottom } : null;
}

function parseRgb(color: string): Rgb | null {
  const match =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i.exec(
      color.trim(),
    );
  if (!match) return null;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] === undefined ? 1 : Number(match[4]),
  };
}

function isVisiblePaint(color: string): boolean {
  const rgb = parseRgb(color);
  if (!rgb || rgb.a <= 0.1) return false;
  return !(rgb.r > 240 && rgb.g > 240 && rgb.b > 240);
}

function isBlueTone(color: string): boolean {
  const rgb = parseRgb(color);
  if (!rgb || rgb.a <= 0.1) return false;
  return rgb.b >= 90 && rgb.b - rgb.r >= 25 && rgb.b >= rgb.g;
}

function contentBoxes(doc: Document) {
  const text = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const boxes: (Box & { footer?: boolean })[] = [];
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    const value = node.textContent?.trim();
    if (!value || !node.parentElement || !visibleBox(node.parentElement))
      continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width > 1 && rect.height > 1) {
        boxes.push({
          top: rect.top,
          bottom: rect.bottom,
          footer: FOOTER.test(value),
        });
      }
    }
  }
  for (const element of doc.querySelectorAll("img[src]")) {
    const box = visibleBox(element);
    if (box) boxes.push(box);
  }
  return boxes;
}

function ctaBoundary(doc: Document, boxes: Box[], top: number) {
  const view = doc.defaultView!;
  type Candidate = {
    box: Box;
    containerBottom?: number;
    priority: number;
  };
  const candidates: Candidate[] = [];

  for (const element of doc.querySelectorAll("a, button, [role='button']")) {
    const rect = visibleRect(element);
    if (!rect || rect.bottom < top + 100) continue;
    const box: Box = { top: rect.top, bottom: rect.bottom };
    const label = element.textContent?.trim() ?? "";

    if (!label && element.querySelector("img")) {
      if (
        rect.top >= top + 180 &&
        rect.height >= 26 &&
        rect.height <= 72 &&
        rect.width >= 90 &&
        rect.width <= 360
      ) {
        candidates.push({ box, priority: 3 });
      }
      continue;
    }

    if (!label || label.length > 60 || FOOTER.test(label)) continue;

    const style = view.getComputedStyle(element);
    const parent = element.parentElement;
    const parentRect = parent ? visibleRect(parent) : null;
    const tightParent =
      parent &&
      parentRect &&
      parent.tagName !== "BODY" &&
      parent.querySelectorAll("a, button").length === 1 &&
      parentRect.height <= rect.height + 24 &&
      parentRect.width <= 440
        ? parent
        : null;
    const parentStyle = tightParent ? view.getComputedStyle(tightParent) : null;

    const cell = element.closest("td");
    const cellRect = cell ? visibleRect(cell) : null;
    const tightCell =
      cell &&
      cellRect &&
      cell.querySelectorAll("a, button").length <= 1 &&
      cellRect.height <= rect.height + 40 &&
      cellRect.width <= 440
        ? cell
        : null;
    const cellStyle = tightCell ? view.getComputedStyle(tightCell) : null;

    const hasPadding =
      Number.parseFloat(style.paddingLeft) >= 6 ||
      Number.parseFloat(style.paddingRight) >= 6 ||
      Number.parseFloat(parentStyle?.paddingLeft ?? "") >= 6 ||
      Number.parseFloat(cellStyle?.paddingLeft ?? "") >= 8 ||
      rect.height >= 28;

    const bgColor = [
      style.backgroundColor,
      parentStyle?.backgroundColor ?? "",
      cellStyle?.backgroundColor ?? "",
    ].find(isVisiblePaint);

    const hasBorder =
      (Number.parseFloat(style.borderTopWidth) > 0 &&
        isVisiblePaint(style.borderTopColor)) ||
      (cellStyle !== null &&
        Number.parseFloat(cellStyle.borderTopWidth) > 0 &&
        isVisiblePaint(cellStyle.borderTopColor));

    if (!hasPadding && !bgColor) continue;
    if (!bgColor && !hasBorder) continue;

    const priority = bgColor ? (isBlueTone(bgColor) ? 0 : 1) : 2;
    const containerBottom =
      cellRect && cellRect.bottom <= rect.bottom + 28
        ? cellRect.bottom
        : parentRect && parentRect.bottom <= rect.bottom + 20
          ? parentRect.bottom
          : undefined;
    candidates.push({ box, containerBottom, priority });
  }

  candidates.sort((a, b) => a.priority - b.priority || a.box.top - b.box.top);

  for (const candidate of candidates) {
    const anchorBottom = Math.max(
      candidate.box.bottom,
      candidate.containerBottom ?? candidate.box.bottom,
    );
    const nextTop = boxes
      .filter((box) => box.top >= candidate.box.bottom - 1)
      .reduce<number | undefined>(
        (min, box) => (min === undefined ? box.top : Math.min(min, box.top)),
        undefined,
      );

    let end = Math.ceil(anchorBottom + 12);
    if (nextTop !== undefined && nextTop > candidate.box.bottom + 1) {
      end = Math.min(end, Math.floor(nextTop - 2));
    }
    end = Math.max(end, Math.ceil(candidate.box.bottom + 2));

    if (!boxes.some((box) => box.top < end && box.bottom > end)) {
      return end;
    }
  }

  return null;
}

function heroSectionEnd(
  doc: Document,
  boxes: Box[],
  top: number,
  width: number,
  legibleEnd: number,
) {
  const heroCap = Math.min(legibleEnd, top + Math.floor(width * 1.15));
  return (
    safeExcerpt(doc, boxes, top, heroCap) ??
    safeExcerpt(doc, boxes, top, legibleEnd)
  );
}

function safeExcerpt(
  doc: Document,
  boxes: Box[],
  top: number,
  desiredEnd: number,
) {
  const candidates = [...doc.querySelectorAll("tr,p,h1,h2,h3,img,a")].flatMap(
    (element) => {
      const box = visibleBox(element);
      return box ? [Math.ceil(box.bottom + 4)] : [];
    },
  );
  return candidates
    .filter(
      (end) =>
        end >= top + 180 &&
        end <= desiredEnd &&
        !boxes.some((box) => box.top < end && box.bottom > end),
    )
    .sort((a, b) => b - a)[0];
}

function captureWindow() {
  const frame = document.createElement("iframe");
  frame.title = "Email creative capture";
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.referrerPolicy = "no-referrer";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  Object.assign(frame.style, {
    position: "fixed",
    left: "-20000px",
    top: "0",
    height: "1000px",
    border: 0,
    pointerEvents: "none",
  });
  return frame;
}

function preventCaptureRequests(doc: Document) {
  // The original CSP also applies to this script-free frame. Remove CSS image
  // sources before the renderer clones computed styles, so its image loader
  // sees only the approved, embedded raster <img> assets.
  const safety = doc.createElement("style");
  safety.textContent =
    "*{background-image:none!important;list-style-image:none!important;} *::before,*::after{content:normal!important;}";
  doc.head.append(safety);
  for (const element of doc.querySelectorAll<HTMLElement>("[style]")) {
    for (const property of [
      "background-image",
      "list-style-image",
      "border-image-source",
      "mask-image",
      "content",
    ]) {
      element.style.setProperty(
        property,
        property === "content" ? "normal" : "none",
        "important",
      );
    }
  }
  for (const node of doc.querySelectorAll("img")) {
    if (
      !/^data:image\/(png|jpeg|gif|webp);base64,/.test(
        node.getAttribute("src") ?? "",
      )
    )
      node.removeAttribute("src");
  }
}

export async function captureCreative(
  creative: CachedCreative,
): Promise<CapturedCreative> {
  const { default: html2canvas } = await import("html2canvas");
  const frame = captureWindow();
  const width = Math.min(800, Math.max(375, creative.desktopWidth));
  frame.style.width = `${width}px`;
  try {
    const loaded = new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(
        () => reject(new Error("Email preview did not finish loading.")),
        15_000,
      );
      frame.addEventListener(
        "load",
        () => {
          clearTimeout(timeout);
          resolve();
        },
        { once: true },
      );
    });
    frame.srcdoc = creative.html;
    document.body.append(frame);
    await loaded;
    const doc = frame.contentDocument;
    if (!doc) throw new Error("Email preview could not be opened for capture.");
    preventCaptureRequests(doc);
    await doc.fonts.ready;
    await Promise.allSettled([...doc.images].map((image) => image.decode()));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    const boxes = contentBoxes(doc);
    const top = boxes.length
      ? Math.max(0, Math.floor(Math.min(...boxes.map((box) => box.top))) - 12)
      : 0;
    // The original document fills the capture frame by default. Use the
    // rendered body and meaningful content to avoid capturing that extra space.
    const fullEnd = Math.ceil(
      Math.max(
        doc.body.getBoundingClientRect().bottom,
        ...boxes.map((box) => box.bottom),
        top + 1,
      ),
    );
    const throughCta = ctaBoundary(doc, boxes, top);
    const legibleEnd =
      top + Math.floor((width * (CREATIVE_BOX.h / CREATIVE_BOX.w)) / 0.64);
    const heroCap = top + Math.floor(width * 1.15);
    const preferredEnd =
      throughCta ??
      (fullEnd > heroCap
        ? (heroSectionEnd(doc, boxes, top, width, legibleEnd) ?? fullEnd)
        : fullEnd);
    const tooLong = preferredEnd > legibleEnd;
    const excerptEnd = tooLong
      ? safeExcerpt(doc, boxes, top, legibleEnd)
      : undefined;
    const capture = async (end: number) => {
      const height = Math.max(1, end - top);
      const scale = Math.min(
        2,
        16000 / height,
        Math.sqrt(24_000_000 / (width * height)),
      );
      const canvas = await html2canvas(doc.documentElement, {
        x: 0,
        y: top,
        width,
        height,
        scale,
        windowWidth: width,
        windowHeight: 1000,
        backgroundColor: "#ffffff",
        logging: false,
        useCORS: false,
        allowTaint: false,
        imageTimeout: 5000,
      });
      return {
        image: await canvasPng(canvas),
        width: canvas.width,
        height: canvas.height,
      };
    };
    if (tooLong && !excerptEnd) {
      const full = await capture(fullEnd);
      return {
        ...full,
        image: null,
        fullImage: full.image,
        croppedToCta: false,
      };
    }
    const finalEnd = excerptEnd ?? preferredEnd;
    const visible = await capture(finalEnd);
    const hasMore = finalEnd < fullEnd - 40;
    const full = hasMore
      ? await capture(fullEnd)
      : tooLong
        ? visible
        : null;
    return {
      ...visible,
      fullImage: full?.image,
      croppedToCta: Boolean(throughCta && !excerptEnd),
    };
  } finally {
    frame.remove();
  }
}
