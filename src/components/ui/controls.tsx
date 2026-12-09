"use client";

import * as React from "react";
import {
  Switch as RadixSwitch,
  Tooltip as RadixTooltip,
  DropdownMenu as RadixDropdown,
  Popover as RadixPopover,
} from "radix-ui";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils/cn";

export function Switch({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixSwitch.Root>) {
  return (
    <RadixSwitch.Root
      className={cn(
        "peer inline-flex h-target w-10 shrink-0 cursor-pointer items-center rounded-full border border-input bg-muted transition-colors duration-(--motion-control) data-[state=checked]:bg-checkbox-accent data-[state=checked]:border-checkbox-accent disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <RadixSwitch.Thumb className="pointer-events-none block size-4 translate-x-0.5 rounded-full bg-icon transition-transform duration-(--motion-control) data-[state=checked]:translate-x-5 data-[state=checked]:bg-background" />
    </RadixSwitch.Root>
  );
}

export const TooltipProvider = RadixTooltip.Provider;
export const Tooltip = RadixTooltip.Root;
export const TooltipTrigger = RadixTooltip.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixTooltip.Content>) {
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        data-lenis-prevent
        sideOffset={sideOffset}
        className={cn(
          "pointer-events-none z-50 max-w-xs rounded-compact bg-tooltip-surface px-2.5 py-1.5 text-support text-tooltip-text shadow-overlay",
          className
        )}
        {...props}
      />
    </RadixTooltip.Portal>
  );
}

export const DropdownMenu = RadixDropdown.Root;
export const DropdownMenuTrigger = RadixDropdown.Trigger;
export const DropdownMenuSeparator = ({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Separator>) => (
  <RadixDropdown.Separator
    className={cn("my-1 h-px bg-border", className)}
    {...props}
  />
);

export function DropdownMenuContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Content>) {
  return (
    <RadixDropdown.Portal>
      <RadixDropdown.Content
        data-lenis-prevent
        sideOffset={sideOffset}
        className={cn(
          "pm-dropdown-content z-50 min-w-[192px] rounded-panel border border-border bg-popover p-1 text-popover-foreground shadow-overlay",
          className
        )}
        {...props}
      />
    </RadixDropdown.Portal>
  );
}

export function DropdownMenuItem({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Item>) {
  return (
    <RadixDropdown.Item
      className={cn(
        "relative flex cursor-pointer select-none items-center min-h-control-compact gap-2 rounded-control px-2.5 py-1.5 text-table text-foreground outline-none transition-colors duration-(--motion-control) data-[highlighted]:bg-hover-surface data-[disabled]:pointer-events-none data-[disabled]:opacity-50",
        className
      )}
      {...props}
    />
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: React.ComponentPropsWithoutRef<typeof RadixDropdown.Label>) {
  return (
    <RadixDropdown.Label
      className={cn(
        "px-2.5 py-1.5 text-xs font-medium text-muted-foreground",
        className
      )}
      {...props}
    />
  );
}


export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;

export function PopoverContent({
  className,
  sideOffset = 6,
  ...props
}: React.ComponentProps<typeof RadixPopover.Content>) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        data-lenis-prevent
        sideOffset={sideOffset}
        className={cn(
          "pm-dropdown-content z-50 max-w-[calc(100vw-2rem)] rounded-panel border border-border bg-popover p-3 text-popover-foreground shadow-overlay",
          className,
        )}
        {...props}
      />
    </RadixPopover.Portal>
  );
}

export function IconButton({
  label,
  tooltip = label,
  ...props
}: ButtonProps & { label: string; tooltip?: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" {...props} aria-label={label} />
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}
