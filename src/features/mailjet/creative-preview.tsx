"use client";

import { Maximize2, Monitor, RefreshCw, Smartphone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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

function CreativeFrame({ html, width }: { html: string; width: number }) {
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

  const scale = Math.min(1, available / width);
  return (
    <div ref={container} className="flex justify-center">
      <div
        className="relative shrink-0 overflow-hidden rounded border border-border bg-white"
        style={{ width: width * scale, height: 750 * scale }}
      >
        <iframe
          title="Original Mailjet email creative"
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={html}
          className="absolute left-0 top-0 origin-top-left border-0 bg-white"
          style={{ width, height: 750, transform: `scale(${scale})` }}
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
    <Card className="min-w-0">
      <CardHeader className="flex-wrap">
        <CardTitle>Email creative</CardTitle>
        <div className="flex items-center gap-1">
          <PreviewAction
            label="Desktop view"
            pressed={!mobile}
            onClick={() => setMobile(false)}
          >
            <Monitor className="size-4" aria-hidden="true" />
          </PreviewAction>
          <PreviewAction
            label="Mobile view"
            pressed={mobile}
            onClick={() => setMobile(true)}
          >
            <Smartphone className="size-4" aria-hidden="true" />
          </PreviewAction>
          <PreviewAction
            label="Expand preview"
            disabled={!creative}
            onClick={() => setExpanded(true)}
          >
            <Maximize2 className="size-4" aria-hidden="true" />
          </PreviewAction>
          <PreviewAction
            label="Refresh creative"
            disabled={refreshing || query.isPending}
            onClick={() => void refresh()}
          >
            <RefreshCw className="size-4" aria-hidden="true" />
          </PreviewAction>
        </div>
      </CardHeader>
      <CardContent className="space-y-2 bg-muted/40">
        {query.isPending || refreshing ? (
          <p role="status" className="text-xs text-muted-foreground">
            {refreshing
              ? "Refreshing sent creative…"
              : "Loading sent creative…"}
          </p>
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
        {creative && !expanded ? (
          <CreativeFrame html={creative.html} width={width} />
        ) : null}
      </CardContent>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>Original email creative</DialogTitle>
            <DialogDescription>
              {mobile ? "Mobile preview" : "Desktop preview"}
            </DialogDescription>
          </DialogHeader>
          {creative && expanded ? (
            <CreativeFrame html={creative.html} width={width} />
          ) : null}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
