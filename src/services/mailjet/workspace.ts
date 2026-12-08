import { randomUUID } from "node:crypto";
import {
  createSupabaseAdminClient,
  getSupabaseSecretKey,
} from "@/lib/supabase/server";
import {
  mailjetReportPeriod,
  type MailjetCampaign,
  type MailjetCredentials,
  type MailjetStatus,
  type MailjetSyncProgress,
  type MailjetSyncFailure,
  type SavedMailjetCampaign,
} from "@/features/mailjet/model";
import { MailjetClient } from "./client";
import {
  decryptMailjetCredentials,
  encryptMailjetCredentials,
  mailjetAccountScope,
  mailjetEncryptionKey,
  mailjetKeyVersion,
} from "./credentials";
import { MailjetError, publicMailjetSyncError } from "./errors";
import { retrieveCreative } from "./creative-cache";
import type { CachedCreative } from "@/features/mailjet/creative-model";

const WORKSPACE = "default";
const CONNECTION = "mailjet_connection";
const SYNC_DEADLINE_MS = 230_000;
const LEASE_MS = 280_000;
type Admin = ReturnType<typeof createSupabaseAdminClient>;
type Connection = {
  revision: string;
  account_scope: string | null;
  verified_at: string | null;
  sync_expires_at: string | null;
  sync_started_at: string | null;
  sync_progress: MailjetSyncProgress | null;
  last_sync_failure: MailjetSyncFailure | null;
};

function database() {
  if (!getSupabaseSecretKey())
    throw new MailjetError(
      "Mailjet requires server-side Supabase configuration.",
      503,
    );
  return createSupabaseAdminClient();
}

function storageError() {
  return new MailjetError(
    "Mailjet storage is unavailable. Verify the workspace migration and try again.",
    503,
  );
}

function encryptionKey(version = mailjetKeyVersion()) {
  const key = mailjetEncryptionKey(version);
  if (!key)
    throw new MailjetError(
      "Configure MAILJET_CREDENTIAL_ENCRYPTION_KEY on the server to save or use Mailjet keys.",
      503,
    );
  return key;
}

async function readConnection(db: Admin): Promise<Connection> {
  const result = await db
    .from(CONNECTION)
    .select(
      "revision,account_scope,verified_at,sync_expires_at,sync_started_at,sync_progress,last_sync_failure",
    )
    .eq("workspace_id", WORKSPACE)
    .single();
  if (result.error) throw storageError();
  return result.data;
}

async function readStatus(
  db: Admin,
  state: Connection,
): Promise<MailjetStatus> {
  let lastSyncAt: string | null = null;
  let campaignCount = 0;
  if (state.account_scope) {
    const result = await db
      .from("mailjet_account_snapshots")
      .select("synced_at,campaign_count")
      .eq("workspace_id", WORKSPACE)
      .eq("account_scope", state.account_scope)
      .maybeSingle();
    if (result.error) throw storageError();
    lastSyncAt = result.data?.synced_at ?? null;
    campaignCount = result.data?.campaign_count ?? 0;
  }
  const syncing = Boolean(
    state.sync_expires_at && Date.parse(state.sync_expires_at) > Date.now(),
  );
  return {
    secureStorage: Boolean(state.verified_at && state.account_scope),
    syncing,
    progress: syncing ? (state.sync_progress ?? undefined) : undefined,
    syncStartedAt: syncing ? (state.sync_started_at ?? undefined) : undefined,
    lastFailure:
      state.last_sync_failure &&
      (!lastSyncAt ||
        Date.parse(state.last_sync_failure.at) > Date.parse(lastSyncAt))
        ? state.last_sync_failure
        : undefined,
    connected: Boolean(state.verified_at && state.account_scope),
    verifiedAt: state.verified_at,
    lastSyncAt,
    campaignCount,
    encryptionReady: Boolean(mailjetEncryptionKey()),
  };
}

export async function loadMailjetWorkspace(period?: string) {
  const db = database();
  const state = await readConnection(db);
  const status = await readStatus(db, state);
  const campaigns: SavedMailjetCampaign[] = [];
  if (period && state.account_scope) {
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      let query = db
        .from("mailjet_campaigns")
        .select("campaign,stats_retrieved_at")
        .eq("workspace_id", WORKSPACE)
        .eq("account_scope", state.account_scope);
      if (period !== "all") query = query.eq("report_period", period);
      const result = await query
        .order("campaign_id")
        .range(offset, offset + pageSize - 1);
      if (result.error) throw storageError();
      for (const row of result.data) {
        campaigns.push({
          ...(row.campaign as MailjetCampaign),
          statsRetrievedAt: row.stats_retrieved_at,
        });
      }
      if (result.data.length < pageSize) break;
    }
    campaigns.sort(
      (a, b) =>
        (b.sentAt ?? "").localeCompare(a.sentAt ?? "") ||
        a.id.localeCompare(b.id),
    );
  }
  return { status, campaigns };
}

function savedCredentials(ciphertext: string, scope: string) {
  try {
    const version = /^v([1-9]\d{0,2})\./.exec(ciphertext)?.[1];
    if (!version) throw new Error();
    return decryptMailjetCredentials(
      ciphertext,
      encryptionKey(version),
      scope,
      version,
    );
  } catch {
    throw new MailjetError(
      "The saved Mailjet keys could not be decrypted. Ask an administrator to replace them.",
      503,
    );
  }
}

function whenIdle(
  db: Admin,
  state: Connection,
  changes: Record<string, unknown>,
) {
  return db
    .from(CONNECTION)
    .update(changes)
    .eq("workspace_id", WORKSPACE)
    .eq("revision", state.revision)
    .or(
      `sync_expires_at.is.null,sync_expires_at.lte.${new Date().toISOString()}`,
    );
}

function busyError() {
  return new MailjetError(
    "Mailjet synchronization is running or the connection changed. Refresh and try again.",
    409,
  );
}

export async function testMailjetConnection(credentials?: MailjetCredentials) {
  if (credentials) return new MailjetClient(credentials).testConnection();
  const result = await database()
    .from(CONNECTION)
    .select("account_scope,credentials_ciphertext")
    .eq("workspace_id", WORKSPACE)
    .single();
  if (result.error) throw storageError();
  if (!result.data.account_scope || !result.data.credentials_ciphertext) {
    throw new MailjetError(
      "Enter both Mailjet keys to test the connection.",
      400,
    );
  }
  return new MailjetClient(
    savedCredentials(
      result.data.credentials_ciphertext,
      result.data.account_scope,
    ),
  ).testConnection();
}

export async function setMailjetConnection(
  credentials: MailjetCredentials | null,
) {
  const db = database();
  const state = await readConnection(db);
  let accountScope: string | null = null;
  let ciphertext: string | null = null;
  let verifiedAt: string | null = null;
  let empty = false;
  if (credentials) {
    const version = mailjetKeyVersion();
    const key = encryptionKey(version);
    ({ empty } = await testMailjetConnection(credentials));
    accountScope = mailjetAccountScope(credentials.apiKey);
    ciphertext = encryptMailjetCredentials(
      credentials,
      key,
      accountScope,
      version,
    );
    verifiedAt = new Date().toISOString();
  }
  const result = await whenIdle(db, state, {
    revision: randomUUID(),
    account_scope: accountScope,
    credentials_ciphertext: ciphertext,
    verified_at: verifiedAt,
    sync_token: null,
    sync_expires_at: null,
    sync_started_at: null,
    sync_progress: null,
    last_sync_failure: null,
  })
    .select("revision")
    .maybeSingle();
  if (result.error) throw storageError();
  if (!result.data) throw busyError();
  return { empty };
}

export async function syncMailjetCampaigns(
  period?: string,
  notify?: (progress: MailjetSyncProgress) => void,
) {
  const db = database();
  const state = await readConnection(db);
  if (!state.account_scope)
    throw new MailjetError(
      "Connect Mailjet in Integration before syncing.",
      409,
    );

  const lease = randomUUID();
  const locked = await whenIdle(db, state, {
    sync_token: lease,
    sync_expires_at: new Date(Date.now() + LEASE_MS).toISOString(),
    sync_started_at: new Date().toISOString(),
    sync_progress: { stage: "connecting" },
  })
    .select("account_scope,credentials_ciphertext")
    .maybeSingle();
  if (locked.error) throw storageError();
  if (!locked.data) throw busyError();
  let lastUpdate = 0;
  let lastStage: MailjetSyncProgress["stage"] | undefined;
  let pending = Promise.resolve();
  const report = (progress: MailjetSyncProgress) => {
    notify?.(progress);
    const now = Date.now();
    if (progress.stage === lastStage && now - lastUpdate < 1200) return;
    if (progress.stage === "finalizing") return;
    lastUpdate = now;
    lastStage = progress.stage;
    pending = pending
      .then(async () => {
        await db
          .from(CONNECTION)
          .update({ sync_progress: progress })
          .eq("workspace_id", WORKSPACE)
          .eq("sync_token", lease);
      })
      .catch(() => undefined);
  };
  try {
    const client = new MailjetClient(
      savedCredentials(
        locked.data.credentials_ciphertext,
        locked.data.account_scope,
      ),
    );
    const campaigns = await client.fetchCampaigns(
      period,
      AbortSignal.timeout(SYNC_DEADLINE_MS),
      report,
    );
    report({ stage: "saving", total: campaigns.length });
    await pending;
    const committed = await db.rpc("commit_mailjet_campaign_sync", {
      lease,
      campaigns: campaigns.map((campaign) => ({
        id: campaign.id,
        period: campaign.sentAt
          ? mailjetReportPeriod(new Date(campaign.sentAt))
          : null,
        sentAt: campaign.sentAt,
        campaign,
      })),
    });
    if (committed.error) throw storageError();
    if (!committed.data) throw busyError();
    report({ stage: "finalizing", total: campaigns.length });
    return campaigns.length;
  } catch (error) {
    // Release only this run's lease. If cleanup fails, its expiry allows a retry.
    await db
      .from(CONNECTION)
      .update({
        sync_token: null,
        sync_expires_at: null,
        sync_progress: null,
        last_sync_failure: {
          at: new Date().toISOString(),
          message: publicMailjetSyncError(error),
        },
      })
      .eq("workspace_id", WORKSPACE)
      .eq("sync_token", lease)
      .then(undefined, () => undefined);
    throw error;
  }
}

export async function loadMailjetCreative(
  campaignId: string,
  refresh: boolean,
) {
  const db = database();
  const state = await readConnection(db);
  const scope = state.account_scope;
  if (!scope)
    throw new MailjetError("Connect Mailjet before opening a creative.", 409);

  const campaign = await db
    .from("mailjet_campaigns")
    .select("campaign_id")
    .eq("workspace_id", WORKSPACE)
    .eq("account_scope", scope)
    .eq("campaign_id", campaignId)
    .maybeSingle();
  if (campaign.error) throw storageError();
  if (!campaign.data)
    throw new MailjetError(
      "Campaign not found in the saved Mailjet workspace.",
      404,
    );

  return retrieveCreative({
    campaignId,
    refresh,
    getCredentials: async () => {
      const result = await db
        .from(CONNECTION)
        .select("credentials_ciphertext")
        .eq("workspace_id", WORKSPACE)
        .eq("revision", state.revision)
        .eq("account_scope", scope)
        .maybeSingle();
      if (result.error) throw storageError();
      if (!result.data)
        throw new MailjetError(
          "The Mailjet connection changed. Try again.",
          409,
        );
      return savedCredentials(result.data.credentials_ciphertext, scope);
    },
    read: async () => {
      const result = await db
        .from("mailjet_creatives")
        .select("creative")
        .eq("workspace_id", WORKSPACE)
        .eq("account_scope", scope)
        .eq("campaign_id", campaignId)
        .order("retrieved_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (result.error) throw storageError();
      return result.data ? (result.data.creative as CachedCreative) : null;
    },
    write: async (creative) => {
      const result = await db.from("mailjet_creatives").upsert(
        {
          workspace_id: WORKSPACE,
          account_scope: scope,
          campaign_id: campaignId,
          source: creative.source,
          retrieved_at: creative.retrievedAt,
          creative,
        },
        { onConflict: "workspace_id,account_scope,campaign_id,source" },
      );
      if (result.error) throw storageError();
    },
  });
}
