import { Resolver } from "node:dns/promises";
import { get } from "node:https";
import ipaddr from "ipaddr.js";

const MAX_IMAGE = 1_500_000;

export function staticMailjetImage(value: string) {
  try {
    const url = new URL(value);
    const path =
      /^\/img2\/[a-z0-9_-]{1,24}\/[0-9a-f-]{36}\/[a-z0-9_-]{1,24}$/i.test(
        url.pathname,
      ) ||
      /^\/tplimg\/[a-z0-9_-]{1,24}\/[a-z0-9_-]{1,24}\/[a-z0-9_-]{1,24}\/[a-z0-9_-]{1,64}\.(png|jpe?g|gif|webp)$/i.test(
        url.pathname,
      );
    return url.protocol === "https:" &&
      /^[a-z0-9-]+\.mjt\.lu$/.test(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      path
      ? url
      : null;
  } catch {
    return null;
  }
}

function mime(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")))
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")))
    return "image/jpeg";
  if (/^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))) return "image/gif";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export function creativeImageLoader() {
  const hosts = new Map<string, Promise<string | undefined>>();
  const resolver = new Resolver({ timeout: 2500, tries: 1 });

  return async (url: URL): Promise<string | null> => {
    let hostname = hosts.get(url.hostname);
    if (!hostname) {
      hostname = resolver.resolve4(url.hostname).then(
        (addresses) =>
          addresses.length &&
          addresses.every(
            (address) => ipaddr.parse(address).range() === "unicast",
          )
            ? addresses[0]
            : undefined,
        () => undefined,
      );
      hosts.set(url.hostname, hostname);
    }
    const publicIp = await hostname;
    if (!publicIp) return null;

    return new Promise((resolve) => {
      // Pin the public address while verifying TLS against the approved hostname.
      // No credentials, cookies, referrers, or redirects are used.
      const request = get(
        {
          hostname: publicIp,
          servername: url.hostname,
          path: url.pathname,
          headers: {
            Host: url.hostname,
            Accept: "image/png,image/jpeg,image/gif,image/webp",
          },
          agent: false,
          signal: AbortSignal.timeout(6000),
        },
        (response) => {
          if (
            response.statusCode !== 200 ||
            Number(response.headers["content-length"]) > MAX_IMAGE ||
            !/^image\/(png|jpeg|gif|webp)(;|$)/i.test(
              response.headers["content-type"] ?? "",
            )
          ) {
            response.destroy();
            resolve(null);
            return;
          }

          const chunks: Buffer[] = [];
          let length = 0;
          response.on("data", (chunk: Buffer) => {
            length += chunk.length;
            if (length > MAX_IMAGE) {
              response.destroy();
              resolve(null);
            } else {
              chunks.push(chunk);
            }
          });
          response.on("error", () => resolve(null));
          response.on("end", () => {
            const bytes = Buffer.concat(chunks);
            const type = mime(bytes);
            resolve(
              type ? `data:${type};base64,${bytes.toString("base64")}` : null,
            );
          });
        },
      );
      request.on("error", () => resolve(null));
    });
  };
}
