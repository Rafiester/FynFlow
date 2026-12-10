import type { KlaarinErrorCode } from "@/features/klaarin/connection-model";

export type StorageFailureCategory = "migration_missing" | "permission_denied" | "storage_error";

export interface PostgrestErrorLike {
  code?: string | null;
  message?: string | null;
  details?: string | null;
  hint?: string | null;
}

export function classifyPostgrestStorageError(
  error: PostgrestErrorLike | null | undefined,
  domain: "projects" | "tasks" | "workload" | "schedule",
  table: string,
): {
  category: StorageFailureCategory;
  code: KlaarinErrorCode;
  pgCode: string | null;
} {
  const pgCode = error?.code ?? null;
  const msg = error?.message ?? "";

  let category: StorageFailureCategory = "storage_error";
  if (
    pgCode === "42P01" ||
    pgCode === "42703" ||
    pgCode === "PGRST205" ||
    pgCode === "PGRST204" ||
    /does not exist|schema cache|could not find the table/i.test(msg)
  ) {
    category = "migration_missing";
  } else if (
    pgCode === "42501" ||
    /permission denied|insufficient_privilege|row-level security/i.test(msg)
  ) {
    category = "permission_denied";
  }

  console.error("[fynflow-storage] query failed", {
    domain,
    table,
    category,
    pgCode: pgCode ?? "unknown",
  });

  if (category === "migration_missing") {
    return { category, code: "workload_migration_missing", pgCode };
  }
  if (category === "permission_denied") {
    return { category, code: "workload_permission_denied", pgCode };
  }
  return {
    category,
    code: domain === "tasks" ? "task_storage" : "workload_storage",
    pgCode,
  };
}
