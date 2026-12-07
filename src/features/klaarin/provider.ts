import type { KlaarinTask } from "@/types/domain";

/**
 * Future Klaarin read-only synchronization provider interface (Phase 02+).
 * PM Cortex never creates or modifies tasks in Klaarin; it only ingests
 * snapshots via server-side Supabase Edge Functions / Cron jobs.
 */
export interface KlaarinSyncBatchResult {
  klaarinProjectId: number;
  fetchedAt: string;
  tasks: KlaarinTask[];
  removedTaskIds: string[];
  isMock: boolean;
}

export interface IKlaarinProvider {
  readonly mode: "mock" | "live";
  fetchProjectTasks(
    klaarinProjectId: number,
    sinceIso: string | null
  ): Promise<KlaarinSyncBatchResult>;
}
