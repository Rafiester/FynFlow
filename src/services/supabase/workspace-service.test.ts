import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { readAll } from "./workspace-service";

function postgrest(total: number, cap: number, missingPage = false) {
  const rows = Array.from({ length: total }, (_, id) => ({ id }));
  const select = vi.fn((_columns: string, options?: { count: "exact" }) => ({
    order: () => ({
      range: (start: number, end: number) => ({
        overrideTypes: () => Promise.resolve({
          data: missingPage && start ? [] : rows.slice(start, Math.min(end + 1, start + cap)),
          error: null,
          count: options?.count ? total : null,
        }),
      }),
    }),
  }));
  return { select, client: { from: () => ({ select }) } as unknown as SupabaseClient };
}

describe("workspace pagination", () => {
  it("loads the current 589 timeline records in one request", async () => {
    const { select, client } = postgrest(589, 1_000);
    const result = await readAll(client, "timeline_entries", "id", undefined, "id");
    expect(result.data).toHaveLength(589);
    expect(select).toHaveBeenCalledExactlyOnceWith("id", { count: "exact" });
  });

  it("paginates under a lower server cap and rejects an incomplete snapshot", async () => {
    const { select, client } = postgrest(589, 500);
    const result = await readAll(client, "timeline_entries");
    expect(result.data?.at(-1)).toEqual({ id: 588 });
    expect(select).toHaveBeenCalledTimes(2);
    await expect(readAll(postgrest(589, 500, true).client, "timeline_entries"))
      .rejects.toThrow("Workspace changed during loading");
  });
});
