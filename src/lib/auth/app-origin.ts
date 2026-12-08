export function configuredAppOrigin(): string | undefined {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) return undefined;
  try {
    const url = new URL(configured);
    if (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
    )
      return url.origin;
  } catch {
    return undefined;
  }
}

export function getAppOrigin(request: Pick<Request, "url">): string {
  if (process.env.NODE_ENV !== "production") return new URL(request.url).origin;
  const origin = configuredAppOrigin();
  if (!origin?.startsWith("https://"))
    throw Error("Configure NEXT_PUBLIC_APP_URL as the public HTTPS origin.");
  return origin;
}
