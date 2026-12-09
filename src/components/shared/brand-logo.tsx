import React from "react";
import { cn } from "@/lib/utils/cn";

export function BrandLogoMark({
  size = "md",
  className,
}: {
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const dimensions =
    size === "sm"
      ? "h-7 w-7 rounded-control text-subsection"
      : size === "lg"
        ? "h-10 w-10 rounded-panel text-section"
        : "h-8 w-8 rounded-panel text-subsection";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-brand font-semibold leading-none text-brand-ink select-none",
        dimensions,
        className,
      )}
      aria-hidden="true"
    >
      F
    </span>
  );
}

export function BrandLogo({
  compact = false,
  subtitle,
  size = "md",
  className,
}: {
  compact?: boolean;
  subtitle?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2.5", className)}>
      <BrandLogoMark size={compact ? "md" : size} />
      {!compact ? (
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-subsection font-semibold tracking-tight text-foreground">
            FynFlow
          </span>
          {subtitle ? (
            <span className="block truncate text-support font-normal text-muted-foreground">
              {subtitle}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
