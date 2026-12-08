import {
  defaultTreeAdapter,
  parse,
  serialize,
  type DefaultTreeAdapterTypes,
} from "parse5";
import { creativeImageLoader, staticMailjetImage } from "./creative-images";

const tags = new Set(
  "html head body style table thead tbody tfoot tr td th colgroup col caption center div span p br hr h1 h2 h3 h4 h5 h6 a img b i em strong u s del small big sup sub font blockquote pre ul ol li dl dd dt abbr".split(
    " ",
  ),
);
const attributes = new Set(
  "style class id align valign width height bgcolor color border cellspacing cellpadding colspan rowspan dir lang role aria-label alt title face size nowrap".split(
    " ",
  ),
);
const policy =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const MAX_ASSETS = 32;
const MAX_EMBEDDED = 4_000_000;

function removeCssResources(css: string) {
  // CSP independently blocks every CSS network request, including escaped URLs.
  return css
    .replace(/@import\b[^;{}]*;?/gi, "")
    .replace(/\burl\s*\([^)]*\)/gi, "none");
}

export async function renderMailjetCreative(
  html: string | null,
  text: string | null,
  loadImage = creativeImageLoader(),
) {
  const document = parse(html ?? "");
  const images = new Map<string, DefaultTreeAdapterTypes.Element[]>();
  let omittedImages = 0;
  let desktopWidth = 640;

  function scrub(parent: DefaultTreeAdapterTypes.ParentNode) {
    for (const child of [...parent.childNodes]) {
      if (child.nodeName === "#text" || child.nodeName === "#documentType")
        continue;
      if (
        !("tagName" in child) ||
        !tags.has(child.tagName) ||
        child.namespaceURI !== "http://www.w3.org/1999/xhtml"
      ) {
        defaultTreeAdapter.detachNode(child);
        continue;
      }
      const original = new Map(
        child.attrs.map(({ name, value }) => [name, value]),
      );
      child.attrs = child.attrs.filter(
        ({ namespace, name }) => !namespace && attributes.has(name),
      );

      if (child.tagName === "table") {
        const width = Number(
          original.get("width") ??
            /(?:^|;)\s*(?:max-)?width\s*:\s*(\d+)px/i.exec(
              original.get("style") ?? "",
            )?.[1],
        );
        if (width >= 520 && width <= 760 && desktopWidth === 640)
          desktopWidth = width;
      }

      if (child.tagName === "img") {
        const source = staticMailjetImage(original.get("src") ?? "");
        const pixel =
          ["width", "height"].some((attr) =>
            /^\s*[01](?:px)?\s*$/i.test(original.get(attr) ?? ""),
          ) ||
          /(?:display\s*:\s*none|visibility\s*:\s*hidden|(?:width|height)\s*:\s*[01]px\b)/i.test(
            original.get("style") ?? "",
          );
        if (pixel) {
          omittedImages++;
          defaultTreeAdapter.detachNode(child);
          continue;
        }
        if (
          !source ||
          (!images.has(source.href) && images.size >= MAX_ASSETS)
        ) {
          omittedImages++;
        } else {
          const elements = images.get(source.href) ?? [];
          elements.push(child);
          images.set(source.href, elements);
        }
      }

      const inline = child.attrs.find(({ name }) => name === "style");
      if (inline) inline.value = removeCssResources(inline.value);
      if (child.tagName === "style") {
        for (const node of child.childNodes) {
          if ("value" in node) node.value = removeCssResources(node.value);
        }
      }
      scrub(child);
    }
  }
  scrub(document);
  const root = document.childNodes.find(
    (child): child is DefaultTreeAdapterTypes.Element =>
      "tagName" in child && child.tagName === "html",
  )!;
  const head = root.childNodes.find(
    (child): child is DefaultTreeAdapterTypes.Element =>
      "tagName" in child && child.tagName === "head",
  )!;
  const body = root.childNodes.find(
    (child): child is DefaultTreeAdapterTypes.Element =>
      "tagName" in child && child.tagName === "body",
  )!;
  const safeHead = defaultTreeAdapter.createElement(
    "head",
    root.namespaceURI,
    [],
  );
  defaultTreeAdapter.insertBefore(root, safeHead, head);
  for (const attrs of [
    [
      { name: "http-equiv", value: "Content-Security-Policy" },
      { name: "content", value: policy },
    ],
    [
      { name: "name", value: "viewport" },
      { name: "content", value: "width=device-width, initial-scale=1" },
    ],
  ]) {
    defaultTreeAdapter.appendChild(
      safeHead,
      defaultTreeAdapter.createElement("meta", root.namespaceURI, attrs),
    );
  }
  for (const child of [...head.childNodes]) {
    defaultTreeAdapter.detachNode(child);
    defaultTreeAdapter.appendChild(safeHead, child);
  }
  defaultTreeAdapter.detachNode(head);
  if (!html && text) {
    const pre = defaultTreeAdapter.createElement("pre", root.namespaceURI, [
      { name: "style", value: "white-space:pre-wrap" },
    ]);
    defaultTreeAdapter.insertText(pre, text);
    defaultTreeAdapter.appendChild(body, pre);
  }

  let embedded = 0;
  let renderedImages = 0;
  const entries = [...images];
  for (let index = 0; index < entries.length; index += 3) {
    await Promise.all(
      entries.slice(index, index + 3).map(async ([url, elements]) => {
        const image =
          embedded < MAX_EMBEDDED ? await loadImage(new URL(url)) : null;
        if (
          !image ||
          embedded + image.length * elements.length > MAX_EMBEDDED
        ) {
          omittedImages += elements.length;
          return;
        }
        embedded += image.length * elements.length;
        renderedImages += elements.length;
        for (const element of elements)
          element.attrs.push({ name: "src", value: image });
      }),
    );
  }
  return {
    html: serialize(document),
    desktopWidth,
    omittedImages,
    renderedImages,
  };
}
