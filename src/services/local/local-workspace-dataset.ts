import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  assertWorkspace,
  emptyWorkspace,
  workspaceBackup,
} from "@/lib/persistence/workspace";
import { equivalent } from "@/features/excel/import-plan";
import { allowsLocalMailjet as allowsLocalWorkspace } from "@/services/mailjet/local-access";
import type { ReportingDataset, TimelineEntry } from "@/types/domain";
import { dataDirectory } from "./data-directory";
import {
  snapshotWorkspace,
  withFileLock,
  WorkspaceConflict,
  writePrivateJson,
} from "./private-file";

export { allowsLocalWorkspace };
export function getLocalWorkspaceDatasetPath() {
  return path.join(dataDirectory(), "workspace", "dataset.json");
}

export async function loadLocalWorkspaceDataset(): Promise<ReportingDataset | null> {
  try {
    const value: unknown = JSON.parse(
      await readFile(getLocalWorkspaceDatasetPath(), "utf8")
    );
    assertWorkspace(value);
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      try {
        await stat(path.dirname(getLocalWorkspaceDatasetPath()));
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw failure;
      }
      throw Error(
        "The saved workspace file is missing. Recover a verified copy before editing."
      );
    }
    throw error;
  }
}

function baseline(entry: TimelineEntry) {
  const { linkedKlaarinTaskId, updatedAt, ...source } = entry;
  void linkedKlaarinTaskId;
  void updatedAt;
  return source;
}

export function protectExcelEntries(
  current: ReportingDataset,
  next: ReportingDataset
) {
  // The ordinary editor adds entries or changes their links. Hierarchy deletion
  // and Excel replacement have separate reviewed endpoints.
  const incomingIds = new Set(next.timelineEntries.map((entry) => entry.id));
  if (current.timelineEntries.some((entry) => !incomingIds.has(entry.id)))
    throw new WorkspaceConflict(
      "Removing timeline entries requires a reviewed operation."
    );
  const rows = new Map(next.timelineRows.map((row) => [row.id, row]));
  for (const row of current.timelineRows.filter((row) => row.excelSource)) {
    const target = rows.get(row.id);
    if (
      !target ||
      target.projectId !== row.projectId ||
      !equivalent(target.excelSource, row.excelSource)
    )
      throw new WorkspaceConflict(
        "Changing imported activity ownership requires a reviewed operation."
      );
  }
  const saved = new Map(
    current.timelineEntries
      .filter((e) => e.source === "excel")
      .map((e) => [e.id, baseline(e)])
  );
  const incoming = next.timelineEntries.filter((e) => e.source === "excel");
  if (
    incoming.length !== saved.size ||
    incoming.some((e) => !equivalent(saved.get(e.id), baseline(e)))
  )
    throw new WorkspaceConflict(
      "Changing Excel source cells requires a reviewed import or deletion."
    );
}

export async function updateLocalWorkspace(
  expected: string | null,
  change: (base: ReportingDataset) => ReportingDataset,
  operation: "edit" | "import" | "delete" | "undo" = "edit"
) {
  const file = getLocalWorkspaceDatasetPath();
  return withFileLock(
    path.join(dataDirectory(), "workspace-write"),
    async () => {
      const existing = await loadLocalWorkspaceDataset();
      if ((existing?.workspaceUpdatedAt ?? null) !== expected)
        throw new WorkspaceConflict(
          "Workspace changed since review. Reload before saving."
        );
      if (!existing)
        throw Error("Initialize or recover the workspace before saving.");
      const base = existing;
      const next = change(base);
      assertWorkspace(next);
      if (operation === "edit") protectExcelEntries(base, next);
      const previousTime = expected ? Date.parse(expected) : 0;
      const workspaceUpdatedAt = new Date(
        Math.max(Date.now(), previousTime + 1)
      ).toISOString();
      if (operation === "import") {
        await writePrivateJson(
          path.join(
            dataDirectory(),
            "backups",
            "import-" + Date.parse(workspaceUpdatedAt) + ".json"
          ),
          workspaceBackup(base)
        );
      } else if (operation !== "edit") await snapshotWorkspace(base, operation);
      const dataset = { ...next, workspaceUpdatedAt };
      await writePrivateJson(file, dataset);
      return dataset;
    }
  );
}

export async function initializeLocalWorkspace() {
  const file = getLocalWorkspaceDatasetPath();
  // Separate lock outside the workspace directory so a missing data file in an
  // existing installation is distinguishable from a first-time installation.
  return withFileLock(
    path.join(dataDirectory(), "workspace-write"),
    async () => {
      if (await loadLocalWorkspaceDataset())
        throw new WorkspaceConflict("Workspace already exists.");
      await writePrivateJson(file, {
        ...emptyWorkspace(),
        workspaceUpdatedAt: new Date().toISOString(),
      });
    }
  );
}
