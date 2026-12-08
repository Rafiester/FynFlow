import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { migrateDatasetStatuses } from "@/services/mock/mock-reporting-repository";
import type { ReportingDataset } from "@/types/domain";

const LOOPBACK_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const LOOPBACK_IP = /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/;

export function allowsLocalWorkspace(
  headers: Pick<Headers, "get">,
): boolean {
  if (
    process.env.NODE_ENV !== "development" ||
    getSupabaseBoundaryStatus().configured
  ) {
    return false;
  }

  const host = (headers.get("host") ?? "").trim();
  if (!LOOPBACK_HOST.test(host)) return false;

  const origin = headers.get("origin");
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.host.toLowerCase() !== host.toLowerCase()) return false;
    } catch {
      return false;
    }
  }

  const forwardedFor = headers.get("x-forwarded-for");
  return !forwardedFor || LOOPBACK_IP.test(forwardedFor.trim());
}

export function getLocalWorkspaceDatasetPath(): string {
  return path.join(process.cwd(), ".local", "workspace", "dataset.json");
}

export async function loadLocalWorkspaceDataset(): Promise<ReportingDataset | null> {
  try {
    const raw = await readFile(getLocalWorkspaceDatasetPath(), "utf8");
    const parsed = JSON.parse(raw) as ReportingDataset;
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.projects)) {
      return null;
    }
    return migrateDatasetStatuses(parsed);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return null;
    }
    throw err;
  }
}

export async function saveLocalWorkspaceDataset(
  dataset: ReportingDataset,
): Promise<{ workspaceUpdatedAt: string }> {
  const workspaceUpdatedAt = new Date().toISOString();
  const next: ReportingDataset = {
    ...dataset,
    workspaceUpdatedAt,
  };
  const targetPath = getLocalWorkspaceDatasetPath();
  await mkdir(path.dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.${randomUUID()}.tmp`;
  await writeFile(tempPath, JSON.stringify(next, null, 2), "utf8");
  await rename(tempPath, targetPath);
  return { workspaceUpdatedAt };
}
