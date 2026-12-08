import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { allowsLocalMailjet } from "./local-access";

const loopback = () =>
  new Headers({ host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" });

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "development");
  vi.stubEnv("__NEXT_PRIVATE_ORIGIN", "http://127.0.0.1:3000");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
});
afterEach(() => vi.unstubAllEnvs());

it("automatically allows loopback development without Supabase", () => {
  expect(allowsLocalMailjet(loopback())).toBe(true);
});

it("never infers a loopback bind from the request or the default Next display URL", () => {
  for (const listener of ["", "http://localhost:3000", "http://0.0.0.0:3000"]) {
    vi.stubEnv("__NEXT_PRIVATE_ORIGIN", listener);
    expect(allowsLocalMailjet(loopback())).toBe(false);
  }
});

it("keeps Supabase authentication when Supabase is configured or the app runs in production", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "synthetic-key");
  expect(allowsLocalMailjet(loopback())).toBe(false);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
  vi.stubEnv("NODE_ENV", "production");
  expect(allowsLocalMailjet(loopback())).toBe(false);
});

it("rejects remote hosts, cross-origin requests and remote forwarded clients", () => {
  for (const [name, value] of [
    ["host", "external.example"],
    ["origin", "https://external.example"],
    ["x-forwarded-for", "192.0.2.10"],
    ["x-forwarded-for", "127.0.0.1, 192.0.2.10"],
  ] as const) {
    const headers = loopback();
    headers.set(name, value);
    expect(allowsLocalMailjet(headers)).toBe(false);
  }
});
