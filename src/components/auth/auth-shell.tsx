import React from "react";
import { BrandLogo } from "@/components/shared/brand-logo";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-[400px] rounded-[12px] border border-border bg-surface p-6 shadow-xs">
        <div className="mb-5">
          <BrandLogo subtitle="Less Chaos. More Flow." />
        </div>
        {children}
      </div>
    </div>
  );
}
