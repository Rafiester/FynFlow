import { setTimeout as sleep } from "node:timers/promises";
import {
  mailjetReportPeriod,
  type MailjetCampaign,
  type MailjetCredentials,
  type MailjetMetrics,
  type MailjetSyncProgress,
} from "@/features/mailjet/model";
import { MailjetError } from "./errors";

const BASE_URL = "https://api.mailjet.com/v3/REST/";
const PAGE_SIZE = 100;
const MAX_RETRY_DELAY = 8_000;
const REQUEST_TIMEOUT = 10_000;
type MailjetRecord = Record<string, unknown>;
type CampaignPreview = Omit<MailjetCampaign, "metrics">;
type Overview = { campaign: CampaignPreview; record: MailjetRecord };

function invalidResponse() {
  return new MailjetError(
    "Mailjet returned an unexpected response. The saved campaigns were kept.",
    502,
  );
}

function parsePage(value: unknown): MailjetRecord[] {
  const data = (value as { Data?: unknown } | null)?.Data;
  if (
    !Array.isArray(data) ||
    data.some((row) => !row || typeof row !== "object" || Array.isArray(row))
  ) {
    throw invalidResponse();
  }
  return data as MailjetRecord[];
}

function count(value: unknown) {
  const number =
    typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof number === "number" &&
    Number.isSafeInteger(number) &&
    number >= 0
    ? number
    : null;
}

function id(value: unknown) {
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) return value;
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : null;
}

function string(value: unknown) {
  return typeof value === "string" && value.trim()
    ? value.replaceAll("\0", "").trim() || null
    : null;
}

function originalTimestamp(value: unknown) {
  return typeof value === "number" && Number.isFinite(value)
    ? String(value)
    : string(value);
}

function normalizeOverview(record: MailjetRecord): Overview | null {
  if (record.IDType !== "Campaign") return null;
  const campaignId = id(record.CampaignID ?? record.ID);
  if (!campaignId) throw invalidResponse();
  const originalSentAt = originalTimestamp(
    record.SendTimeStart ?? record.SendStartAt,
  );
  let sentAt: string | null = null;
  if (originalSentAt) {
    // SendTimeStart is documented as a Unix timestamp in seconds.
    const time = /^\d+$/.test(originalSentAt)
      ? Number(originalSentAt) * 1000
      : /^\d{4}-\d{2}-\d{2}T/.test(originalSentAt)
        ? Date.parse(
            /[Zz]|[+-]\d\d:?\d\d$/.test(originalSentAt)
              ? originalSentAt
              : originalSentAt + "Z",
          )
        : NaN;
    if (time > 0 && Number.isFinite(time) && time <= 253402300799999) {
      sentAt = new Date(time).toISOString();
    }
  }
  if (!sentAt) return null;
  return {
    record,
    campaign: {
      id: campaignId,
      name: string(record.Title),
      subject: string(record.Subject),
      originalSentAt,
      sentAt,
      status:
        string(record.Status) ??
        (count(record.Status) !== null ? String(record.Status) : null),
      senderName: string(record.SenderName ?? record.FromName),
      senderEmail: string(record.SenderEmail ?? record.FromEmail),
    },
  };
}

function normalizeMetrics(
  overview: MailjetRecord,
  stats: MailjetRecord | undefined,
): MailjetMetrics {
  return {
    total: count(stats?.Total) ?? count(overview.ProcessedCount),
    sent: count(stats?.MessageSentCount),
    delivered: count(stats?.MessageSentCount),
    opened: count(stats?.MessageOpenedCount),
    clicked: count(stats?.MessageClickedCount),
    softBounced: count(stats?.MessageSoftBouncedCount),
    hardBounced: count(stats?.MessageHardBouncedCount),
    blocked: count(stats?.MessageBlockedCount),
    unsubscribed: count(stats?.MessageUnsubscribedCount),
    spam: count(stats?.MessageSpamCount),
    deferred: count(stats?.MessageDeferredCount),
    queued: count(stats?.MessageQueuedCount),
    openEvents: count(stats?.EventOpenedCount),
    clickEvents: count(stats?.EventClickedCount),
    unsubscribeEvents: count(stats?.EventUnsubscribedCount),
    spamEvents: count(stats?.EventSpamCount),
  };
}

function retryDelay(header: string | null, attempt: number) {
  const serverDelay = !header
    ? 0
    : /^\d+$/.test(header)
      ? Number(header) * 1000
      : Math.max(0, Date.parse(header) - Date.now()) || 0;
  const backoff = 350 * 2 ** attempt + Math.random() * 300;
  return Math.max(serverDelay, backoff);
}

export class MailjetClient {
  private readonly authorization: string;

  constructor(
    credentials: MailjetCredentials,
    private readonly request: typeof fetch = fetch,
  ) {
    this.authorization =
      "Basic " +
      Buffer.from(
        `${credentials.apiKey}:${credentials.secretKey}`,
        "utf8",
      ).toString("base64");
  }

  private async get(
    endpoint:
      | "campaignoverview"
      | "statcounters"
      | `campaign/${string}`
      | `campaigndraft/${string}`,
    query: Record<string, string>,
    signal: AbortSignal,
  ): Promise<MailjetRecord[]> {
    const url = new URL(endpoint, BASE_URL);
    url.search = new URLSearchParams(query).toString();
    for (let attempt = 0; ; attempt++) {
      const deadline = AbortSignal.any([
        signal,
        AbortSignal.timeout(REQUEST_TIMEOUT),
      ]);
      let response: Response;
      try {
        response = await this.request(url, {
          method: "GET",
          headers: {
            Authorization: this.authorization,
            Accept: "application/json",
          },
          cache: "no-store",
          redirect: "error",
          signal: deadline,
        });
      } catch {
        if (deadline.aborted)
          throw new MailjetError(
            "The Mailjet request timed out. Try again or sync a single month.",
            504,
          );
        throw new MailjetError(
          "Could not reach Mailjet. Try again shortly.",
          502,
        );
      }
      if (response.ok) {
        const body = await response.json().catch(() => {
          if (deadline.aborted)
            throw new MailjetError(
              "The Mailjet request timed out. Try again.",
              504,
            );
          throw invalidResponse();
        });
        return parsePage(body);
      }
      const retryAfter = response.headers.get("Retry-After");
      void response.body?.cancel().catch(() => undefined);
      if (
        response.status === 404 &&
        (endpoint.startsWith("campaign/") ||
          endpoint.startsWith("campaigndraft/"))
      )
        return [];
      if (response.status === 401)
        throw new MailjetError(
          "Mailjet rejected the API Key or Secret Key.",
          422,
        );
      if (response.status === 403)
        throw new MailjetError(
          "This Mailjet key cannot read the requested campaign data.",
          403,
        );
      if (response.status !== 429)
        throw new MailjetError(
          "Mailjet could not complete the request. Try again shortly.",
          502,
        );

      const delay = retryDelay(retryAfter, attempt);
      if (attempt >= 3 || delay > MAX_RETRY_DELAY) {
        throw new MailjetError(
          "Mailjet is limiting requests. Wait a moment and try again.",
          429,
        );
      }
      try {
        await sleep(delay, undefined, { signal });
      } catch {
        throw new MailjetError(
          "The Mailjet request timed out. Try again or sync a single month.",
          504,
        );
      }
    }
  }

  async getCampaignCreative(campaignId: string) {
    if (!id(campaignId)) throw invalidResponse();
    const signal = AbortSignal.timeout(30_000);
    const [campaign] = await this.get(`campaign/${campaignId}`, {}, signal);
    const draftId = id(campaign?.NewsLetterID);
    if (!campaign || id(campaign.ID) !== campaignId || !draftId) {
      return {
        reason:
          "Mailjet did not provide a linked draft for this sent campaign.",
      } as const;
    }
    const [draft] = await this.get(`campaigndraft/${draftId}`, {}, signal);
    if (!draft || id(draft.ID) !== draftId) {
      return {
        reason:
          "Mailjet no longer exposes the linked draft through the current campaign draft API.",
      } as const;
    }
    const status = count(draft.Status);
    const updated = Date.parse(String(draft.ModifiedAt ?? ""));
    const sentAt = Date.parse(String(campaign.SendStartAt ?? ""));
    const backReference = id(draft.CampaignID);
    if (
      (status !== 2 && status !== 4) ||
      (backReference && backReference !== campaignId) ||
      !Number.isFinite(updated) ||
      !Number.isFinite(sentAt) ||
      updated > sentAt ||
      (typeof campaign.Subject === "string" &&
        typeof draft.Subject === "string" &&
        campaign.Subject !== draft.Subject)
    ) {
      return {
        reason:
          "Mailjet did not provide a verifiable sent version of the linked draft.",
      } as const;
    }
    const [content] = await this.get(
      `campaigndraft/${draftId}/detailcontent`,
      {},
      signal,
    );
    const html = string(content?.["Html-part"]);
    const text = string(content?.["Text-part"]);
    if (!html && !text)
      return {
        reason:
          "Mailjet retained the draft link, but its sent HTML and text are unavailable.",
      } as const;
    if (
      Buffer.byteLength(html ?? "") + Buffer.byteLength(text ?? "") >
      750_000
    ) {
      return {
        reason: "The original creative is too large to render safely.",
      } as const;
    }
    return { source: `draft-${draftId}`, html, text } as const;
  }

  async testConnection() {
    const rows = await this.get(
      "campaignoverview",
      { Limit: "1" },
      AbortSignal.timeout(20_000),
    );
    return { empty: rows.length === 0 };
  }

  async fetchCampaigns(
    period: string | undefined,
    signal: AbortSignal,
    onProgress?: (progress: MailjetSyncProgress) => void,
  ): Promise<MailjetCampaign[]> {
    const run = new AbortController();
    const requestSignal = AbortSignal.any([signal, run.signal]);
    const campaigns = new Map<string, Overview>();
    const pages = new Set<string>();
    try {
      onProgress?.({ stage: "campaigns", scanned: 0 });
      for (let offset = 0; ; ) {
        const page = await this.get(
          "campaignoverview",
          {
            IDType: "Campaign",
            // Include historical records and restrict results to sent campaign IDs.
            All: "true",
            Limit: String(PAGE_SIZE),
            Offset: String(offset),
          },
          requestSignal,
        );
        if (!page.length) break;
        // Total on campaignoverview describes this page, not all matching campaigns.
        const key = page
          .map(
            (record) =>
              `${String(record.IDType)}:${String(record.CampaignID ?? record.ID)}`,
          )
          .join(",");
        if (pages.has(key)) throw invalidResponse();
        pages.add(key);
        for (const row of page) {
          const entry = normalizeOverview(row);
          if (!entry) continue;
          const { id: campaignId, sentAt } = entry.campaign;
          if (
            !period ||
            (sentAt && mailjetReportPeriod(new Date(sentAt)) === period)
          ) {
            campaigns.set(campaignId, entry);
          }
        }
        offset += page.length;
        onProgress?.({ stage: "campaigns", scanned: offset });
      }

      const entries = [...campaigns.values()];
      const result: MailjetCampaign[] = [];
      onProgress?.({
        stage: "statistics",
        completed: 0,
        total: entries.length,
      });
      for (let index = 0; index < entries.length; index += 3) {
        const batch = await Promise.all(
          entries.slice(index, index + 3).map(async ({ campaign, record }) => {
            const stats = await this.get(
              "statcounters",
              {
                SourceId: campaign.id,
                CounterSource: "Campaign",
                CounterTiming: "Message",
                CounterResolution: "Lifetime",
              },
              requestSignal,
            );
            if (
              stats.length > 1 ||
              (stats[0]?.SourceID !== undefined &&
                id(stats[0].SourceID) !== campaign.id)
            ) {
              throw invalidResponse();
            }
            return { ...campaign, metrics: normalizeMetrics(record, stats[0]) };
          }),
        );
        result.push(...batch);
        onProgress?.({
          stage: "statistics",
          completed: result.length,
          total: entries.length,
        });
      }
      return result;
    } finally {
      run.abort();
    }
  }
}
