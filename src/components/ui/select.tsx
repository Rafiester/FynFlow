"use client";

import * as React from "react";
import { Select as RadixSelect } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { fieldClassName } from "@/components/ui/input";
import { cn } from "@/lib/utils/cn";

export const Select = RadixSelect.Root;
export const SelectGroup = RadixSelect.Group;
export const SelectValue = RadixSelect.Value;

export function SelectTrigger({
  className,
  children,
  density = "standard",
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Trigger> & { density?: "standard" | "compact" }) {
  return (
    <RadixSelect.Trigger
      className={cn(
        fieldClassName,
        "flex h-control w-full items-center justify-between gap-2 text-left [&>span]:truncate",
        density === "compact" && "h-control-compact px-2 text-support",
        className
      )}
      {...props}
    >
      {children}
      <RadixSelect.Icon asChild>
        <ChevronDown
          className="size-4 shrink-0 text-icon"
          aria-hidden="true"
        />
      </RadixSelect.Icon>
    </RadixSelect.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  position = "popper",
  sideOffset = 4,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Content>) {
  return (
    <RadixSelect.Portal>
      <RadixSelect.Content
        data-lenis-prevent
        position={position}
        sideOffset={sideOffset}
        className={cn(
          "pm-dropdown-content z-50 max-h-[min(16rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-panel border border-border bg-popover text-popover-foreground shadow-overlay",
          position === "popper" &&
            "data-[side=bottom]:translate-y-0.5 data-[side=top]:-translate-y-0.5",
          className
        )}
        {...props}
      >
        <RadixSelect.Viewport className="p-1">{children}</RadixSelect.Viewport>
      </RadixSelect.Content>
    </RadixSelect.Portal>
  );
}

export function SelectItem({
  className,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSelect.Item>) {
  return (
    <RadixSelect.Item
      className={cn(
        "relative flex w-full cursor-pointer select-none items-center justify-between gap-2 min-h-control-compact rounded-control py-1.5 pl-2.5 pr-7 text-table text-foreground outline-none transition-colors duration-(--motion-control) data-[highlighted]:bg-hover-surface data-[state=checked]:font-medium data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className
      )}
      {...props}
    >
      <RadixSelect.ItemText>{children}</RadixSelect.ItemText>
      <RadixSelect.ItemIndicator className="absolute right-1.5 flex h-3.5 w-3.5 items-center justify-center">
        <Check className="h-3 w-3" aria-hidden="true" />
      </RadixSelect.ItemIndicator>
    </RadixSelect.Item>
  );
}
