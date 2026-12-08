"use client";

import { Maximize2, Monitor, RefreshCw, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils/cn";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";
import type { CreativeResult } from "./creative-model";

export const creativeQueryKey = (scope: string, id: string) => [
  "mailjet-creative",
  scope,
  id,
];

export async function loadCreative(
  id: string,
  refresh = false,
  signal?: AbortSignal,
): Promise<CreativeResult> {
  const query = new URLSearchParams({ creative: id });
  if (refresh) query.set("refresh", "1");
  const response = await fetch(`/api/workspace/mailjet?${query}`, {
    cache: "no-store",
    signal,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result)
    throw new Error(result?.error ?? "Mailjet creative could not be loaded.");
  return result as CreativeResult;
}

function CreativeFrame({
  html,
  width,
  frameHeight = 960,
}: {
  html: string;
  width: number;
  frameHeight?: number;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [available, setAvailable] = useState(0);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([size]) =>
      setAvailable(size?.contentRect.width ?? 0),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scale = available > 0 ? Math.min(1, available / width) : 1;
  return (
    <div ref={container} className="flex justify-center">
      <div
        className="relative shrink-0 overflow-hidden rounded-md border border-border bg-white shadow-2xs"
        style={{ width: width * scale, height: frameHeight * scale }}
      >
        <iframe
          title="Original Mailjet email creative"
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={html}
          className="absolute left-0 top-0 origin-top-left border-0 bg-white"
          style={{ width, height: frameHeight, transform: `scale(${scale})` }}
        />
      </div>
    </div>
  );
}

function PreviewAction({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon-sm"
          variant={pressed ? "secondary" : "ghost"}
          aria-label={label}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function CreativePreview({ id, scope }: { id: string; scope: string }) {
  const [mobile, setMobile] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const query = useQuery({
    queryKey: creativeQueryKey(scope, id),
    queryFn: ({ signal }) => loadCreative(id, false, signal),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const result = query.data;
  const creative = result?.status === "ready" ? result.creative : null;
  const width = mobile ? 375 : (creative?.desktopWidth ?? 640);

  async function refresh() {
    setRefreshing(true);
    setError("");
    try {
      queryClient.setQueryData(
        creativeQueryKey(scope, id),
        await loadCreative(id, true),
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The creative could not be refreshed.",
      );
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="h-[46px] px-4 py-0">
        <CardTitle className="text-sm font-semibold">Email Creative</CardTitle>
        <div className="flex items-center gap-2">
          <div
            role="group"
            aria-label="Preview viewport"
            className="inline-flex h-[29px] items-center rounded-[7px] border border-border bg-muted/70 p-0.5"
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Desktop view"
                  aria-pressed={!mobile}
                  onClick={() => setMobile(false)}
                  className={cn(
                    "inline-flex h-[23px] items-center gap-1 rounded-[5px] px-2 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                    !mobile
                      ? "bg-surface text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Monitor className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Desktop</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>Desktop view</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label="Mobile view"
                  aria-pressed={mobile}
                  onClick={() => setMobile(true)}
                  className={cn(
                    "inline-flex h-[23px] items-center gap-1 rounded-[5px] px-2 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                    mobile
                      ? "bg-surface text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Smartphone className="size-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Mobile</span>
                </button>
              </TooltipTrigger>
              <TooltipContent>Mobile view</TooltipContent>
            </Tooltip>
          </div>
          <div className="flex items-center gap-1 border-l border-border pl-2">
            <PreviewAction
              label="Expand preview"
              disabled={!creative}
              onClick={() => setExpanded(true)}
            >
              <Maximize2 className="size-3.5" aria-hidden="true" />
            </PreviewAction>
            <PreviewAction
              label="Refresh creative"
              disabled={refreshing || query.isPending}
              onClick={() => void refresh()}
            >
              <RefreshCw
                className={cn("size-3.5", refreshing && "animate-spin")}
                aria-hidden="true"
              />
            </PreviewAction>
          </div>
        </div>
      </CardHeader>
      <CardContent
        data-lenis-prevent
        className="max-h-[480px] space-y-2.5 overflow-y-auto overflow-x-hidden bg-muted/35 p-3.5"
      >
        {query.isPending || refreshing ? (
          <div
            role="status"
            aria-label={refreshing ? "Refreshing sent creative" : "Loading sent creative"}
            className="space-y-3 rounded-md border border-border bg-surface p-4 motion-safe:animate-pulse"
          >
            <div className="h-36 w-full rounded bg-muted" />
            <div className="h-4 w-2/3 rounded bg-muted" />
            <div className="h-3 w-full rounded bg-muted" />
            <div className="h-3 w-5/6 rounded bg-muted" />
            <div className="h-8 w-32 rounded bg-muted" />
          </div>
        ) : null}
        {error || (!result && query.error) ? (
          <p role="alert" className="text-xs text-error">
            {error || query.error?.message}
          </p>
        ) : null}
        {result?.status === "unavailable" ? (
          <p className="text-xs text-muted-foreground">{result.reason}</p>
        ) : null}
        {result?.status === "ready" && result.warning ? (
          <p role="status" className="text-xs text-muted-foreground">
            {result.warning}
          </p>
        ) : null}
        {creative?.omittedImages ? (
          <p className="text-xs text-muted-foreground">
            Some images could not be included in this preview.
          </p>
        ) : null}
        {creative && !expanded && !query.isPending && !refreshing ? (
          <CreativeFrame html={creative.html} width={width} />
        ) : null}
      </CardContent>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="flex max-h-[88dvh] max-w-4xl flex-col overflow-hidden p-4 sm:p-5">
          <DialogHeader className="mb-2 shrink-0 border-b border-border/60 pb-2 pr-8">
            <DialogTitle>Original Email Creative</DialogTitle>
            <DialogDescription>
              {mobile ? "Mobile preview" : "Desktop preview"}
            </DialogDescription>
          </DialogHeader>
          {creative && expanded ? (
            <div
              data-lenis-prevent
              className="min-h-0 flex-1 overflow-y-auto rounded-md bg-muted/35 p-3"
            >
              <CreativeFrame html={creative.html} width={width} frameHeight={1200} />
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
