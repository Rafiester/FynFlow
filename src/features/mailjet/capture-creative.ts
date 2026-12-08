import type { CachedCreative } from "./creative-model";
import { CREATIVE_BOX, type CapturedCreative } from "./campaign-report-model";

type Box = { top: number; bottom: number };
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

function visibleBox(element: Element): Box | null {
  const { height, width, top, bottom } = element.getBoundingClientRect();
  const style = element.ownerDocument.defaultView!.getComputedStyle(element);
  return height > 1 &&
    width > 1 &&
    style.visibility !== "hidden" &&
    style.opacity !== "0"
    ? { top, bottom }
    : null;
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

function ctaBoundary(doc: Document, boxes: ReturnType<typeof contentBoxes>) {
  const paint = (color: string) =>
    color !== "transparent" && color !== "rgba(0, 0, 0, 0)";
  const candidates = [...doc.querySelectorAll("a")].flatMap((anchor) => {
    const label = anchor.textContent?.trim();
    const box = visibleBox(anchor);
    if (!label || !box || FOOTER.test(label) || anchor.querySelector("img"))
      return [];
    const style = doc.defaultView!.getComputedStyle(anchor);
    const cell = anchor.closest("td");
    const cellStyle = cell && doc.defaultView!.getComputedStyle(cell);
    const hasPadding =
      Number.parseFloat(style.paddingLeft) >= 6 ||
      Number.parseFloat(cellStyle?.paddingLeft ?? "") >= 8;
    if (
      (hasPadding &&
        (paint(style.backgroundColor) ||
          (cellStyle && paint(cellStyle.backgroundColor)))) ||
      (hasPadding && Number.parseFloat(style.borderTopWidth) > 0)
    )
      return [box];
    return [];
  });
  const button = candidates.length === 1 ? candidates[0] : null;
  if (!button) return null;

  const bottom = Math.ceil(button.bottom + 10);
  const following = boxes.filter((box) => box.top >= button.bottom - 1);
  if (!following.length || following.some((box) => !box.footer)) return null;
  if (boxes.some((box) => box.top < bottom && box.bottom > bottom)) return null;
  return bottom;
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
    const throughCta = ctaBoundary(doc, boxes);
    const preferredEnd = throughCta ?? fullEnd;
    const legibleEnd =
      top + Math.floor((width * (CREATIVE_BOX.h / CREATIVE_BOX.w)) / 0.64);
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
    const visible = await capture(excerptEnd ?? preferredEnd);
    const full =
      tooLong && (excerptEnd ?? preferredEnd) < fullEnd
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
