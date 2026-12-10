import { randomUUID } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type { KlaarinPreviewProject } from "@/features/klaarin/connection-model";
import type {
  KlaarinExternalProjectRow,
  KlaarinProjectDirectorySummary,
  KlaarinProjectSyncRun,
} from "@/features/klaarin/project-directory-model";
import {
  buildKlaarinProjectDirectorySummary,
  buildSafeProjectCode,
  type MatchingWorkspaceProjectInput,
} from "@/lib/calculations/klaarin-project-matching";
import type { DataSource } from "@/types/domain";
import { getKlaarinConfiguration, resolveKlaarinAccess, savedKlaarinConnection, withKlaarinAccess } from "./connection";
import { readKlaarin } from "./mcp";
import { KlaarinFailure } from "./oauth";

const directoryTable = "klaarin_project_directory";
const syncRunsTable = "klaarin_project_sync_runs";
const linksTable = "klaarin_task_project_links";

function safeKlaarinProjectUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (["https://klaarin.com", "https://app.klaarin.com"].includes(parsed.origin) && !parsed.username && !parsed.password) {
      return parsed.href;
    }
  } catch {
    // Ignore invalid external URLs safely.
  }
  return null;
}

function normalizeDateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : null;
}

function mapExternalStatusToLocalStatus(status: string | null | undefined): "active" | "maintenance" | "on_hold" | "completed" | "planned" {
  const norm = (status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (norm === "completed" || norm === "done") return "completed";
  if (norm === "on_hold" || norm === "paused") return "on_hold";
  if (norm === "maintenance") return "maintenance";
  if (norm === "planned" || norm === "todo" || norm === "backlog") return "planned";
  return "active";
}

function externalChanged(prev: KlaarinExternalProjectRow, next: KlaarinPreviewProject): boolean {
  return (
    prev.name !== next.name ||
    (prev.status ?? null) !== (next.status ?? null) ||
    prev.start_date !== normalizeDateOnly(next.startDate) ||
    prev.deadline !== normalizeDateOnly(next.deadline) ||
    prev.url !== safeKlaarinProjectUrl(next.url) ||
    prev.external_created_at !== (next.createdAt ?? null) ||
    prev.external_updated_at !== (next.updatedAt ?? null) ||
    prev.is_unavailable
  );
}

export async function readKlaarinProjectDirectory(): Promise<KlaarinProjectDirectorySummary> {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();

  const [
    dirRes,
    linksRes,
    projectsRes,
    aliasesRes,
    tasksRes,
    timeEntriesRes,
    runsRes,
    successRes,
  ] = await Promise.all([
    db.from(directoryTable)
      .select("workspace_id,external_project_id,name,status,start_date,deadline,url,external_created_at,external_updated_at,is_ignored,ignored_at,is_unavailable,unavailable_at,last_synced_at")
      .eq("workspace_id", workspaceId)
      .order("name"),
    db.from(linksTable)
      .select("project_id,external_project_id,external_project_name,approved_at")
      .eq("workspace_id", workspaceId),
    db.from("projects")
      .select("id,import_order,code,name,primary_source,in_master_timeline,is_archived")
      .order("name"),
    db.from("project_aliases").select("project_id,label"),
    db.from("klaarin_task_directory")
      .select("project_id,external_project_id")
      .eq("workspace_id", workspaceId)
      .limit(10_000),
    db.from("klaarin_time_entries")
      .select("external_project_id")
      .eq("workspace_id", workspaceId)
      .is("removed_at", null)
      .limit(10_000),
    db.from(syncRunsTable)
      .select("id,started_at,finished_at,status,retrieved,inserted,updated,marked_unavailable,error")
      .eq("workspace_id", workspaceId)
      .order("started_at", { ascending: false })
      .limit(10),
    db.from(syncRunsTable)
      .select("finished_at")
      .eq("workspace_id", workspaceId)
      .eq("status", "succeeded")
      .order("finished_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (linksRes.error || projectsRes.error || aliasesRes.error) {
    throw new KlaarinFailure("task_storage");
  }
  if (dirRes.error && !dirRes.error.message?.includes("klaarin_project_directory")) {
    throw new KlaarinFailure("task_storage");
  }

  const aliasesByProject = new Map<string, string[]>();
  for (const row of (aliasesRes.data ?? []) as { project_id: string; label: string }[]) {
    const list = aliasesByProject.get(row.project_id) ?? [];
    list.push(row.label);
    aliasesByProject.set(row.project_id, list);
  }

  const rawProjects = (projectsRes.data ?? []) as {
    id: string;
    import_order: number | null;
    code: string;
    name: string;
    primary_source: DataSource;
    in_master_timeline: boolean | null;
    is_archived: boolean | null;
  }[];
  rawProjects.sort((a, b) => (a.import_order ?? -1) - (b.import_order ?? -1) || a.name.localeCompare(b.name));

  const workspaceProjects: MatchingWorkspaceProjectInput[] = rawProjects.map((p) => ({
    id: p.id,
    code: p.code,
    name: p.name,
    aliases: aliasesByProject.get(p.id) ?? [],
    primarySource: p.primary_source,
    inMasterTimeline: p.in_master_timeline !== false,
    isArchived: Boolean(p.is_archived),
  }));

  const taskCountsByPair = new Map<string, number>();
  for (const row of (tasksRes.data ?? []) as { project_id: string; external_project_id: number }[]) {
    const key = `${row.project_id}:${row.external_project_id}`;
    taskCountsByPair.set(key, (taskCountsByPair.get(key) ?? 0) + 1);
  }

  const timeEntryCountsByExtProject = new Map<number, number>();
  for (const row of (timeEntriesRes.data ?? []) as { external_project_id: number | null }[]) {
    if (row.external_project_id) {
      timeEntryCountsByExtProject.set(
        row.external_project_id,
        (timeEntryCountsByExtProject.get(row.external_project_id) ?? 0) + 1,
      );
    }
  }

  return buildKlaarinProjectDirectorySummary({
    externalProjects: (dirRes.error ? [] : (dirRes.data ?? [])) as KlaarinExternalProjectRow[],
    workspaceProjects,
    approvedLinks: (linksRes.data ?? []) as {
      project_id: string;
      external_project_id: number;
      external_project_name: string;
      approved_at: string;
    }[],
    taskCountsByPair,
    timeEntryCountsByExtProject,
    history: (runsRes.error ? [] : (runsRes.data ?? [])) as KlaarinProjectSyncRun[],
    lastSyncedAt: successRes.error ? null : (successRes.data?.finished_at ?? null),
  });
}

export async function syncKlaarinProjectDirectory(
  userId: string,
  configuration = getKlaarinConfiguration(),
): Promise<KlaarinProjectSyncRun> {
  const { workspaceId } = configuration;
  const db = createSupabaseAdminClient();
  const saved = await savedKlaarinConnection();
  const { saved: activeSaved } = await resolveKlaarinAccess(saved, configuration);
  const nowIso = new Date().toISOString();

  // Clear expired running lease older than 90s before acquiring run lock.
  await db.from(syncRunsTable)
    .update({ status: "failed", finished_at: nowIso, error: "timeout" })
    .eq("workspace_id", workspaceId)
    .eq("status", "running")
    .lte("started_at", new Date(Date.now() - 90_000).toISOString());

  const { data: runRow, error: startError } = await db.from(syncRunsTable)
    .insert({
      workspace_id: workspaceId,
      grant_id: activeSaved.grant_id,
      requested_by: userId,
    })
    .select("id,started_at,finished_at,status,retrieved,inserted,updated,marked_unavailable,error")
    .single();

  if (startError || !runRow) {
    throw new KlaarinFailure(startError?.code === "23505" ? "task_busy" : "task_storage");
  }

  try {
    const { result } = await withKlaarinAccess(
      activeSaved,
      configuration,
      (token) => readKlaarin(token, workspaceId, "projects"),
    );

    const existingRes = await db.from(directoryTable)
      .select("workspace_id,external_project_id,name,status,start_date,deadline,url,external_created_at,external_updated_at,is_ignored,ignored_at,is_unavailable,unavailable_at,last_synced_at")
      .eq("workspace_id", workspaceId);
    if (existingRes.error) throw new KlaarinFailure("task_storage");

    const existingById = new Map(
      ((existingRes.data ?? []) as KlaarinExternalProjectRow[]).map((r) => [r.external_project_id, r]),
    );

    const syncIso = new Date().toISOString();
    let inserted = 0;
    let updated = 0;

    const upsertRows = result.projects.map((p) => {
      const prev = existingById.get(p.id);
      if (!prev) inserted += 1;
      else if (externalChanged(prev, p)) updated += 1;
      return {
        workspace_id: workspaceId,
        external_project_id: p.id,
        name: p.name,
        status: p.status ?? null,
        start_date: normalizeDateOnly(p.startDate),
        deadline: normalizeDateOnly(p.deadline),
        url: safeKlaarinProjectUrl(p.url),
        external_created_at: p.createdAt ?? null,
        external_updated_at: p.updatedAt ?? null,
        is_unavailable: false,
        unavailable_at: null,
        last_synced_at: syncIso,
      };
    });

    if (upsertRows.length > 0) {
      const { error: upsertErr } = await db.from(directoryTable)
        .upsert(upsertRows, { onConflict: "workspace_id,external_project_id" });
      if (upsertErr) throw new KlaarinFailure("task_storage");
    }

    // Mark external projects no longer returned by list_projects as unavailable without deleting links/tasks.
    const seenIds = new Set(result.projects.map((p) => p.id));
    const missingIds = [...existingById.values()]
      .filter((prev) => !seenIds.has(prev.external_project_id) && !prev.is_unavailable)
      .map((prev) => prev.external_project_id);

    if (missingIds.length > 0) {
      const { error: missingErr } = await db.from(directoryTable)
        .update({ is_unavailable: true, unavailable_at: syncIso, last_synced_at: syncIso })
        .eq("workspace_id", workspaceId)
        .in("external_project_id", missingIds);
      if (missingErr) throw new KlaarinFailure("task_storage");
    }

    // Preserve approved project mappings and keep external_project_name fresh on rename.
    const { data: currentLinks } = await db.from(linksTable)
      .select("project_id,external_project_id,external_project_name")
      .eq("workspace_id", workspaceId);

    for (const link of (currentLinks ?? []) as { project_id: string; external_project_id: number; external_project_name: string }[]) {
      const latest = result.projects.find((p) => p.id === link.external_project_id);
      if (latest && latest.name !== link.external_project_name) {
        await db.from(linksTable)
          .update({ external_project_name: latest.name })
          .eq("workspace_id", workspaceId)
          .eq("project_id", link.project_id)
          .eq("external_project_id", link.external_project_id);
      }
    }

    const { data: finishedRow, error: finishErr } = await db.from(syncRunsTable)
      .update({
        status: "succeeded",
        finished_at: syncIso,
        retrieved: result.projects.length,
        inserted,
        updated,
        marked_unavailable: missingIds.length,
      })
      .eq("id", runRow.id)
      .select("id,started_at,finished_at,status,retrieved,inserted,updated,marked_unavailable,error")
      .single();

    if (finishErr || !finishedRow) throw new KlaarinFailure("task_storage");
    return finishedRow as KlaarinProjectSyncRun;
  } catch (err) {
    const code = err instanceof KlaarinFailure ? err.code : "provider";
    await db.from(syncRunsTable)
      .update({ status: "failed", finished_at: new Date().toISOString(), error: code })
      .eq("id", runRow.id);
    throw err;
  }
}

export async function linkKlaarinProject(params: {
  projectId: string;
  externalProjectId: number;
  userId: string;
  confirmReplaceExternalId?: number;
}) {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();

  const { data: ext, error: extErr } = await db.from(directoryTable)
    .select("external_project_id,name")
    .eq("workspace_id", workspaceId)
    .eq("external_project_id", params.externalProjectId)
    .maybeSingle();

  if (extErr) throw new KlaarinFailure("task_storage");
  if (!ext) throw new KlaarinFailure("task_mapping");

  // Idempotency guard: if the exact (project_id, external_project_id) mapping is already approved,
  // return without modifying links or clearing cached tasks.
  const { data: existingExact, error: existingErr } = await db
    .from(linksTable)
    .select("project_id,external_project_id")
    .eq("workspace_id", workspaceId)
    .eq("project_id", params.projectId)
    .eq("external_project_id", ext.external_project_id)
    .maybeSingle();

  if (existingErr) throw new KlaarinFailure("task_storage");
  if (
    existingExact &&
    existingExact.project_id === params.projectId &&
    existingExact.external_project_id === ext.external_project_id
  ) {
    return;
  }

  const { error } = await db.rpc("approve_klaarin_project_link", {
    p_workspace: workspaceId,
    p_project_id: params.projectId,
    p_external_project_id: ext.external_project_id,
    p_external_project_name: ext.name,
    p_actor: params.userId,
    p_expected_replace_external_id: params.confirmReplaceExternalId ?? null,
  });

  if (error) {
    if (error.message?.includes("task_mapping_conflict")) throw new KlaarinFailure("task_mapping_conflict");
    if (error.message?.includes("task_mapping")) throw new KlaarinFailure("task_mapping");
    throw new KlaarinFailure("task_storage");
  }
}

export async function unlinkKlaarinProject(params: {
  projectId: string;
  externalProjectId: number;
}) {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();

  const { error } = await db.rpc("unlink_klaarin_project_link", {
    p_workspace: workspaceId,
    p_project_id: params.projectId,
    p_external_project_id: params.externalProjectId,
  });

  if (error) {
    if (error.message?.includes("task_mapping")) throw new KlaarinFailure("task_mapping");
    throw new KlaarinFailure("task_storage");
  }
}

export async function registerKlaarinProject(params: {
  externalProjectId: number;
  userId: string;
  name?: string;
  code?: string;
  inMasterTimeline?: boolean;
}) {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();

  const [extRes, projectsRes] = await Promise.all([
    db.from(directoryTable)
      .select("external_project_id,name,status,is_unavailable")
      .eq("workspace_id", workspaceId)
      .eq("external_project_id", params.externalProjectId)
      .maybeSingle(),
    db.from("projects").select("code,name"),
  ]);

  if (extRes.error || projectsRes.error) throw new KlaarinFailure("task_storage");
  if (!extRes.data) throw new KlaarinFailure("task_mapping");

  const existingCodes = new Set(
    ((projectsRes.data ?? []) as { code: string }[]).map((p) => p.code.toLowerCase()),
  );
  const chosenName = (params.name?.trim() || extRes.data.name).slice(0, 250);
  const chosenCode = params.code?.trim()
    ? params.code.trim().toUpperCase().slice(0, 32)
    : buildSafeProjectCode(chosenName, existingCodes);
  const localId = `proj-klaarin-${extRes.data.external_project_id}-${randomUUID().slice(0, 8)}`;

  const { error } = await db.rpc("register_klaarin_project", {
    p_workspace: workspaceId,
    p_project_id: localId,
    p_code: chosenCode,
    p_name: chosenName,
    p_status: mapExternalStatusToLocalStatus(extRes.data.status),
    p_external_project_id: extRes.data.external_project_id,
    p_external_project_name: extRes.data.name,
    p_in_master_timeline: Boolean(params.inMasterTimeline),
    p_actor: params.userId,
  });

  if (error) {
    if (error.message?.includes("task_mapping_conflict") || error.message?.includes("project_name_conflict")) {
      throw new KlaarinFailure("task_mapping_conflict");
    }
    if (error.message?.includes("task_mapping")) throw new KlaarinFailure("task_mapping");
    throw new KlaarinFailure("task_storage");
  }

  return localId;
}

export async function setKlaarinProjectIgnored(params: {
  externalProjectId: number;
  ignored: boolean;
  userId: string;
}) {
  const { workspaceId } = getKlaarinConfiguration();
  const db = createSupabaseAdminClient();

  const [extRes, linkRes] = await Promise.all([
    db.from(directoryTable)
      .select("external_project_id")
      .eq("workspace_id", workspaceId)
      .eq("external_project_id", params.externalProjectId)
      .maybeSingle(),
    db.from(linksTable)
      .select("project_id")
      .eq("workspace_id", workspaceId)
      .eq("external_project_id", params.externalProjectId)
      .maybeSingle(),
  ]);

  if (extRes.error || linkRes.error) throw new KlaarinFailure("task_storage");
  if (!extRes.data) throw new KlaarinFailure("task_mapping");
  if (linkRes.data && params.ignored) throw new KlaarinFailure("task_mapping_conflict");

  const { error } = await db.from(directoryTable)
    .update({
      is_ignored: params.ignored,
      ignored_at: params.ignored ? new Date().toISOString() : null,
      ignored_by: params.ignored ? params.userId : null,
    })
    .eq("workspace_id", workspaceId)
    .eq("external_project_id", params.externalProjectId);

  if (error) throw new KlaarinFailure("task_storage");
}
