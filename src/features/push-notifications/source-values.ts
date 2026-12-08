import { z } from "zod";
import { currentReportPeriod } from "./model";

const safeCount = z.number().int().nonnegative().safe();

const numberPatterns = [
  ["\\.", ","],
  [",", "\\."],
].map(
  ([point, group]) =>
    new RegExp(
      `^(\\d+|[1-9]\\d{0,2}(?:${group}\\d{3})+|[1-9]\\d{0,2}(?:[ \\u00a0\\u202f]\\d{3})+)?(?:${point}(\\d+))?(?:[eE]([+-]?\\d+))?$`,
    ),
);

// A single separator with three following digits can have two meanings.
function parseDecimal(value: string) {
  const interpretations = numberPatterns.flatMap((pattern) => {
    const match = value.match(pattern);
    if (!match || (!match[1] && !match[2])) return [];
    const integer = (match[1] ?? "").replace(/[.,\s]/g, "");
    const fraction = match[2] ?? "";
    const exponent = Number(match[3] ?? 0);
    const digits = integer + fraction;
    return [
      {
        value: Number(`${integer || "0"}.${fraction || "0"}e${exponent}`),
        integral: !/[1-9]/.test(
          digits.slice(Math.max(0, integer.length + exponent)),
        ),
      },
    ];
  });
  const first = interpretations[0];
  return first &&
    interpretations.every(
      (item) => item.value === first.value && item.integral === first.integral,
    )
    ? first
    : null;
}

export function parseCount(raw: string): number | null {
  const parsed = parseDecimal(raw.trim());
  return parsed?.integral && safeCount.safeParse(parsed.value).success
    ? parsed.value
    : null;
}

export function parseSourceCtr(raw: string): number | null {
  const value = raw.trim();
  const percent = value.endsWith("%");
  const parsed =
    parseDecimal(percent ? value.slice(0, -1).trim() : value)?.value ?? null;
  if (parsed === null || !Number.isFinite(parsed)) return null;
  if (percent) return parsed / 100;
  return parsed < 1 ? parsed : null;
}

function calendarDate(year: string, month: string, day: string) {
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const time = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(date)
    ? date
    : null;
}

export function parseSentAt(
  raw: string,
): { display: string; period: string } | null {
  const value = raw.trim();
  const serial = parseDecimal(value)?.value ?? null;
  if (serial !== null && serial >= 1 && serial < 2_958_466) {
    // The reference uses Excel's 1900 date system. Serial 60 is its fictitious leap day.
    if (Math.floor(serial) === 60) return null;
    const origin = Date.UTC(1899, 11, serial < 60 ? 31 : 30);
    const iso = new Date(
      origin + Math.round(serial * 86_400_000),
    ).toISOString();
    return {
      display: iso
        .slice(0, -1)
        .replace("T", " ")
        .replace(/\.000$/, ""),
      period: iso.slice(0, 7),
    };
  }

  const match = value.match(
    /^(?:(\d{4})[-/](\d{1,2})[-/](\d{1,2})|(\d{1,2})[/-](\d{1,2})[/-](\d{4}))(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(?:\s*(AM|PM))?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i,
  );
  if (!match) return null;
  const [
    ,
    isoYear,
    isoMonth,
    isoDay,
    first,
    second,
    slashYear,
    hour,
    minute,
    secondOfMinute,
    fraction,
    meridiem,
    offset,
  ] = match;
  const firstIsDay = Number(first) > 12;
  if (
    !isoYear &&
    !firstIsDay &&
    Number(second) <= 12 &&
    Number(first) !== Number(second)
  )
    return null;
  const date = calendarDate(
    isoYear ?? slashYear ?? "",
    isoMonth ?? (firstIsDay ? second : first) ?? "",
    isoDay ?? (firstIsDay ? first : second) ?? "",
  );
  if (!date) return null;
  const h = Number(hour ?? 0);
  if (
    Number(minute) > 59 ||
    Number(secondOfMinute) > 59 ||
    h > 23 ||
    (meridiem && (h < 1 || h > 12))
  ) {
    return null;
  }
  if (offset) {
    const hours = meridiem
      ? (h % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0)
      : h;
    const iso = `${date}T${String(hours).padStart(2, "0")}:${minute}:${secondOfMinute ?? "00"}${fraction ?? ""}${offset.toUpperCase()}`;
    const instant = Date.parse(iso);
    if (!Number.isFinite(instant)) return null;
    return { display: value, period: currentReportPeriod(new Date(instant)) };
  }
  return { display: value, period: date.slice(0, 7) };
}
