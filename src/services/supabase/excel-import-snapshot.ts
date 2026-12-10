import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { equivalent, type ImportOptions } from "@/features/excel/import-plan";
import { assertWorkspace, workspaceBackup } from "@/lib/persistence/workspace";
import type { ReportingDataset } from "@/types/domain";

const bucket = "workspace-snapshots";
// Each Supabase project hosts one reporting workspace.
const workspaceId = "default";
export const snapshotOperationId = z.string().regex(/^[a-f0-9]{64}$/);

const snapshotMetadata = z.object({
  workspaceId: z.literal(workspaceId),
  operationId: snapshotOperationId,
  workspaceRevision: z.string().min(1),
  importRevision: z.string().min(1),
  mode: z.enum(["merge", "replace"]),
  scope: z.object({
    projects: z.array(z.object({ id: z.string().nullable(), name: z.string() })),
    periods: z.array(z.object({
      year: z.number().int(),
      month: z.number().int().min(1).max(12),
      week: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
    })),
  }),
});
type SnapshotMetadata = z.infer<typeof snapshotMetadata>;
const snapshotDocument = z.object({
  format: z.literal("reporting-workspace/v1"),
  schemaVersion: z.number(),
  createdAt: z.string().datetime(),
  counts: z.record(z.number().int().nonnegative()),
  dataset: z.unknown(),
  snapshot: snapshotMetadata,
  checksum: snapshotOperationId,
});

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const objectPath = (operationId: string) =>
  `v1/${workspaceId}/excel-import/${snapshotOperationId.parse(operationId)}.json`;

export function excelImportOperationId(
  actor: string,
  workspaceRevision: string,
  importRevision: string,
  fingerprint: string,
  options: ImportOptions,
) {
  // Field order and order of checkbox selections don't change an import.
  return sha256(JSON.stringify([
    workspaceId, actor, workspaceRevision, importRevision, fingerprint,
    {
      ...options,
      useImported: [...new Set(options.useImported)].sort(),
      saveAliases: [...new Set(options.saveAliases)].sort(),
    },
  ], (_key, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map((key) => [key, record[key]]));
  }));
}

async function privateBucket(admin: SupabaseClient) {
  const { data, error } = await admin.storage.getBucket(bucket);
  if (error || data?.public !== false)
    throw Error("The private workspace snapshot bucket is unavailable.");
  return admin.storage.from(bucket);
}

async function downloadVerified(
  storage: ReturnType<SupabaseClient["storage"]["from"]>,
  operationId: string,
) {
  const { data, error } = await storage.download(objectPath(operationId));
  if (error || !data) throw Error("Could not read the workspace snapshot.");
  const text = await data.text();
  const raw = JSON.parse(text);
  const { checksum, ...contents } = raw;
  const document = snapshotDocument.parse(raw);
  assertWorkspace(document.dataset);
  if (
    document.snapshot.operationId !== operationId ||
    document.schemaVersion !== document.dataset.version ||
    sha256(JSON.stringify(contents)) !== checksum ||
    !equivalent(document.counts, workspaceBackup(document.dataset).counts)
  ) throw Error("Workspace snapshot integrity verification failed.");
  return { text, document };
}

export async function saveExcelImportSnapshot(
  admin: SupabaseClient,
  dataset: ReportingDataset,
  metadata: Omit<SnapshotMetadata, "workspaceId">,
) {
  const snapshot = snapshotMetadata.parse({ ...metadata, workspaceId });
  const contents = { ...workspaceBackup(dataset), snapshot };
  const checksum = sha256(JSON.stringify(contents));
  const storage = await privateBucket(admin);
  const { error } = await storage.upload(
    objectPath(snapshot.operationId),
    JSON.stringify({ ...contents, checksum }),
    { contentType: "application/json", cacheControl: "0", upsert: false },
  );
  const code = error && "code" in error ? error.code : error?.statusCode;
  if (error && error.status !== 409 && code !== "Duplicate" && code !== "ResourceAlreadyExists") {
    throw Error("Could not save the workspace snapshot.");
  }
  // A retry can only reuse a verified snapshot of the same reviewed operation.
  const { document } = await downloadVerified(storage, snapshot.operationId);
  if (!equivalent(document.snapshot, snapshot) || (!error && document.checksum !== checksum))
    throw Error("The stored workspace snapshot does not match this import.");
}

export async function loadExcelImportSnapshot(admin: SupabaseClient, operationId: string) {
  const storage = await privateBucket(admin);
  return (await downloadVerified(storage, operationId)).text;
}
