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
      ? "h-7 w-7 rounded-[7px] text-[15px]"
      : size === "lg"
        ? "h-10 w-10 rounded-[9px] text-[20px]"
        : "h-8 w-8 rounded-[8px] text-[16px]";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-brand font-semibold leading-none text-white select-none",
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
          <span className="block truncate text-[16.5px] font-semibold tracking-tight text-foreground">
            FynFlow
          </span>
          {subtitle ? (
            <span className="block truncate text-[12px] font-normal text-muted-foreground">
              {subtitle}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
