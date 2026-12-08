"use client";

import React, { useState } from "react";
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import { cn } from "@/lib/utils/cn";

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const monthYearFormat = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

export function formatMonthYearLabel(period: string): string {
  const [year, month] = period.split("-");
  if (!year || !month) return period;
  const date = new Date(`${year}-${month}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? period : monthYearFormat.format(date);
}

export function ReportPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="text-[24px] font-semibold leading-tight tracking-tight text-foreground">
          {title}
        </h2>
        {subtitle ? (
          <div className="mt-1 text-[13.5px] font-normal text-muted-foreground">
            {subtitle}
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </header>
  );
}

export function ReportSectionHeader({
  title,
  description,
  actions,
  headingId,
}: {
  title: string;
  description?: string;
  actions?: React.ReactNode;
  headingId?: string;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h3
          id={headingId}
          className="text-[16.5px] font-semibold leading-snug tracking-tight text-foreground"
        >
          {title}
        </h3>
        {description ? (
          <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

export function ReportMetricCard({
  label,
  value,
  icon: Icon,
  supporting,
  tooltip,
  tooltipLabel,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  supporting?: string;
  tooltip?: string;
  tooltipLabel?: string;
}) {
  return (
    <div className="flex min-h-[104px] flex-col justify-between gap-2 rounded-[10px] border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[13px] font-medium text-muted-foreground">
            {label}
          </span>
          {tooltip ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={tooltipLabel ?? `${label} formula`}
                  className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                >
                  <Info className="size-3.5" aria-hidden="true" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs">{tooltip}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <Icon
          className="size-4 shrink-0 text-muted-foreground/75"
          aria-hidden={true}
        />
      </div>
      <div className="space-y-1">
        <p className="text-[26px] font-semibold leading-none tracking-tight text-foreground tabular-nums">
          {value}
        </p>
        {supporting ? (
          <p className="text-xs font-normal text-muted-foreground tabular-nums">
            {supporting}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function ReportMonthPicker({
  period,
  allMonths = false,
  allowAllMonths = false,
  onSelectPeriod,
  onSelectAllMonths,
  ariaLabel = "Select reporting month",
}: {
  period: string;
  allMonths?: boolean;
  allowAllMonths?: boolean;
  onSelectPeriod: (nextPeriod: string) => void;
  onSelectAllMonths?: () => void;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(
    () => Number(period.slice(0, 4)) || new Date().getUTCFullYear(),
  );
  const selectedYearNum = Number(period.slice(0, 4));
  const selectedMonthNum = Number(period.slice(5, 7));

  return (
    <DropdownMenu
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen && !allMonths) {
          setPickerYear(
            Number(period.slice(0, 4)) || new Date().getUTCFullYear(),
          );
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          aria-label={ariaLabel}
          className="h-[34px] gap-1.5 rounded-[7px] px-3 text-[12.5px] font-medium"
        >
          <Calendar
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <span>{allMonths ? "All Months" : formatMonthYearLabel(period)}</span>
          <ChevronDown
            className="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 p-3">
        <div className="mb-2.5 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Previous year"
            onClick={() => setPickerYear((y) => y - 1)}
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
          </Button>
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {pickerYear}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Next year"
            onClick={() => setPickerYear((y) => y + 1)}
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MONTHS_SHORT.map((label, index) => {
            const monthNumber = index + 1;
            const isSelected =
              !allMonths &&
              pickerYear === selectedYearNum &&
              monthNumber === selectedMonthNum;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  const mm = String(monthNumber).padStart(2, "0");
                  onSelectPeriod(`${pickerYear}-${mm}`);
                  setOpen(false);
                }}
                className={cn(
                  "h-8 rounded-md text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  isSelected
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-muted",
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        {allowAllMonths && onSelectAllMonths ? (
          <div className="mt-2.5 border-t border-border pt-2">
            <button
              type="button"
              onClick={() => {
                onSelectAllMonths();
                setOpen(false);
              }}
              className={cn(
                "flex h-8 w-full items-center justify-between rounded-md px-2.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                allMonths
                  ? "bg-primary/10 text-primary"
                  : "text-foreground hover:bg-muted",
              )}
            >
              <span>All Months</span>
              {allMonths ? (
                <Check className="size-3.5" aria-hidden="true" />
              ) : null}
            </button>
          </div>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ReportEmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-4 py-8 text-center",
        className,
      )}
    >
      <span className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-border bg-muted/50 text-muted-foreground">
        <Icon className="size-4" aria-hidden={true} />
      </span>
      <h4 className="mt-2.5 text-[13.5px] font-medium text-foreground">
        {title}
      </h4>
      {description ? (
        <p className="mt-1 max-w-sm text-xs text-muted-foreground">
          {description}
        </p>
      ) : null}
      {action ? <div className="mt-3.5">{action}</div> : null}
    </div>
  );
}
