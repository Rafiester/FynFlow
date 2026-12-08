import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";

const legacyFiles = [
  "workspace/dataset.json",
  "mailjet",
  "mailjet-credentials/connection.json",
  "mailjet-keys/v1.key",
  "push-notifications/v1",
];

// Preserve the legacy installation until its operator explicitly relocates it.
export function dataDirectory() {
  const legacy = path.join(process.cwd(), ".local");
  const configured = process.env.WORKSPACE_DATA_DIR;
  if (configured) {
    if (
      !path.isAbsolute(configured) ||
      !existsSync(configured) ||
      !statSync(configured).isDirectory()
    )
      throw Error("WORKSPACE_DATA_DIR must be an existing absolute directory.");
    const root = realpathSync(configured);
    const excluded = [process.cwd(), tmpdir(), "/tmp"]
      .filter(existsSync)
      .map((p) => realpathSync(p));
    if (excluded.some((p) => root === p || root.startsWith(p + path.sep)))
      throw Error(
        "WORKSPACE_DATA_DIR must be outside the release and temporary directories."
      );
    if (
      process.env.NODE_ENV === "development" &&
      legacyFiles.some(
        (file) =>
          existsSync(path.join(legacy, file)) &&
          !existsSync(path.join(root, file))
      )
    )
      throw Error(
        "The configured directory is missing existing workspace data. Verify the private copy before switching."
      );
    return root;
  }
  if (process.env.NODE_ENV === "production")
    throw Error("Configure WORKSPACE_DATA_DIR on persistent storage.");
  if (
    [
      "workspace",
      "push-notifications",
      "mailjet",
      "mailjet-keys",
      "mailjet-credentials",
    ].some((p) => existsSync(path.join(legacy, p)))
  )
    return legacy;
  return path.join(homedir(), ".local", "share", "reporting-workspace", "v1");
}
