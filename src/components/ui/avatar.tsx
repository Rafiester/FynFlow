import type { ComponentProps } from "react";
import { cn } from "@/lib/utils/cn";

export function Avatar({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      {...props}
      aria-hidden="true"
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-status-neutral-surface text-support font-semibold text-status-neutral-foreground",
        className,
      )}
    />
  );
}
