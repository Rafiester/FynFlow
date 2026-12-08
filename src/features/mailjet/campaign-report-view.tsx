"use client";

import Link from "next/link";
import { ArrowLeft, Download, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/controls";
import { Input } from "@/components/ui/input";
import { useAuthSession } from "@/hooks/use-auth-context";
import { mailjetReportMetrics } from "@/lib/calculations/mailjet";
import { canTriggerSync } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils/cn";
import { formatTimestampJakarta } from "@/lib/utils/date";
import { mailjetPeriodSchema, type SavedMailjetCampaign } from "./model";
import {
  CreativePreview,
  creativeQueryKey,
  loadCreative,
} from "./creative-preview";
import type { CreativeResult } from "./creative-model";
import { useCampaignReportExport } from "./campaign-export-dialog";
import { MailjetSyncProgressView } from "./sync-progress";
import { useMailjet } from "./use-mailjet";

const numbers = new Intl.NumberFormat("en-US");
const percentages = new Intl.NumberFormat("en-US", {
  style: "percent",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const countLabel = (value: number | null) =>
  value === null ? "—" : numbers.format(value);
const columns = [
  "Campaign Name",
  "Publish Date",
  "Total Email Sent",
  "Delivered",
  "Opened",
  "Clicked",
];

const dateLabel = (date: string | null) =>
  date ? `${formatTimestampJakarta(date)} WIB` : "—";
const title = (campaign: SavedMailjetCampaign) =>
  campaign.name ?? campaign.subject ?? `Campaign ${campaign.id}`;

export function CampaignReportView({
  initialPeriod,
  local,
}: {
  initialPeriod: string;
  local: boolean;
}) {
  const [period, setPeriod] = useState(initialPeriod);
  const [periodInput, setPeriodInput] = useState(initialPeriod);
  const [allMonths, setAllMonths] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const { effectiveRole, user } = useAuthSession();
  const queryClient = useQueryClient();
  const [batch, setBatch] = useState<{
    completed: number;
    total: number;
    failed: number;
    unavailable: number;
  } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const canSync = canTriggerSync(effectiveRole);
  const { query, run, busy, error, message, available, sync, reconnect } =
    useMailjet(allMonths ? "all" : period, local);
  const status = query.data?.status;
  const hasKeys = status?.credentialsConfigured ?? status?.connected;
  const campaigns = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return (query.data?.campaigns ?? []).filter((campaign) =>
      [campaign.name, campaign.subject, campaign.id].some((value) =>
        value?.toLocaleLowerCase().includes(term),
      ),
    );
  }, [query.data?.campaigns, search]);
  const active = campaigns.find((campaign) => campaign.id === selected);
  const scope = `${local ? "local" : user?.id}:${status?.verifiedAt ?? ""}`;

  const reportExport = useCampaignReportExport(
    scope,
    allMonths ? "all" : period,
  );
  const selection = (query.data?.campaigns ?? []).filter(({ id }) =>
    selectedIds.has(id),
  );
  const allFiltered =
    campaigns.length > 0 && campaigns.every(({ id }) => selectedIds.has(id));

  function selectCampaigns(ids: string[], checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function preparePreviews() {
    const items = query.data?.campaigns ?? [];
    setPreparing(true);
    const progress = {
      completed: 0,
      total: items.length,
      failed: 0,
      unavailable: 0,
    };
    setBatch(progress);
    try {
      for (let index = 0; index < items.length; index += 2) {
        await Promise.all(
          items.slice(index, index + 2).map(async ({ id }) => {
            try {
              const key = creativeQueryKey(scope, id);
              const prior = queryClient.getQueryData<CreativeResult>(key);
              const result =
                prior?.status === "ready"
                  ? prior
                  : await queryClient.fetchQuery({
                      queryKey: key,
                      queryFn: ({ signal }) => loadCreative(id, false, signal),
                      retry: false,
                    });
              if (result.status === "unavailable") progress.unavailable++;
            } catch {
              progress.failed++;
            } finally {
              progress.completed++;
              setBatch({ ...progress });
            }
          }),
        );
      }
    } finally {
      setPreparing(false);
    }
  }

  if (!available || (status && !hasKeys)) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Connect Mailjet</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <p>Connect your Mailjet account to retrieve campaign statistics.</p>
          <Link
            href="/integration#mailjet"
            className="rounded text-xs font-medium text-accent-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring"
          >
            Configure Mailjet
          </Link>
        </CardContent>
      </Card>
    );
  }
  if (active) {
    return (
      <section className="@container space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button variant="ghost" onClick={() => setSelected(null)}>
            <ArrowLeft className="size-4" aria-hidden="true" /> Back to
            campaigns
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={reportExport.open}
              onClick={() => void reportExport.start("preview", [active])}
            >
              Report Preview
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button disabled={reportExport.open}>
                  <Download className="size-4" aria-hidden="true" /> Export
                  Report
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => void reportExport.start("report", [active])}
                >
                  Full Report PNG
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void reportExport.start("creative", [active])}
                >
                  Email Creative PNG
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    void reportExport.start("statistics", [active])
                  }
                >
                  Statistics Table PNG
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => void reportExport.start("pptx", [active])}
                >
                  PowerPoint Slide
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {reportExport.dialog}
        <MailjetSyncProgressView
          state={sync}
          status={status}
          reconnect={() => void reconnect()}
        />
        <header className="space-y-1">
          <h2 className="text-lg font-semibold wrap-anywhere">
            {title(active)}
          </h2>
          {active.subject && active.subject !== title(active) ? (
            <p className="text-sm wrap-anywhere">{active.subject}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            Published {dateLabel(active.sentAt)}
          </p>
        </header>
        <div className="grid items-start gap-3 @[52rem]:grid-cols-[minmax(0,55fr)_minmax(0,45fr)]">
          <CreativePreview
            key={`${scope}:${active.id}`}
            scope={scope}
            id={active.id}
          />
          <CampaignDetails campaign={active} />
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-3">
      {reportExport.dialog}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-end gap-3">
          <label className="space-y-1 text-xs font-medium">
            <span>Reporting month</span>
            <Input
              type="month"
              className="w-auto dark:scheme-dark"
              disabled={allMonths}
              value={periodInput}
              placeholder="YYYY-MM"
              onChange={(event) => {
                const next = event.target.value;
                setPeriodInput(next);
                if (mailjetPeriodSchema.safeParse(next).success) {
                  setPeriod(next);
                  setSelectedIds(new Set());
                }
              }}
              onBlur={() => setPeriodInput(period)}
            />
          </label>
          <label className="flex h-8 items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={allMonths}
              onChange={(event) => {
                setAllMonths(event.target.checked);
                setSelectedIds(new Set());
              }}
              className="size-3.5 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
            />
            All months
          </label>
          <label className="space-y-1 text-xs font-medium">
            <span>Search campaigns</span>
            <Input
              type="search"
              value={search}
              maxLength={200}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name, subject or ID"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs text-muted-foreground">
            Last successful sync {dateLabel(status?.lastSyncAt ?? null)}
          </p>
          {query.data?.campaigns.length ? (
            <Button
              variant="outline"
              disabled={preparing || Boolean(busy)}
              onClick={() => void preparePreviews()}
            >
              {preparing
                ? "Preparing previews…"
                : batch?.failed
                  ? "Retry Campaign Previews"
                  : "Load Campaign Previews"}
            </Button>
          ) : null}
          {canSync && status && hasKeys ? (
            <Button
              variant="outline"
              disabled={Boolean(
                busy ||
                reportExport.open ||
                status.syncing ||
                !status.encryptionReady,
              )}
              onClick={() =>
                void run({
                  action: "sync",
                  period: allMonths ? undefined : period,
                })
              }
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {busy ? "Syncing…" : "Sync Mailjet"}
            </Button>
          ) : null}
        </div>
      </div>
      {batch ? (
        <p role="status" className="text-xs text-muted-foreground">
          Previews checked {batch.completed} of {batch.total}.{" "}
          {batch.unavailable ? `${batch.unavailable} unavailable. ` : ""}
          {batch.failed ? `${batch.failed} failed to load.` : ""}
        </p>
      ) : null}
      <MailjetSyncProgressView
        state={sync}
        status={status}
        reconnect={() => void reconnect()}
      />
      {status && !status.encryptionReady ? (
        <p className="text-xs text-muted-foreground">
          A server encryption key is required to sync Mailjet.
        </p>
      ) : null}
      {error || query.error ? (
        <p role="alert" className="text-xs text-error">
          {error || query.error?.message}
          {query.error ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void query.refetch()}
            >
              Retry
            </Button>
          ) : null}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-xs text-foreground">
          {message}
        </p>
      ) : null}
      <div className="space-y-3">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Campaigns</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs tabular-nums text-muted-foreground">
                {numbers.format(campaigns.length)} found ·{" "}
                {numbers.format(selection.length)} selected
              </span>
              <Button
                variant="ghost"
                size="xs"
                disabled={!selection.length}
                onClick={() => setSelectedIds(new Set())}
              >
                Clear Selection
              </Button>
              <Button
                size="xs"
                disabled={!selection.length || reportExport.open}
                onClick={() => void reportExport.start("batch", selection)}
              >
                Batch Export
              </Button>
            </div>
          </CardHeader>
          {campaigns.length ? (
            <div className="max-h-[60vh] overflow-auto" data-lenis-prevent>
              <table
                aria-label="Mailjet campaigns"
                className="w-full min-w-[43rem] text-xs"
              >
                <thead className="sticky top-0 bg-muted text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-8 px-3">
                      <input
                        type="checkbox"
                        aria-label="Select All filtered campaigns"
                        checked={allFiltered}
                        onChange={(event) =>
                          selectCampaigns(
                            campaigns.map(({ id }) => id),
                            event.target.checked,
                          )
                        }
                      />
                    </th>
                    {columns.map((column, index) => (
                      <th
                        key={column}
                        scope="col"
                        className={cn(
                          "px-3 py-2 font-medium",
                          index < 2 ? "text-left" : "text-right",
                        )}
                      >
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {campaigns.map((campaign) => (
                    <tr key={campaign.id}>
                      <td className="px-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${title(campaign)}`}
                          checked={selectedIds.has(campaign.id)}
                          onChange={(event) =>
                            selectCampaigns([campaign.id], event.target.checked)
                          }
                        />
                      </td>
                      <th
                        scope="row"
                        className="min-w-44 p-0 text-left font-medium"
                      >
                        <button
                          type="button"
                          onClick={() => setSelected(campaign.id)}
                          className="block w-full px-3 py-2 text-left wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                        >
                          {title(campaign)}
                        </button>
                      </th>
                      <td className="whitespace-nowrap px-3 py-2">
                        {dateLabel(campaign.sentAt)}
                      </td>
                      {[
                        campaign.metrics.total,
                        campaign.metrics.sent,
                        campaign.metrics.opened,
                        campaign.metrics.clicked,
                      ].map((value, index) => (
                        <td
                          key={columns[index + 2]}
                          className="px-3 py-2 text-right tabular-nums"
                        >
                          {countLabel(value)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <CardContent className="text-xs text-muted-foreground">
              {query.isPending
                ? "Loading Mailjet campaigns…"
                : query.error
                  ? "Campaigns unavailable."
                  : search.trim()
                    ? "No campaigns match your search."
                    : "No saved campaigns for this period."}
            </CardContent>
          )}
        </Card>
      </div>
    </div>
  );
}

function CampaignDetails({ campaign }: { campaign: SavedMailjetCampaign }) {
  const sender = [campaign.senderName, campaign.senderEmail]
    .filter(Boolean)
    .join(" · ");
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Campaign statistics</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
          {[
            ["Campaign ID", campaign.id],
            ["Sender", sender],
            ["Mailjet status", campaign.status],
            ["Stats retrieved", dateLabel(campaign.statsRetrievedAt)],
          ].map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="wrap-anywhere">{value || "—"}</dd>
            </div>
          ))}
        </dl>
        <table
          aria-label="Campaign statistics"
          className="w-full border-y border-border text-xs"
        >
          <thead>
            <tr className="border-b border-border text-muted-foreground">
              <th scope="col" className="py-2 text-left font-medium">
                Metric
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Count
              </th>
              <th scope="col" className="py-2 text-right font-medium">
                Rate
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {mailjetReportMetrics(campaign.metrics).map(
              ({ label, count, rate }) => (
                <tr key={label}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                    {label}
                  </th>
                  <td className="py-1.5 text-right tabular-nums">
                    {countLabel(count)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {rate === null ? "—" : percentages.format(rate)}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
        <p className="text-[11px] text-muted-foreground">
          Opens and clicks count messages. A dash indicates unavailable data, a
          zero denominator, or a metric without a rate.
        </p>
      </CardContent>
    </Card>
  );
}
