"use client";

import React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export function SettingsRow({
  label,
  description,
  supporting,
  htmlFor,
  disabled,
  className,
  controlClassName,
  children,
}: {
  label: string;
  description?: string;
  supporting?: string;
  htmlFor?: string;
  disabled?: boolean;
  className?: string;
  controlClassName?: string;
  children: React.ReactNode;
}) {
  const LabelTag = htmlFor ? "label" : "div";

  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
        disabled && "opacity-60",
        className,
      )}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <LabelTag
          {...(htmlFor ? { htmlFor } : {})}
          className="block text-[13px] font-medium leading-snug text-foreground"
        >
          {label}
        </LabelTag>
        {description ? (
          <p className="text-xs font-normal leading-relaxed text-muted-foreground">
            {description}
          </p>
        ) : null}
        {supporting ? (
          <p className="pt-0.5 text-[11.5px] text-muted-foreground">
            {supporting}
          </p>
        ) : null}
      </div>
      <div
        className={cn(
          "flex shrink-0 items-center sm:justify-end",
          controlClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function SettingsSectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold leading-snug text-foreground">
          {title}
        </h2>
        {description ? (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

type ThemeOption = "light" | "dark" | "system";

function LightPreviewSurface() {
  return (
    <div className="flex h-full w-full overflow-hidden rounded-[6px] border border-[#e5e5e5] bg-[#fafafa]">
      <div className="flex w-7 shrink-0 flex-col gap-1.5 border-r border-[#e5e5e5] bg-white p-1.5">
        <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ef4444]" />
        <span className="h-1 w-full rounded-full bg-[#e5e5e5]" />
        <span className="h-1 w-3/4 rounded-full bg-[#e5e5e5]" />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2">
        <div className="h-2 w-1/2 rounded-full bg-[#171717]/80" />
        <div className="flex-1 rounded-[4px] border border-[#e5e5e5] bg-white p-1.5">
          <div className="h-1.5 w-2/3 rounded-full bg-[#d4d4d4]" />
          <div className="mt-1 h-1.5 w-1/2 rounded-full bg-[#e5e5e5]" />
        </div>
      </div>
    </div>
  );
}

function DarkPreviewSurface() {
  return (
    <div className="flex h-full w-full overflow-hidden rounded-[6px] border border-[#2e2e2e] bg-[#121212]">
      <div className="flex w-7 shrink-0 flex-col gap-1.5 border-r border-[#2e2e2e] bg-[#171717] p-1.5">
        <span className="h-2.5 w-2.5 rounded-[3px] bg-[#ef4444]" />
        <span className="h-1 w-full rounded-full bg-[#2e2e2e]" />
        <span className="h-1 w-3/4 rounded-full bg-[#2e2e2e]" />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-2">
        <div className="h-2 w-1/2 rounded-full bg-[#fafafa]/80" />
        <div className="flex-1 rounded-[4px] border border-[#2e2e2e] bg-[#1c1c1c] p-1.5">
          <div className="h-1.5 w-2/3 rounded-full bg-[#404040]" />
          <div className="mt-1 h-1.5 w-1/2 rounded-full bg-[#2e2e2e]" />
        </div>
      </div>
    </div>
  );
}

export function ThemePreviewSelector({
  value,
  onChange,
}: {
  value: ThemeOption;
  onChange: (next: ThemeOption) => void;
}) {
  const options: { id: ThemeOption; label: string; description: string }[] = [
    { id: "light", label: "Light", description: "Default bright surface" },
    { id: "dark", label: "Dark", description: "Neutral charcoal workspace" },
    { id: "system", label: "System", description: "Matches OS preference" },
  ];

  return (
    <div
      role="radiogroup"
      aria-label="Theme preference"
      className="grid grid-cols-1 gap-3 sm:grid-cols-3"
    >
      {options.map((opt) => {
        const selected = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(opt.id)}
            className={cn(
              "group flex flex-col rounded-[8px] border p-2.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
              selected
                ? "border-primary bg-primary/[0.03] ring-1 ring-primary/30 dark:bg-primary/[0.06]"
                : "border-border bg-surface hover:border-border-strong hover:bg-muted/35",
            )}
          >
            <div className="h-20 w-full overflow-hidden rounded-[6px]">
              {opt.id === "light" ? (
                <LightPreviewSurface />
              ) : opt.id === "dark" ? (
                <DarkPreviewSurface />
              ) : (
                <div className="grid h-full w-full grid-cols-2 overflow-hidden rounded-[6px] border border-border">
                  <div className="overflow-hidden">
                    <LightPreviewSurface />
                  </div>
                  <div className="overflow-hidden">
                    <DarkPreviewSurface />
                  </div>
                </div>
              )}
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-foreground">
                  {opt.label}
                </div>
                <div className="text-[11.5px] text-muted-foreground">
                  {opt.description}
                </div>
              </div>
              <span
                className={cn(
                  "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-surface",
                )}
                aria-hidden="true"
              >
                {selected ? <Check className="size-2.5" /> : null}
              </span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
