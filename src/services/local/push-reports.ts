import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  draftSchema,
  periodSchema,
  saveSchema,
} from "@/features/push-notifications/model";
import type { z } from "zod";
import { dataDirectory } from "./data-directory";
import {
  withFileLock,
  WorkspaceConflict,
  writePrivateJson,
} from "./private-file";

const directory = () => join(dataDirectory(), "push-notifications", "v1");
const location = (period: string) =>
  join(directory(), periodSchema.parse(period) + ".json");

export async function loadPushReport(period: string) {
  try {
    return draftSchema.parse(
      JSON.parse(await readFile(location(period), "utf8"))
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { rows: [], revision: null };
    throw error;
  }
}

export async function savePushReport(
  period: string,
  input: z.infer<typeof saveSchema>
) {
  const file = location(period);
  return withFileLock(file, async () => {
    const current = await loadPushReport(period);
    if (current.revision === input.nextRevision)
      return { revision: current.revision };
    if (current.revision !== input.revision)
      throw new WorkspaceConflict("The report changed. Reload before saving.");
    await writePrivateJson(file, {
      rows: input.rows,
      revision: input.nextRevision,
    });
    return { revision: input.nextRevision };
  });
}

export async function allPushReports() {
  let files: string[];
  try {
    files = await readdir(directory());
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return Promise.all(
    files
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map(async (file) => {
        const period = file.slice(0, -5);
        return { period, ...(await loadPushReport(period)) };
      })
  );
}
