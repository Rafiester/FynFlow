import type { ActivityStatusMaster } from "@/types/domain";

export const DEFAULT_ACTIVITY_STATUSES: ActivityStatusMaster[] = [
  {
    id: "status-not-started",
    name: "Not Started",
    colorHex: "#71717A",
    order: 1,
    isArchived: false,
  },
  {
    id: "status-on-progress",
    name: "On Progress",
    colorHex: "#2563EB",
    order: 2,
    isArchived: false,
  },
  {
    id: "status-staging",
    name: "Staging",
    colorHex: "#9333EA",
    order: 3,
    isArchived: false,
  },
  {
    id: "status-live",
    name: "Live",
    colorHex: "#15803D",
    order: 4,
    isArchived: false,
  },
  {
    id: "status-pending",
    name: "Pending",
    colorHex: "#DC2626",
    order: 5,
    isArchived: false,
  },
];

export const PRESET_STATUS_COLORS: { label: string; hex: string }[] = [
  { label: "Gray", hex: "#71717A" },
  { label: "Blue", hex: "#2563EB" },
  { label: "Purple", hex: "#9333EA" },
  { label: "Green", hex: "#15803D" },
  { label: "Red", hex: "#DC2626" },
  { label: "Amber", hex: "#D97706" },
  { label: "Teal", hex: "#0D9488" },
  { label: "Indigo", hex: "#4F46E5" },
];

export interface DerivedStatusPalette {
  hex: string;
  lightBg: string;
  lightBorder: string;
  lightText: string;
  darkBg: string;
  darkBorder: string;
  darkText: string;
  excelBgArgb: string;
  excelTextArgb: string;
}

export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  const match = /^#?([0-9a-fA-F]{6})$/.exec(trimmed);
  if (!match) return null;
  return `#${match[1]!.toUpperCase()}`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
      .join("")
  );
}

function mixRgb(
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
  weightA: number
): { r: number; g: number; b: number } {
  const weightB = 1 - weightA;
  return {
    r: a.r * weightA + b.r * weightB,
    g: a.g * weightA + b.g * weightB,
    b: a.b * weightA + b.b * weightB,
  };
}

function relativeLuminance({ r, g, b }: { r: number; g: number; b: number }): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(
  fg: { r: number; g: number; b: number },
  bg: { r: number; g: number; b: number }
): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Choose readable text on a source fill that must remain unchanged. */
export function getContrastingHexText(fill: string): "#000000" | "#FFFFFF" {
  return relativeLuminance(hexToRgb(fill)) >= 0.179 ? "#000000" : "#FFFFFF";
}

/**
 * Derives subtle background, border, and WCAG-accessible text colors
 * for both light/dark UI themes and Excel ARGB exports from any #RRGGBB color.
 */
export function deriveStatusPalette(colorHex: string): DerivedStatusPalette {
  const normalized = normalizeHexColor(colorHex) ?? "#71717A";
  const base = hexToRgb(normalized);
  const white = { r: 255, g: 255, b: 255 };
  const darkSurface = { r: 24, g: 24, b: 27 };

  const lightBgRgb = mixRgb(base, white, 0.11);
  const lightBorderRgb = mixRgb(base, white, 0.28);

  // Ensure >= 4.5:1 contrast for light mode text against lightBg
  let lightTextRgb = { ...base };
  let darkenStep = 0;
  while (contrastRatio(lightTextRgb, lightBgRgb) < 4.5 && darkenStep < 10) {
    darkenStep += 1;
    lightTextRgb = mixRgb(base, { r: 15, g: 15, b: 18 }, 1 - darkenStep * 0.08);
  }

  const darkBgRgb = mixRgb(base, darkSurface, 0.22);
  const darkBorderRgb = mixRgb(base, darkSurface, 0.4);
  let darkTextRgb = mixRgb(base, white, 0.55);
  let lightenStep = 0;
  while (contrastRatio(darkTextRgb, darkBgRgb) < 4.5 && lightenStep < 10) {
    lightenStep += 1;
    darkTextRgb = mixRgb(darkTextRgb, white, 0.8);
  }

  const lightBg = rgbToHex(lightBgRgb.r, lightBgRgb.g, lightBgRgb.b);
  const lightBorder = rgbToHex(
    lightBorderRgb.r,
    lightBorderRgb.g,
    lightBorderRgb.b
  );
  const lightText = rgbToHex(lightTextRgb.r, lightTextRgb.g, lightTextRgb.b);

  return {
    hex: normalized,
    lightBg,
    lightBorder,
    lightText,
    darkBg: rgbToHex(darkBgRgb.r, darkBgRgb.g, darkBgRgb.b),
    darkBorder: rgbToHex(darkBorderRgb.r, darkBorderRgb.g, darkBorderRgb.b),
    darkText: rgbToHex(darkTextRgb.r, darkTextRgb.g, darkTextRgb.b),
    excelBgArgb: `FF${lightBg.slice(1)}`,
    excelTextArgb: `FF${lightText.slice(1)}`,
  };
}
