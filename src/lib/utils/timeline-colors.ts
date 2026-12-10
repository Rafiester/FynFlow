import { normalizeHexColor } from "@/lib/utils/status-colors";

export const NO_COLOR_OVERRIDE = "none" as const;

export interface TimelineColorSwatch {
  id: "green" | "blue" | "yellow" | "red" | "purple" | "neutral" | "teal";
  label: string;
  lightBg: string;
  darkBg: string;
}

export const TIMELINE_COLOR_PALETTE: TimelineColorSwatch[] = [
  { id: "green", label: "Green", lightBg: "#BAF3DB", darkBg: "#164B35" },
  { id: "blue", label: "Blue", lightBg: "#CCE0FF", darkBg: "#09326C" },
  { id: "yellow", label: "Yellow", lightBg: "#FFF0B3", darkBg: "#533F04" },
  { id: "red", label: "Red", lightBg: "#FFD5D2", darkBg: "#5D1F1A" },
  { id: "purple", label: "Purple", lightBg: "#EED7FC", darkBg: "#352C63" },
  { id: "neutral", label: "Neutral", lightBg: "#DCDFE4", darkBg: "#2C333A" },
  { id: "teal", label: "Teal", lightBg: "#C6EDFB", darkBg: "#164555" },
];

const SWATCH_BY_LIGHT_HEX = new Map(
  TIMELINE_COLOR_PALETTE.map((swatch) => [swatch.lightBg, swatch]),
);

const SWATCH_BY_ID = new Map(
  TIMELINE_COLOR_PALETTE.map((swatch) => [swatch.id, swatch]),
);

export function normalizeCellColorValue(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === NO_COLOR_OVERRIDE) return NO_COLOR_OVERRIDE;
  return normalizeHexColor(trimmed);
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return { h: 0, s: 0, l };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

/**
 * Display-layer color normalizer: maps stored manual hex or saturated Excel fills
 * into soft Atlassian-inspired light/dark surface tokens without modifying stored records.
 */
export function resolveTimelineDisplayColor(
  rawHex: string | null | undefined,
): TimelineColorSwatch | null {
  const normalized = normalizeCellColorValue(rawHex);
  if (!normalized || normalized === NO_COLOR_OVERRIDE) return null;

  const exact = SWATCH_BY_LIGHT_HEX.get(normalized);
  if (exact) return exact;

  const r = parseInt(normalized.slice(1, 3), 16);
  const g = parseInt(normalized.slice(3, 5), 16);
  const b = parseInt(normalized.slice(5, 7), 16);
  const { h, s, l } = rgbToHsl(r, g, b);

  if (l > 0.97 && s < 0.15) return null;
  if (s < 0.14) return SWATCH_BY_ID.get("neutral")!;
  if (h < 22 || h >= 332) return SWATCH_BY_ID.get("red")!;
  if (h < 68) return SWATCH_BY_ID.get("yellow")!;
  if (h < 158) return SWATCH_BY_ID.get("green")!;
  if (h < 198) return SWATCH_BY_ID.get("teal")!;
  if (h < 258) return SWATCH_BY_ID.get("blue")!;
  return SWATCH_BY_ID.get("purple")!;
}

/** Resolves effective raw fill hex (`#RRGGBB` or `null` when unset/cleared) for export or styling. */
export function resolveEffectiveCellFillHex(
  cellColorOverride: string | null | undefined,
  importedFillHex: string | null | undefined,
): string | null {
  const manual = normalizeCellColorValue(cellColorOverride);
  if (manual === NO_COLOR_OVERRIDE) return null;
  if (manual) return manual;
  return normalizeHexColor(importedFillHex ?? "") ?? null;
}
