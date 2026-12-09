import type { ComponentProps, ReactNode } from "react";
import { ArrowDown, ArrowDownUp, ArrowUp } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export function DataTable({
  caption,
  className,
  children,
  ...props
}: ComponentProps<"table"> & { caption: string }) {
  return (
    <table
      className={cn("w-full border-collapse text-table tabular-nums", className)}
      {...props}
    >
      <caption className="sr-only">{caption}</caption>
      {children}
    </table>
  );
}

export function TableViewport({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      data-lenis-prevent-horizontal
      className={cn("relative min-w-0 overflow-x-auto focus-visible:outline-offset-[-2px]", className)}
    >
      {children}
    </div>
  );
}


export type SortDirection = "ascending" | "descending";

export function SortableTableHeader({
  children,
  className,
  direction,
  onSort,
}: {
  children: ReactNode;
  className?: string;
  direction?: SortDirection;
  onSort: () => void;
}) {
  const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowDownUp;
  return (
    <th scope="col" aria-sort={direction} className={cn("px-3 text-left", className)}>
      <button
        type="button"
        onClick={onSort}
        className="inline-flex min-h-control-compact cursor-pointer items-center gap-1.5 rounded-compact px-1 text-left font-medium hover:bg-hover-surface hover:text-foreground"
      >
        {children}
        <Icon className="size-4 shrink-0 text-icon" aria-hidden="true" />
      </button>
    </th>
  );
}
