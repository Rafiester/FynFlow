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

const failureMessages = {
  bucket_missing: "The workspace-snapshots bucket is missing. Apply the workspace snapshot migration to the configured Supabase project.",
  bucket_invalid: "The workspace-snapshots bucket must be private and accept application/json uploads.",
  access_denied: "Supabase Storage denied access. Check the server-side Supabase key and its access to the private snapshot bucket.",
  upload_failed: "The pre-import snapshot upload failed. Check Supabase Storage availability and upload limits.",
  download_failed: "Could not download the saved snapshot for verification. Check Supabase Storage availability and try again.",
  verification_failed: "The saved snapshot failed its integrity or workspace validation check. Inspect the snapshot before retrying.",
  preparation_failed: "The workspace backup could not be prepared. Check the saved workspace data before retrying.",
  bucket_lookup_failed: "Could not check the workspace-snapshots bucket. Check Supabase Storage availability and the server configuration.",
};
type SnapshotStage = "bucket_lookup" | "prepare" | "upload" | "download" | "verify";
type StorageFailure = { status?: number; statusCode?: string; code?: unknown; message: string };

export class ExcelSnapshotError extends Error {
  constructor(
    readonly stage: SnapshotStage,
    readonly reason: keyof typeof failureMessages,
    readonly storageStatus?: number,
    readonly storageCode?: string,
  ) {
    super(failureMessages[reason]);
  }
}

function storageFailure(stage: "bucket_lookup" | "upload" | "download", error: StorageFailure) {
  const codes = [error.code, error.statusCode];
  // Only log recognized provider codes. Raw messages may include object paths.
  const code = [
    "NoSuchBucket", "BucketNotFound", "AccessDenied", "InvalidJWT",
    "InvalidMimeType", "MimeTypeNotSupported", "EntityTooLarge", "NoSuchKey",
    "InternalError", "DatabaseError", "DatabaseTimeout", "SlowDown",
  ].find((candidate) => codes.includes(candidate));
  const status = error.status;
  let reason: keyof typeof failureMessages = `${stage}_failed`;
  if (
    code === "AccessDenied" ||
    code === "InvalidJWT" ||
    [401, 403].some((value) => status === value || codes.includes(String(value))) ||
    /row-level security|permission denied/i.test(error.message)
  ) reason = "access_denied";
  else if (
    code === "NoSuchBucket" ||
    code === "BucketNotFound" ||
    (stage === "bucket_lookup" && (status === 404 || codes.includes("404"))) ||
    /^bucket not found\.?$/i.test(error.message)
  ) reason = "bucket_missing";
  else if (code === "InvalidMimeType" || code === "MimeTypeNotSupported")
    reason = "bucket_invalid";
  return new ExcelSnapshotError(stage, reason, status, code);
}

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
  if (error) throw storageFailure("bucket_lookup", error);
  if (data?.public !== false)
    throw new ExcelSnapshotError("bucket_lookup", "bucket_invalid");
  return admin.storage.from(bucket);
}

async function downloadVerified(
  storage: ReturnType<SupabaseClient["storage"]["from"]>,
  operationId: string,
) {
  const { data, error } = await storage.download(objectPath(operationId));
  if (error) throw storageFailure("download", error);
  if (!data) throw new ExcelSnapshotError("download", "download_failed");
  try {
    const text = await data.text();
    const raw = JSON.parse(text);
    const { checksum, ...contents } = raw;
    const document = snapshotDocument.parse(raw);
    assertWorkspace(document.dataset);
    if (
      document.snapshot.operationId === operationId &&
      document.schemaVersion === document.dataset.version &&
      sha256(JSON.stringify(contents)) === checksum &&
      equivalent(document.counts, workspaceBackup(document.dataset).counts)
    ) return { text, document };
  } catch {
    throw new ExcelSnapshotError("verify", "verification_failed");
  }
  throw new ExcelSnapshotError("verify", "verification_failed");
}

export async function saveExcelImportSnapshot(
  admin: SupabaseClient,
  dataset: ReportingDataset,
  metadata: Omit<SnapshotMetadata, "workspaceId">,
) {
  const snapshot = snapshotMetadata.safeParse({ ...metadata, workspaceId });
  if (!snapshot.success) throw new ExcelSnapshotError("prepare", "preparation_failed");
  let payload: string;
  let checksum: string;
  try {
    const contents = { ...workspaceBackup(dataset), snapshot: snapshot.data };
    checksum = sha256(JSON.stringify(contents));
    payload = JSON.stringify({ ...contents, checksum });
  } catch {
    throw new ExcelSnapshotError("prepare", "preparation_failed");
  }
  const storage = await privateBucket(admin);
  const { error } = await storage.upload(
    objectPath(snapshot.data.operationId),
    payload,
    { contentType: "application/json", cacheControl: "0", upsert: false },
  );
  if (error) {
    const codes = ["code" in error ? error.code : undefined, error.statusCode];
    if (
      error.status !== 409 &&
      !["409", "Duplicate", "ResourceAlreadyExists", "KeyAlreadyExists"].some((code) => codes.includes(code))
    ) throw storageFailure("upload", error);
  }
  // A retry can only reuse a verified snapshot of the same reviewed operation.
  const { document } = await downloadVerified(storage, snapshot.data.operationId);
  if (!equivalent(document.snapshot, snapshot.data) || (!error && document.checksum !== checksum))
    throw new ExcelSnapshotError("verify", "verification_failed");
}

export async function loadExcelImportSnapshot(admin: SupabaseClient, operationId: string) {
  const storage = await privateBucket(admin);
  return (await downloadVerified(storage, operationId)).text;
}
