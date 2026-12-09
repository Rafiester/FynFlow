import * as React from "react";
import { Search } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export const fieldClassName =
  "rounded-control border border-field-border bg-field-surface px-3 text-body text-foreground transition-colors duration-(--motion-control) placeholder:text-muted-foreground hover:enabled:border-icon aria-invalid:border-status-danger-icon disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-text-disabled";

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, type = "text", ...props }, ref) => (
  <input
    ref={ref}
    type={type}
    className={cn(
      fieldClassName, "flex h-control w-full",
      className
    )}
    {...props}
  />
));
Input.displayName = "Input";

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      fieldClassName, "flex min-h-24 w-full py-2",
      className
    )}
    {...props}
  />
));
Textarea.displayName = "Textarea";

export const NativeSelect = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      fieldClassName, "h-control",
      className
    )}
    {...props}
  />
));
NativeSelect.displayName = "NativeSelect";


export function SearchInput({ className, ...props }: React.ComponentProps<typeof Input>) {
  return (
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-icon" aria-hidden="true" />
      <Input {...props} type="search" className={cn("pl-9", className)} />
    </div>
  );
}
