"use client";

import { Eye, EyeOff } from "lucide-react";
import { IconButton } from "@/components/ui/controls";

export function PasswordVisibility({
  visible,
  onToggle,
  controls,
}: {
  visible: boolean;
  onToggle: () => void;
  controls: string;
}) {
  const Icon = visible ? EyeOff : Eye;
  return (
    <IconButton
      label={visible ? "Hide password" : "Show password"}
      aria-controls={controls}
      className="absolute right-0.5 top-1/2 -translate-y-1/2 focus-visible:outline-offset-[-2px]"
      onClick={onToggle}
    >
      <Icon className="size-4" aria-hidden="true" />
    </IconButton>
  );
}
