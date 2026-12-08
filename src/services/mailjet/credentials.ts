import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import {
  credentialsSchema,
  type MailjetCredentials,
} from "@/features/mailjet/model";

export function mailjetKeyVersion() {
  return process.env.MAILJET_CREDENTIAL_ENCRYPTION_KEY_VERSION?.trim() || "1";
}

export function mailjetEncryptionKey(version = mailjetKeyVersion()) {
  if (!/^[1-9]\d{0,2}$/.test(version)) return null;
  const name =
    version === "1"
      ? "MAILJET_CREDENTIAL_ENCRYPTION_KEY"
      : `MAILJET_CREDENTIAL_ENCRYPTION_KEY_V${version}`;
  const value = process.env[name]?.trim() ?? "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const key = Buffer.from(value, "base64");
  return key.length === 32 ? key : null;
}

export function mailjetAccountScope(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

export function encryptMailjetCredentials(
  credentials: MailjetCredentials,
  key: Buffer,
  scope: string,
  version = "1",
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`pm-cortex:mailjet:v${version}:default:${scope}`));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(credentials), "utf8"),
    cipher.final(),
  ]);
  return [
    `v${version}`,
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(".");
}

export function decryptMailjetCredentials(
  envelope: string,
  key: Buffer,
  scope: string,
  keyVersion = "1",
): MailjetCredentials {
  try {
    const [version, iv, tag, data] = envelope.split(".");
    if (
      version !== `v${keyVersion}` ||
      !iv ||
      !tag ||
      !data ||
      envelope.split(".").length !== 4
    )
      throw new Error();
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(iv, "base64url"),
      { authTagLength: 16 },
    );
    decipher.setAAD(
      Buffer.from(`pm-cortex:mailjet:${version}:default:${scope}`),
    );
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(data, "base64url")),
      decipher.final(),
    ]);
    return credentialsSchema.parse(JSON.parse(plaintext.toString("utf8")));
  } catch {
    throw new Error("Could not decrypt the saved Mailjet credentials.");
  }
}
