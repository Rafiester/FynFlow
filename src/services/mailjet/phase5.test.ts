import { mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
import { createLocalCredentialStore } from "./local-credentials";
import {
  decryptMailjetCredentials,
  encryptMailjetCredentials,
  mailjetEncryptionKey,
} from "./credentials";
import { mailjetSyncResponse, startMailjetSync } from "./sync-stream";

const credentials = {
  apiKey: "test-key-for-encryption",
  secretKey: "test-secret-for-encryption",
};
const verifiedAt = "2031-02-03T10:20:00.000Z";

it("recovers encrypted credentials from disk, keeps the key separate and refuses to generate a missing key", async () => {
  const root = await mkdtemp(join(tmpdir(), "pm-cortex-mailjet-"));
  try {
    const store = createLocalCredentialStore(root);
    await store.save(credentials, verifiedAt);
    const encrypted = join(root, "mailjet-credentials", "connection.json");
    const key = join(root, "mailjet-keys", "v1.key");
    const text = await readFile(encrypted, "utf8");
    expect(text).toContain('"ciphertext":"v1.');
    expect(text).not.toContain(credentials.secretKey);
    expect(text).not.toContain(credentials.apiKey);
    expect((await stat(encrypted)).mode & 0o777).toBe(0o600);
    expect((await stat(key)).mode & 0o777).toBe(0o600);
    expect((await stat(join(root, "mailjet-keys"))).mode & 0o777).toBe(0o700);
    expect(await createLocalCredentialStore(root).load()).toEqual({
      credentials,
      verifiedAt,
    });
    await rm(key);
    await expect(store.load()).rejects.toMatchObject({ status: 503 });
    await expect(
      store.save({ ...credentials, secretKey: "new-secret" }, verifiedAt),
    ).rejects.toMatchObject({ status: 503 });
    await expect(stat(key)).rejects.toMatchObject({ code: "ENOENT" });
    expect(await readFile(encrypted, "utf8")).toBe(text);
    await store.disconnect();
    expect(await store.load()).toBeNull();
    expect(await readFile(encrypted, "utf8")).toBe('{"state":"disconnected"}');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("authenticates versioned envelopes without weakening version-one compatibility", () => {
  const oldKey = Buffer.alloc(32, 1);
  const newKey = Buffer.alloc(32, 2);
  vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY", oldKey.toString("base64"));
  vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION", "2");
  vi.stubEnv("MAILJET_CREDENTIAL_ENCRYPTION_KEY_V2", newKey.toString("base64"));
  try {
    expect(mailjetEncryptionKey()).toEqual(newKey);
    const old = encryptMailjetCredentials(credentials, oldKey, "test-scope");
    const newer = encryptMailjetCredentials(
      credentials,
      newKey,
      "test-scope",
      "2",
    );
    expect(
      decryptMailjetCredentials(old, mailjetEncryptionKey("1")!, "test-scope"),
    ).toEqual(credentials);
    expect(
      decryptMailjetCredentials(
        newer,
        mailjetEncryptionKey("2")!,
        "test-scope",
        "2",
      ),
    ).toEqual(credentials);
    expect(() =>
      decryptMailjetCredentials(
        newer.replace(/^v2/, "v1"),
        newKey,
        "test-scope",
      ),
    ).toThrow();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("pushes actual progress and lets another connection attach without starting a duplicate", async () => {
  const run = startMailjetSync("test", async (progress) => {
    progress({ stage: "campaigns", scanned: 3 });
    progress({ stage: "saving", total: 3 });
    return 3;
  });
  expect(() => startMailjetSync("test", async () => 3)).toThrow(
    /already running/,
  );
  const stream = mailjetSyncResponse("test");
  const attached = mailjetSyncResponse("test");
  expect(await run.completion).toBe(3);
  for (const result of [stream, attached]) {
    const body = await result.text();
    expect(body).toContain('"scanned":3');
    expect(body).toContain('"stage":"saving"');
    expect(body).toContain('"type":"complete","count":3');
  }
  expect(mailjetSyncResponse("test").status).toBe(204);
});

it("sends an SSE heartbeat during idle progress and releases the timer on disconnect", async () => {
  vi.useFakeTimers();
  const { promise, resolve } = Promise.withResolvers<number>();
  const run = startMailjetSync("idle-test", () => promise);
  const reader = mailjetSyncResponse("idle-test").body!.getReader();
  try {
    await reader.read();
    await vi.advanceTimersByTimeAsync(15_000);
    const event = await reader.read();
    expect(new TextDecoder().decode(event.value)).toBe(": keep-alive\n\n");
    await reader.cancel();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    resolve(0);
    await run.completion;
    vi.useRealTimers();
  }
});

it("returns a sanitized terminal failure instead of completion", async () => {
  const run = startMailjetSync("failed-test", async () => {
    throw new Error("sensitive internal details");
  });
  const stream = mailjetSyncResponse("failed-test");
  await expect(run.completion).rejects.toThrow();
  const body = await stream.text();
  expect(body).toContain('"type":"failure"');
  expect(body).not.toMatch(/complete"|sensitive internal details/);
});

it("leaves the committed connection and snapshot unchanged after invalid replacement or a failed sync", async () => {
  const root = await mkdtemp(join(tmpdir(), "pm-cortex-mailjet-workspace-"));
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
  await mkdir(join(root, ".local", "workspace"), { recursive: true });
  const { localMailjet } = await import("./local-workspace");
  let failStatistics = false;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input));
      const auth = new Headers(init?.headers).get("authorization");
      if (
        auth !==
        "Basic " +
          Buffer.from(
            `${credentials.apiKey}:${credentials.secretKey}`,
          ).toString("base64")
      ) {
        return new Response(null, { status: 401 });
      }
      if (url.pathname.endsWith("/statcounters")) {
        return failStatistics
          ? new Response(null, { status: 500 })
          : Response.json({
              Data: [{ SourceID: 555, Total: 10, MessageSentCount: 9 }],
            });
      }
      return Response.json({
        Data:
          Number(url.searchParams.get("Offset")) > 0
            ? []
            : [
                {
                  ID: 555,
                  IDType: "Campaign",
                  SendTimeStart: Date.parse("2031-02-03T09:00:00Z") / 1000,
                  Title: "Synthetic campaign",
                },
              ],
      });
    }),
  );
  try {
    await localMailjet.set(credentials);
    await localMailjet.sync("2031-02");
    const before = await localMailjet.load("2031-02");
    await expect(
      localMailjet.set({ ...credentials, secretKey: "invalid-replacement" }),
    ).rejects.toMatchObject({ status: 422 });
    expect(await localMailjet.load("2031-02")).toEqual(before);
    failStatistics = true;
    await expect(localMailjet.sync("2031-02")).rejects.toMatchObject({
      status: 502,
    });
    const failed = await localMailjet.load("2031-02");
    expect(failed.campaigns).toEqual(before.campaigns);
    expect(failed.status.lastSyncAt).toBe(before.status.lastSyncAt);
    expect(failed.status.lastFailure).toBeDefined();
    await localMailjet.set(null);
    expect((await localMailjet.load("all")).status.connected).toBe(false);
    expect(
      await readFile(
        join(root, ".local", "mailjet-credentials", "connection.json"),
        "utf8",
      ),
    ).not.toContain("ciphertext");
    await localMailjet.set(credentials);
    expect((await localMailjet.load("2031-02")).campaigns).toEqual(
      before.campaigns,
    );
  } finally {
    cwd.mockRestore();
    vi.unstubAllGlobals();
    await rm(root, { recursive: true, force: true });
  }
});
