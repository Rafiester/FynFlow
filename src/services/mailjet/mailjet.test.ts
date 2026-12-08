import { afterEach, describe, expect, it, vi } from "vitest";
import { MailjetClient } from "./client";
import {
  decryptMailjetCredentials,
  encryptMailjetCredentials,
  mailjetAccountScope,
  mailjetEncryptionKey,
} from "./credentials";

const credentials = {
  apiKey: "synthetic-api-key",
  secretKey: "synthetic-secret-key",
};
const page = (Data: object[]) =>
  Response.json({ Data, Count: Data.length, Total: Data.length });
const timestamp = (value: string) => Date.parse(value) / 1000;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("Mailjet read-only client", () => {
  it("tests the documented endpoint with HTTPS Basic auth and handles an empty account", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(page([]));
    await expect(
      new MailjetClient(credentials, request).testConnection(),
    ).resolves.toEqual({ empty: true });
    const [target, options] = request.mock.calls[0]!;
    expect(String(target)).toBe(
      "https://api.mailjet.com/v3/REST/campaignoverview?Limit=1",
    );
    expect(options).toMatchObject({
      method: "GET",
      cache: "no-store",
      redirect: "error",
      headers: {
        Authorization:
          "Basic " +
          Buffer.from("synthetic-api-key:synthetic-secret-key").toString(
            "base64",
          ),
      },
    });
    request.mockResolvedValueOnce(page([{ ID: 17 }]));
    await expect(
      new MailjetClient(credentials, request).testConnection(),
    ).resolves.toEqual({ empty: false });
  });

  it.each([
    [401, 422, /rejected/],
    [403, 403, /cannot read/],
    [500, 502, /could not complete/],
  ])("sanitizes Mailjet HTTP %i", async (upstream, status, message) => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("raw sensitive response", { status: upstream }),
      );
    await expect(
      new MailjetClient(credentials, request).testConnection(),
    ).rejects.toMatchObject({
      status,
      message: expect.stringMatching(message),
    });
  });

  it("backs off on 429 and retries the same request", async () => {
    vi.useFakeTimers();
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(null, { status: 429, headers: { "Retry-After": "1" } }),
      )
      .mockResolvedValueOnce(page([]));
    const test = new MailjetClient(credentials, request).testConnection();
    await vi.advanceTimersByTimeAsync(999);
    expect(request).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(test).resolves.toEqual({ empty: true });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("respects long Retry-After values and distinguishes network errors from timeouts", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(null, {
        status: 429,
        headers: { "Retry-After": "60" },
      }),
    );
    await expect(
      new MailjetClient(credentials, request).testConnection(),
    ).rejects.toMatchObject({ status: 429 });
    expect(request).toHaveBeenCalledTimes(1);
    request.mockRejectedValue(new Error("synthetic network failure"));
    const client = new MailjetClient(credentials, request);
    await expect(client.testConnection()).rejects.toMatchObject({
      status: 502,
    });
    await expect(
      client.fetchCampaigns(undefined, AbortSignal.abort()),
    ).rejects.toMatchObject({ status: 504 });
  });

  it("paginates, deduplicates IDs, filters by Jakarta send month and preserves distinct counters", async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      ID: i + 1,
      IDType: "Campaign",
      SendTimeStart: timestamp("2031-09-02T00:00:00Z"),
    }));
    rows[42] = {
      ID: 43,
      IDType: "Campaign",
      SendTimeStart: timestamp("2031-08-31T18:00:00Z"),
    };
    const source = timestamp("2031-08-31T19:15:00Z");
    const overview = {
      ID: 101,
      IDType: "Campaign",
      SendTimeStart: source,
      Title: "Synthetic news",
      Subject: "Hello",
      SenderEmail: "sender@example.invalid",
      Status: 2,
      DeliveredCount: 71,
    };
    const request = vi.fn<typeof fetch>(async (target) => {
      const url = new URL(String(target));
      if (url.pathname.endsWith("campaignoverview")) {
        const offset = url.searchParams.get("Offset");
        if (offset === "0") return page(rows);
        if (offset === "100")
          return page([overview, { ...overview }, { ID: 901, IDType: "NL" }]);
        expect(offset).toBe("103");
        return page([]);
      }
      expect(Object.fromEntries(url.searchParams)).toEqual({
        SourceId: url.searchParams.get("SourceId"),
        CounterSource: "Campaign",
        CounterTiming: "Message",
        CounterResolution: "Lifetime",
      });
      const id = url.searchParams.get("SourceId");
      expect(id).not.toBe("901");
      return id === "101"
        ? page([
            {
              SourceID: "101",
              Total: "95",
              MessageSentCount: 76,
              MessageOpenedCount: 12,
              EventOpenedCount: 29,
              MessageClickedCount: "4",
              EventClickedCount: 7,
              MessageDeferredCount: 0,
              MessageQueuedCount: 2,
            },
          ])
        : page([]);
    });
    const campaigns = await new MailjetClient(
      credentials,
      request,
    ).fetchCampaigns("2031-09", new AbortController().signal);
    expect(campaigns).toHaveLength(101);
    expect(request).toHaveBeenCalledTimes(104);
    expect(campaigns.at(-1)).toMatchObject({
      id: "101",
      name: "Synthetic news",
      subject: "Hello",
      status: "2",
      originalSentAt: String(source),
      sentAt: "2031-08-31T19:15:00.000Z",
      senderEmail: "sender@example.invalid",
      metrics: {
        total: 95,
        sent: 76,
        delivered: 76,
        opened: 12,
        openEvents: 29,
        clicked: 4,
        clickEvents: 7,
        deferred: 0,
        queued: 2,
        blocked: null,
        softBounced: null,
      },
    });
    expect(campaigns.find(({ id }) => id === "43")).toBeDefined();
    request.mockClear();
    const previous = await new MailjetClient(
      credentials,
      request,
    ).fetchCampaigns("2031-08", new AbortController().signal);
    expect(previous).toEqual([]);
    expect(request).toHaveBeenCalledTimes(3);
  });

  it("fails the pull if counters come from an unrelated campaign", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        page([{ IDType: "Campaign", ID: 101, SendTimeStart: 1946073600 }]),
      )
      .mockResolvedValueOnce(page([]))
      .mockResolvedValueOnce(page([{ SourceID: 102, MessageOpenedCount: 8 }]));
    await expect(
      new MailjetClient(credentials, request).fetchCampaigns(
        undefined,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ status: 502 });
  });
});

describe("Mailjet credential encryption", () => {
  it("requires a 32-byte key, authenticates each envelope and scopes it to the API key", () => {
    vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY", "unusable");
    expect(mailjetEncryptionKey()).toBeNull();
    vi.stubEnv(
      "MAILJET_CREDENTIAL_ENCRYPTION_KEY",
      Buffer.alloc(32, 5).toString("base64"),
    );
    const key = mailjetEncryptionKey()!;
    const scope = mailjetAccountScope(credentials.apiKey);
    const one = encryptMailjetCredentials(credentials, key, scope);
    const two = encryptMailjetCredentials(credentials, key, scope);
    expect(one).not.toBe(two);
    expect(one).not.toContain(credentials.secretKey);
    expect(one).not.toContain(credentials.apiKey);
    expect(decryptMailjetCredentials(one, key, scope)).toEqual(credentials);
    expect(() => decryptMailjetCredentials(one, key, "different")).toThrow(
      /decrypt/,
    );
    expect(() =>
      decryptMailjetCredentials(one, Buffer.alloc(32, 4), scope),
    ).toThrow(/decrypt/);
    expect(() =>
      decryptMailjetCredentials(one.replace(/^v1\./, "v2."), key, scope),
    ).toThrow(/decrypt/);
  });
});

it("does not retrieve detail content from a linked draft modified after the send", async () => {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      page([
        {
          ID: 71,
          NewsLetterID: 142,
          Subject: "Synthetic",
          SendStartAt: "2026-10-01T09:00:00Z",
        },
      ]),
    )
    .mockResolvedValueOnce(
      page([
        {
          ID: 142,
          CampaignID: 71,
          Status: 2,
          Subject: "Synthetic",
          ModifiedAt: "2026-10-01T10:00:00Z",
        },
      ]),
    );
  await expect(
    new MailjetClient(credentials, request).getCampaignCreative("71"),
  ).resolves.toMatchObject({
    reason: expect.stringMatching(/verifiable sent version/),
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(String(request.mock.calls[1]?.[0])).toMatch(/\/campaigndraft\/142$/);
});
