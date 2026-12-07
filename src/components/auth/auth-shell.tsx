import React from "react";

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background px-4 py-10 text-foreground">
      <div className="w-full max-w-[400px] rounded-[10px] border border-border bg-surface p-6 shadow-xs">
        {/* Compact PM Cortex Header */}
        <div className="mb-5 flex items-center gap-3">
          <span
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px] bg-primary text-primary-foreground"
            aria-hidden="true"
          >
            <svg
              width={20}
              height={20}
              viewBox="0 0 16 16"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
              <rect
                x="9"
                y="2"
                width="5"
                height="5"
                rx="1"
                fill="currentColor"
                fillOpacity="0.45"
              />
              <rect
                x="2"
                y="9"
                width="5"
                height="5"
                rx="1"
                fill="currentColor"
                fillOpacity="0.45"
              />
              <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
            </svg>
          </span>
          <div className="min-w-0 space-y-0.5 leading-tight">
            <div className="text-[17px] font-semibold tracking-tight text-foreground">
              PM Cortex
            </div>
            <div className="text-[12px] text-muted-foreground">
              Portfolio Reporting
            </div>
          </div>
        </div>

        {children}
      </div>
    </div>
  );
}
