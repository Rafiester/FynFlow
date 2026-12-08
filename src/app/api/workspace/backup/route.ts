import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  allowsLocalWorkspace,
  loadLocalWorkspaceDataset,
} from "@/services/local/local-workspace-dataset";
import { allPushReports } from "@/services/local/push-reports";
import { dataDirectory } from "@/services/local/data-directory";
import { emptyWorkspace, workspaceBackup } from "@/lib/persistence/workspace";
import {
  createSupabaseAdminClient,
  requireActiveUser,
} from "@/lib/supabase/server";
import {
  loadSharedWorkspaceDataset,
  readAll,
  sharedRevision,
} from "@/services/supabase/workspace-service";

async function localCampaigns() {
  const directory = join(dataDirectory(), "mailjet");
  let files: string[];
  try {
    files = await readdir(directory);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return Promise.all(
    files
      .filter((f) => /^[a-f0-9]{64}\.json$/.test(f))
      .map(async (file) => {
        const { lastSyncAt, campaigns } = JSON.parse(
          await readFile(join(directory, file), "utf8")
        );
        if (typeof lastSyncAt !== "string" || !Array.isArray(campaigns))
          throw Error("Invalid campaign snapshot.");
        return { scope: file.slice(0, -5), lastSyncAt, campaigns };
      })
  );
}

export async function GET(request: Request) {
  try {
    const local = allowsLocalWorkspace(request.headers);
    const auth = local ? null : await requireActiveUser(["administrator"]);
    if (auth && !auth.ok)
      return Response.json({ error: auth.error }, { status: auth.status });
    if (auth && auth.user.status !== "active") return Response.json({error:"Active administrator required."},{status:403});
    const revision = auth ? await sharedRevision(auth.supabase) : null;
    const dataset = auth
      ? await loadSharedWorkspaceDataset(auth.supabase)
      : ((await loadLocalWorkspaceDataset()) ?? emptyWorkspace());
    const backup = workspaceBackup(dataset);
    const push = auth
      ? (await readAll(auth.supabase, "push_notification_reports", "period"))
          .data
      : await allPushReports();
    let mailjet;
    if (auth) {
      const admin = createSupabaseAdminClient();
      const [accounts, records] = await Promise.all([
        readAll(admin, "mailjet_account_snapshots", "account_scope"),
        readAll(admin, "mailjet_campaigns", "account_scope", "campaign_id"),
      ]);
      mailjet = accounts.data!.map((a) => ({
        scope: a.account_scope,
        lastSyncAt: a.synced_at,
        campaigns: records
          .data!.filter((r) => r.account_scope === a.account_scope)
          .map((r) => ({
            ...r.campaign,
            statsRetrievedAt: r.stats_retrieved_at,
          })),
      }));
      if (
        mailjet.reduce((n, a) => n + a.campaigns.length, 0) !==
        records.data!.length
      )
        throw Error("Unmatched campaign scope.");
    } else mailjet = await localCampaigns();
    if (auth && revision !== (await sharedRevision(auth.supabase)))
      throw Error("Workspace changed during backup.");
    return Response.json(
      {
        ...backup,
        pushReports: push,
        mailjet,
        counts: {
          ...backup.counts,
          pushReports: push!.length,
          mailjetCampaigns: mailjet.reduce((n, a) => n + a.campaigns.length, 0),
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json(
      { error: "Backup could not read all saved records." },
      { status: 503 }
    );
  }
}
