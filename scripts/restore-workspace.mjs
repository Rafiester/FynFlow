// Materialize a Settings backup (or pre-import snapshot) in a fresh, private directory.
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";

const [input, destination] = process.argv.slice(2);
if (!input || !destination || !path.isAbsolute(destination))
  throw Error(
    "Usage: node scripts/restore-workspace.mjs BACKUP.json /absolute/new-directory"
  );

const parent = await realpath(path.dirname(destination));
const root = path.join(parent, path.basename(destination));
for (const dir of [
  await realpath(process.cwd()),
  await realpath(tmpdir()),
  await realpath("/tmp"),
]) {
  if (root === dir || root.startsWith(dir + path.sep))
    throw Error(
      "Choose persistent storage outside the release and temporary directories."
    );
}
const backup = JSON.parse(await readFile(input, "utf8"));
if (backup.snapshot || backup.checksum) {
  const { checksum, ...contents } = backup;
  if (
    !backup.snapshot ||
    createHash("sha256").update(JSON.stringify(contents)).digest("hex") !== checksum
  )
    throw Error("Snapshot integrity verification failed.");
}
const dataset = backup.dataset;
if (
  backup.format !== "reporting-workspace/v1" ||
  backup.schemaVersion !== 2 ||
  dataset?.version !== 2
)
  throw Error("Unsupported backup format.");
const push = backup.pushReports ?? [];
const accounts = backup.mailjet ?? [];
const files = new Map([["workspace/dataset.json", dataset]]);
for (const [name, count] of Object.entries(backup.counts)) {
  const actual =
    name === "pushReports"
      ? push.length
      : name === "mailjetCampaigns"
        ? accounts.reduce((sum, account) => sum + account.campaigns.length, 0)
        : dataset[name]?.length;
  if (actual !== count) throw Error("Record count mismatch: " + name);
}
for (const report of push) {
  if (
    !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(report.period) ||
    !Array.isArray(report.rows)
  )
    throw Error("Invalid push report.");
  const name = "push-notifications/v1/" + report.period + ".json";
  if (files.has(name)) throw Error("Duplicate reporting period.");
  files.set(name, { rows: report.rows, revision: report.revision });
}
for (const { scope, lastSyncAt, campaigns } of accounts) {
  if (
    !/^[a-f0-9]{64}$/.test(scope) ||
    !Array.isArray(campaigns) ||
    typeof lastSyncAt !== "string"
  )
    throw Error("Invalid campaign snapshot.");
  const name = "mailjet/" + scope + ".json";
  if (files.has(name)) throw Error("Duplicate campaign scope.");
  files.set(name, { lastSyncAt, campaigns });
}
await mkdir(root, { mode: 0o700 }); // EEXIST also protects an intentionally empty live workspace.
for (const [name, value] of files) {
  const file = path.join(root, name);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const bytes = JSON.stringify(value);
  await writeFile(file, bytes, { mode: 0o600, flag: "wx" });
  if ((await readFile(file, "utf8")) !== bytes)
    throw Error("Recovery verification failed.");
}
console.log("Verified recovered files in " + root);
