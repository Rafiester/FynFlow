import { dataDirectory } from "@/services/local/data-directory";
import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import {
  credentialsSchema,
  mailjetReportPeriod,
  type MailjetCredentials,
  type MailjetStatus,
  type MailjetSyncProgress,
  type MailjetSyncFailure,
  type SavedMailjetCampaign,
} from "@/features/mailjet/model";
import { MailjetClient } from "./client";
import { mailjetAccountScope } from "./credentials";
import { MailjetError, publicMailjetSyncError } from "./errors";
import { createLocalCredentialStore } from "./local-credentials";
import { retrieveCreative } from "./creative-cache";
import type { CachedCreative } from "@/features/mailjet/creative-model";

type Snapshot = { lastSyncAt: string; campaigns: SavedMailjetCampaign[] };
type LocalSession = {
  override?: MailjetCredentials | null;
  verifiedAt?: string;
  operation?: "sync" | "connection";
  progress?: MailjetSyncProgress;
  startedAt?: string;
  migration?: Promise<void>;
};

// Keep UI-provided keys in the local server process across development reloads.
const runtime = globalThis as typeof globalThis & {
  pmCortexLocalMailjet?: LocalSession;
};
const session = () => (runtime.pmCortexLocalMailjet ??= {});
const directory = () => join(dataDirectory(), "mailjet");

// Adopt a previously verified session once, without asking the operator to
// re-enter credentials or issuing another Mailjet request.
async function configuration() {
  const store = createLocalCredentialStore();
  const state = session();
  const priorKeys = state.override;
  const verifiedAt = state.verifiedAt;
  if (priorKeys && verifiedAt) {
    state.migration ??= (async () => {
      if ((await store.load()) === undefined)
        await store.save(priorKeys, verifiedAt);
      state.override = undefined;
      state.verifiedAt = undefined;
    })().finally(() => {
      state.migration = undefined;
    });
  }
  if (state.migration) await state.migration;
  const saved = await store.load();
  if (saved !== undefined) return saved;
  const credentials = credentialsSchema.safeParse({
    apiKey: process.env.MAILJET_API_KEY,
    secretKey: process.env.MAILJET_SECRET_KEY,
  }).data;
  return credentials ? { credentials, verifiedAt: null } : null;
}

async function configuredCredentials() {
  const keys = (await configuration())?.credentials;
  if (!keys)
    throw new MailjetError("Enter and save both Mailjet keys first.", 400);
  return keys;
}

function storageError() {
  return new MailjetError(
    "Could not access the local Mailjet campaign snapshot.",
    500,
  );
}

const snapshotPath = (keys: MailjetCredentials) =>
  join(directory(), `${mailjetAccountScope(keys.apiKey)}.json`);

async function readSnapshot(
  keys: MailjetCredentials,
): Promise<Snapshot | null> {
  try {
    const snapshot = JSON.parse(
      await readFile(snapshotPath(keys), "utf8"),
    ) as Snapshot;
    if (
      typeof snapshot?.lastSyncAt !== "string" ||
      !Array.isArray(snapshot.campaigns)
    ) {
      throw storageError();
    }
    return snapshot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw storageError();
  }
}

async function writePrivateJson(target: string, data: unknown) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(data), {
      mode: 0o600,
      flag: "wx",
    });
    await rename(temporary, target);
  } catch {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw storageError();
  }
}

async function writeSnapshot(keys: MailjetCredentials, snapshot: Snapshot) {
  await mkdir(directory(), { recursive: true, mode: 0o700 });
  await writePrivateJson(snapshotPath(keys), snapshot);
}

const failurePath = (keys: MailjetCredentials) =>
  join(directory(), `${mailjetAccountScope(keys.apiKey)}.failure.json`);

async function readFailure(keys: MailjetCredentials, lastSyncAt?: string) {
  try {
    const failure = JSON.parse(
      await readFile(failurePath(keys), "utf8"),
    ) as MailjetSyncFailure;
    return !lastSyncAt || Date.parse(failure.at) > Date.parse(lastSyncAt)
      ? failure
      : undefined;
  } catch {
    return undefined;
  }
}

async function withOperation<T>(
  operation: NonNullable<LocalSession["operation"]>,
  run: () => Promise<T>,
) {
  if (session().operation)
    throw new MailjetError(
      "Another Mailjet request is in progress. Try again shortly.",
      409,
    );
  session().operation = operation;
  try {
    return await run();
  } finally {
    session().operation = undefined;
    session().progress = undefined;
    session().startedAt = undefined;
  }
}

export const localMailjet = {
  async load(period?: string) {
    const saved = await configuration();
    const keys = saved?.credentials;
    const snapshot = keys ? await readSnapshot(keys) : null;
    const status: MailjetStatus = {
      connected: Boolean(saved?.verifiedAt),
      secureStorage: Boolean(saved?.verifiedAt),
      credentialsConfigured: Boolean(keys),
      verifiedAt: saved?.verifiedAt ?? null,
      lastSyncAt: snapshot?.lastSyncAt ?? null,
      campaignCount: snapshot?.campaigns.length ?? 0,
      syncing: session().operation === "sync",
      progress: session().progress,
      syncStartedAt: session().startedAt,
      lastFailure: keys
        ? await readFailure(keys, snapshot?.lastSyncAt)
        : undefined,
      encryptionReady: true,
    };
    const campaigns = period
      ? (snapshot?.campaigns ?? []).filter(
          ({ sentAt }) =>
            period === "all" ||
            (sentAt && mailjetReportPeriod(new Date(sentAt)) === period),
        )
      : [];
    return { status, campaigns };
  },

  async creative(campaignId: string, refresh: boolean) {
    const keys = await configuredCredentials();
    const snapshot = await readSnapshot(keys);
    if (!snapshot?.campaigns.some(({ id }) => id === campaignId)) {
      throw new MailjetError(
        "Campaign not found in the saved Mailjet workspace.",
        404,
      );
    }
    const location = join(
      directory(),
      "creative",
      mailjetAccountScope(keys.apiKey),
      campaignId,
    );
    return retrieveCreative({
      campaignId,
      refresh,
      getCredentials: () => keys,
      read: async () => {
        try {
          const files = (await readdir(location)).filter((file) =>
            /^draft-[1-9]\d*\.json$/.test(file),
          );
          const entries: CachedCreative[] = await Promise.all(
            files.map(async (file) =>
              JSON.parse(await readFile(join(location, file), "utf8")),
            ),
          );
          return (
            entries.sort((a, b) =>
              b.retrievedAt.localeCompare(a.retrievedAt),
            )[0] ?? null
          );
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
          throw storageError();
        }
      },
      write: async (creative) => {
        await mkdir(location, { recursive: true, mode: 0o700 });
        await writePrivateJson(
          join(location, `${creative.source}.json`),
          creative,
        );
      },
    });
  },

  test(keys?: MailjetCredentials) {
    return withOperation("connection", async () => {
      if (keys) return new MailjetClient(keys).testConnection();
      const saved = await configuration();
      if (!saved)
        throw new MailjetError(
          "Enter both Mailjet keys to test the connection.",
          400,
        );
      const result = await new MailjetClient(
        saved.credentials,
      ).testConnection();
      if (!saved.verifiedAt) {
        await createLocalCredentialStore().save(
          saved.credentials,
          new Date().toISOString(),
        );
      }
      return result;
    });
  },

  set(keys: MailjetCredentials | null) {
    return withOperation("connection", async () => {
      if (session().migration) await session().migration;
      const store = createLocalCredentialStore();
      if (!keys) {
        await store.disconnect();
        session().override = undefined;
        session().verifiedAt = undefined;
        return { empty: true };
      }
      const result = await new MailjetClient(keys).testConnection();
      await store.save(keys, new Date().toISOString());
      session().override = undefined;
      session().verifiedAt = undefined;
      return result;
    });
  },

  sync(period?: string, notify?: (progress: MailjetSyncProgress) => void) {
    return withOperation("sync", async () => {
      session().startedAt = new Date().toISOString();
      const report = (progress: MailjetSyncProgress) => {
        session().progress = progress;
        notify?.(progress);
      };
      report({ stage: "connecting" });
      const saved = await configuration();
      if (!saved)
        throw new MailjetError("Enter and save both Mailjet keys first.", 400);
      const keys = saved.credentials;
      try {
        const prior = await readSnapshot(keys);
        const fetched = await new MailjetClient(keys).fetchCampaigns(
          period,
          AbortSignal.timeout(230_000),
          report,
        );
        const now = new Date().toISOString();
        const campaigns = new Map(prior?.campaigns.map((row) => [row.id, row]));
        for (const campaign of fetched)
          campaigns.set(campaign.id, { ...campaign, statsRetrievedAt: now });
        const sorted = [...campaigns.values()].sort(
          (a, b) =>
            (b.sentAt ?? "").localeCompare(a.sentAt ?? "") ||
            a.id.localeCompare(b.id),
        );
        report({ stage: "saving", total: fetched.length });
        if (!saved.verifiedAt)
          await createLocalCredentialStore().save(keys, now);
        await writeSnapshot(keys, { lastSyncAt: now, campaigns: sorted });
        report({ stage: "finalizing", total: fetched.length });
        return fetched.length;
      } catch (error) {
        await mkdir(directory(), { recursive: true, mode: 0o700 })
          .then(() =>
            writePrivateJson(failurePath(keys), {
              at: new Date().toISOString(),
              message: publicMailjetSyncError(error),
            }),
          )
          .catch(() => undefined);
        throw error;
      }
    });
  },
};
