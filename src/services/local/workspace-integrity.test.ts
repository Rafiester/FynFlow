import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createInitialMockDataset } from "@/data/mock-dataset";
import {
  getLocalWorkspaceDatasetPath,
  initializeLocalWorkspace,
  loadLocalWorkspaceDataset,
  updateLocalWorkspace,
} from "./local-workspace-dataset";
import { loadPushReport, savePushReport } from "./push-reports";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "workspace-test-"));
  vi.spyOn(process, "cwd").mockReturnValue(root);
  vi.stubEnv("WORKSPACE_DATA_DIR", "");
  // A Mailjet-only legacy installation can create its first workspace explicitly.
  await mkdir(join(root, ".local", "mailjet"), { recursive: true });
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

it("distinguishes a new, empty, corrupt and missing workspace without writing on read", async () => {
  expect(await loadLocalWorkspaceDataset()).toBeNull();
  await initializeLocalWorkspace();
  const initial = await loadLocalWorkspaceDataset();
  expect(initial?.projects).toEqual([]);
  await expect(initializeLocalWorkspace()).rejects.toThrow();
  const file = getLocalWorkspaceDatasetPath();
  for (const bytes of ["{", JSON.stringify({ version: 2, projects: [] })]) {
    await writeFile(file, bytes);
    await expect(loadLocalWorkspaceDataset()).rejects.toThrow();
    await expect(
      updateLocalWorkspace(null, () => createInitialMockDataset()),
    ).rejects.toThrow();
    expect(await readFile(file, "utf8")).toBe(bytes);
  }
  await rm(file);
  await expect(loadLocalWorkspaceDataset()).rejects.toThrow(/missing/);
  await expect(initializeLocalWorkspace()).rejects.toThrow(/missing/);
});

it("protects the Excel baseline, checks revisions and snapshots before atomic replacement", async () => {
  await initializeLocalWorkspace();
  const empty = (await loadLocalWorkspaceDataset())!;
  const baseline = await updateLocalWorkspace(
    empty.workspaceUpdatedAt!,
    createInitialMockDataset,
    "import",
  );
  const file = getLocalWorkspaceDatasetPath();
  const before = await readFile(file, "utf8");
  await expect(
    updateLocalWorkspace(baseline.workspaceUpdatedAt, () => empty),
  ).rejects.toThrow(/reviewed/);
  await expect(
    updateLocalWorkspace(empty.workspaceUpdatedAt!, () => empty, "import"),
  ).rejects.toThrow(/changed/);
  await expect(
    updateLocalWorkspace(
      baseline.workspaceUpdatedAt,
      (base) => ({ ...base, projects: [] }),
      "import",
    ),
  ).rejects.toThrow(/relationship/);
  const backups = join(root, ".local", "backups");
  const [snapshot] = await readdir(backups);
  expect(
    JSON.parse(await readFile(join(backups, snapshot!), "utf8")).dataset,
  ).toEqual(empty);
  await rm(backups, { recursive: true });
  await writeFile(backups, "fixture simulates an unavailable backup directory");
  await expect(
    updateLocalWorkspace(baseline.workspaceUpdatedAt, () => empty, "import"),
  ).rejects.toThrow();
  expect(await readFile(file, "utf8")).toBe(before);
});

it("stores push drafts by period and rejects stale saves while supporting retries", async () => {
  const first = {
    rows: [{ id: crypto.randomUUID(), cells: { name: "Fixture" } }],
    revision: null,
    nextRevision: crypto.randomUUID(),
  };
  await savePushReport("2030-01", first);
  await savePushReport("2030-01", first);
  await expect(
    savePushReport("2030-01", { ...first, nextRevision: crypto.randomUUID() }),
  ).rejects.toThrow(/changed/);
  expect(await loadPushReport("2030-01")).toEqual({
    rows: first.rows,
    revision: first.nextRevision,
  });
  expect(await loadPushReport("2030-02")).toEqual({ rows: [], revision: null });
});

it("requires explicit replacement confirmation and preserves unrelated Excel projects", async () => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("__NEXT_PRIVATE_ORIGIN", "http://127.0.0.1:3000");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  const { POST } = await import("@/app/api/workspace/excel-import/route");
  const { default: ExcelJS } = await import("exceljs");
  await initializeLocalWorkspace();
  async function workbook(names: string[], value: number) {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Fixture");
    sheet.addRow([
      "Project",
      "Activity / Deliverables",
      "Status",
      "Notes",
      new Date(Date.UTC(2030, 0, 1)),
    ]);
    sheet.mergeCells("E1:H1");
    sheet.addRow(["", "", "", "", "W1", "W2", "W3", "W4"]);
    for (const name of names)
      sheet.addRow([name, "• Activity", "", "Fixture note", value]);
    return new File(
      [new Uint8Array(await book.xlsx.writeBuffer())],
      "fixture.xlsx",
    );
  }
  function submit(
    file: File,
    action: string,
    fields: Record<string, string> = {},
  ) {
    const form = new FormData();
    form.set("file", file);
    form.set("action", action);
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    return POST(
      new Request("http://127.0.0.1:3000/api/workspace/excel-import", {
        method: "POST",
        headers: { host: "127.0.0.1:3000" },
        body: form,
      }),
    );
  }
  async function review(file: File) {
    const response = await submit(file, "review");
    expect(response.status).toBe(200);
    const { book, revision } = await response.json();
    return {
      revision,
      fingerprint: book.fingerprint,
      options: JSON.stringify({}),
    };
  }
  const initial = await workbook(["Fixture A", "Fixture B"], 2);
  const first = await submit(initial, "confirm", await review(initial));
  expect(first.status).toBe(200);
  const file = getLocalWorkspaceDatasetPath();
  const before = await readFile(file, "utf8");
  const changed = await workbook(["Fixture A"], 9);
  const fields = await review(changed);
  expect((await submit(changed, "confirm", fields)).status).toBe(400);
  expect(
    (await submit(new File(["broken"], "bad.xlsx"), "confirm", fields)).ok,
  ).toBe(false);
  expect(await readFile(file, "utf8")).toBe(before);
  expect((await submit(changed, "snapshot", fields)).ok).toBe(true);
  expect(
    (await submit(changed, "confirm", { ...fields, replaceConfirmed: "yes" }))
      .ok,
  ).toBe(true);
  const after = (await loadLocalWorkspaceDataset())!;
  const untouched = after.projects.find((p) => p.name === "Fixture B")!.id;
  expect(
    after.timelineEntries.filter((e) => e.projectId === untouched),
  ).toEqual(
    JSON.parse(before).timelineEntries.filter(
      (e: { projectId: string }) => e.projectId === untouched,
    ),
  );
  expect(after.timelineEntries.some((e) => e.excel?.count === 9)).toBe(true);
});
