import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsView } from "@/components/settings/settings-view";

export const metadata: Metadata = {
  title: "Settings",
};

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-10 w-56 rounded-md bg-muted motion-safe:animate-pulse" />
          <div className="h-9 w-full border-b border-border" />
          <div className="h-64 w-full rounded-[10px] border border-border bg-surface" />
        </div>
      }
    >
      <SettingsView />
    </Suspense>
  );
}
