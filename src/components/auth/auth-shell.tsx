import type { ReactNode } from "react";
import { BrandLogo } from "@/components/shared/brand-logo";
import { TooltipProvider } from "@/components/ui/controls";

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider delayDuration={180}>
      <main className="grid min-h-dvh place-items-center bg-surface px-gutter py-8 text-foreground">
        <div className="w-full max-w-sm rounded-panel border border-border bg-card p-5 sm:p-6">
          <div className="mb-6">
            <BrandLogo subtitle="Less Chaos. More Flow." />
          </div>
          {children}
        </div>
      </main>
    </TooltipProvider>
  );
}

export function AuthHeading({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="mb-5 space-y-1">
      <h1 className="text-title font-semibold text-foreground">{title}</h1>
      <p className="text-body text-muted-foreground">{children}</p>
    </header>
  );
}
