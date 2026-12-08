"use client";

import React from "react";
import { cn } from "@/lib/utils/cn";

export type KpiAnimationVariant = "pop" | "clock" | "alert";

/**
 * Complete, crisp Lucide SVG icon with a subtle play-once staggered entrance
 * animation that respects prefers-reduced-motion and holds its final frame.
 */
export const AnimatedKpiIcon = React.memo(function AnimatedKpiIcon({
  icon: Icon,
  variant = "pop",
  delayMs = 0,
  className,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  variant?: KpiAnimationVariant;
  delayMs?: number;
  className?: string;
}) {
  const animClass =
    variant === "clock"
      ? "pm-kpi-icon-clock"
      : variant === "alert"
        ? "pm-kpi-icon-alert"
        : "pm-kpi-icon-pop";

  return (
    <span
      aria-hidden="true"
      style={{ animationDelay: `${delayMs}ms` }}
      className={cn(
        "inline-flex items-center justify-center pointer-events-none select-none",
        animClass
      )}
    >
      <Icon className={cn("h-5 w-5", className)} aria-hidden={true} />
    </span>
  );
});

/**
 * Complete, recognizable static FynFlow Red checklist clipboard illustration.
 * Rendered immediately as the fallback for `welcome.json` while loading,
 * when `prefers-reduced-motion` is enabled, or if Lottie fails to load.
 */
export const WelcomeIllustrationSvg = React.memo(
  function WelcomeIllustrationSvg() {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 140 112"
        className="h-full w-full"
        aria-hidden="true"
      >
        {/* Soft circular ambient FynFlow Red halo */}
        <circle cx="70" cy="58" r="45" fill="#EF4444" fillOpacity="0.08" />

        {/* Clipboard card */}
        <rect
          x="36"
          y="21"
          width="66"
          height="76"
          rx="9"
          fill="#EF4444"
          fillOpacity="0.08"
          stroke="#EF4444"
          strokeWidth="2"
        />

        {/* Top binder clip pill */}
        <rect x="55" y="17" width="28" height="10" rx="4.5" fill="#EF4444" />

        {/* Row 1 */}
        <rect
          x="45.25"
          y="38.25"
          width="9.5"
          height="9.5"
          rx="2.2"
          fill="#EF4444"
          fillOpacity="0.14"
        />
        <path
          d="M47.5 43 L49.6 45 L52.7 41"
          fill="none"
          stroke="#DC2626"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1="61"
          y1="43"
          x2="88"
          y2="43"
          stroke="#FCA5A5"
          strokeWidth="4.4"
          strokeLinecap="round"
        />

        {/* Row 2 */}
        <rect
          x="45.25"
          y="54.25"
          width="9.5"
          height="9.5"
          rx="2.2"
          fill="#EF4444"
          fillOpacity="0.14"
        />
        <path
          d="M47.5 59 L49.6 61 L52.7 57"
          fill="none"
          stroke="#DC2626"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1="61"
          y1="59"
          x2="84"
          y2="59"
          stroke="#FCA5A5"
          strokeWidth="4.4"
          strokeLinecap="round"
        />

        {/* Row 3 */}
        <rect
          x="45.25"
          y="70.25"
          width="9.5"
          height="9.5"
          rx="2.2"
          fill="#EF4444"
          fillOpacity="0.14"
        />
        <path
          d="M47.5 75 L49.6 77 L52.7 73"
          fill="none"
          stroke="#DC2626"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <line
          x1="61"
          y1="75"
          x2="80"
          y2="75"
          stroke="#C7D2FE"
          strokeWidth="4.4"
          strokeLinecap="round"
        />

        {/* Bottom-right FynFlow Red completion badge */}
        <circle cx="99" cy="86" r="14" fill="#EF4444" />
        <path
          d="M93.8 86.2 L97.5 90 L104.8 82.4"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Corner "+" sparkles */}
        <g stroke="#EF4444" strokeWidth="1.8" strokeLinecap="round" opacity="0.8">
          <line x1="18" y1="35.5" x2="18" y2="44.5" />
          <line x1="13.5" y1="40" x2="22.5" y2="40" />
        </g>
        <g stroke="#DC2626" strokeWidth="1.8" strokeLinecap="round" opacity="0.85">
          <line x1="122" y1="23" x2="122" y2="33" />
          <line x1="117" y1="28" x2="127" y2="28" />
        </g>
      </svg>
    );
  }
);
