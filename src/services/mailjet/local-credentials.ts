import { dataDirectory } from "@/services/local/data-directory";
import { randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { MailjetCredentials } from "@/features/mailjet/model";
import {
  decryptMailjetCredentials,
  encryptMailjetCredentials,
  mailjetAccountScope,
} from "./credentials";
import { MailjetError } from "./errors";

const recordSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("disconnected") }),
  z.object({
    state: z.literal("connected"),
    scope: z.string().regex(/^[a-f0-9]{64}$/),
    verifiedAt: z.string().datetime(),
    ciphertext: z.string().max(4096),
  }),
]);

function securePermissions(stat: { mode: number; uid: number }) {
  return (
    (stat.mode & 0o077) === 0 &&
    (process.getuid === undefined || stat.uid === process.getuid())
  );
}

async function checkDirectory(path: string, create = false) {
  if (create) await mkdir(path, { recursive: true, mode: 0o700 });
  const info = await lstat(path);
  if (!info.isDirectory() || !securePermissions(info)) throw new Error();
}

async function privateRead(path: string) {
  const handle = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile() || !securePermissions(info) || info.size > 8192)
      throw new Error();
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT";
const unavailable = () =>
  new MailjetError(
    "The local Mailjet credential store could not be opened securely. Check its permissions or restore the encryption key.",
    503,
  );

export function createLocalCredentialStore(root = dataDirectory()) {
  const privateDirectory = join(root, "mailjet-credentials");
  const keyDirectory = join(root, "mailjet-keys");
  const file = join(privateDirectory, "connection.json");
  const keyFile = join(keyDirectory, "v1.key");

  async function record() {
    try {
      await checkDirectory(privateDirectory);
      return recordSchema.parse(
        JSON.parse((await privateRead(file)).toString("utf8"))
      );
    } catch (error) {
      if (missing(error)) return null;
      throw unavailable();
    }
  }

  async function key(create = false) {
    try {
      await checkDirectory(keyDirectory);
      const bytes = await privateRead(keyFile);
      if (bytes.length !== 32) throw new Error();
      return bytes;
    } catch (error) {
      if (!create || !missing(error)) throw unavailable();
      await checkDirectory(keyDirectory, true);
      try {
        const bytes = randomBytes(32);
        await writeFile(keyFile, bytes, { flag: "wx", mode: 0o600 });
        return bytes;
      } catch (failure) {
        if ((failure as NodeJS.ErrnoException).code === "EEXIST") return key();
        throw unavailable();
      }
    }
  }

  async function write(value: z.infer<typeof recordSchema>) {
    const temporary = join(privateDirectory, `${randomUUID()}.tmp`);
    try {
      await checkDirectory(privateDirectory, true);
      await writeFile(temporary, JSON.stringify(value), {
        mode: 0o600,
        flag: "wx",
      });
      await rename(temporary, file);
    } catch {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw unavailable();
    }
  }

  return {
    async load() {
      const saved = await record();
      if (!saved) return undefined;
      if (saved.state === "disconnected") return null;
      try {
        const credentials = decryptMailjetCredentials(
          saved.ciphertext,
          await key(),
          saved.scope
        );
        if (mailjetAccountScope(credentials.apiKey) !== saved.scope)
          throw new Error();
        return { credentials, verifiedAt: saved.verifiedAt };
      } catch {
        throw unavailable();
      }
    },
    async save(credentials: MailjetCredentials, verifiedAt: string) {
      const previous = await record();
      const encryptionKey = await key(previous?.state !== "connected");
      const scope = mailjetAccountScope(credentials.apiKey);
      await write({
        state: "connected",
        scope,
        verifiedAt,
        ciphertext: encryptMailjetCredentials(
          credentials,
          encryptionKey,
          scope
        ),
      });
    },
    disconnect: () => write({ state: "disconnected" }),
  };
}
