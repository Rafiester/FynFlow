import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";

const loopbackHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

export function allowsLocalMailjet(headers: Pick<Headers, "get">): boolean {
  if (
    process.env.NODE_ENV !== "development" ||
    getSupabaseBoundaryStatus().configured
  )
    return false;

  // Next sets this after its listener starts. The wildcard dev listener uses
  // a localhost display URL, so require the explicit loopback-IP bind.
  const listener = process.env.__NEXT_PRIVATE_ORIGIN ?? "";
  const protocol = /^(https?):\/\/(?:127\.0\.0\.1|\[::1\]):\d+$/.exec(
    listener,
  )?.[1];
  const host = headers.get("host") ?? "";
  if (!protocol || !loopbackHost.test(host)) return false;
  const origin = headers.get("origin");
  if (origin && origin !== `${protocol}://${host}`) return false;
  const forwardedFor = headers.get("x-forwarded-for");
  return (
    !forwardedFor ||
    /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(forwardedFor)
  );
}
