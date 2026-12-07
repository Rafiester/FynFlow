"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import {
  commitLocalImport,
  reviewLocalWorkspace,
  useReportingStore,
} from "@/hooks/use-reporting-store";
import { useAuthSession } from "@/hooks/use-auth-context";
import { validateAliases } from "@/features/excel/import-plan";
import type { Project } from "@/types/domain";

export function ProjectAliasEditor({ project }: { project: Project }) {
  const { dataset, reloadWorkspace } = useReportingStore();
  const { supabaseConfigured } = useAuthSession();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const aliases = validateAliases(
        dataset.projects,
        project.id,
        draft
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      if (supabaseConfigured) {
        const res = await fetch("/api/workspace/excel-import", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: project.id,
            aliases,
            previous: project.aliases ?? [],
          }),
        });
        if (!res.ok) throw Error((await res.json()).error);
        await reloadWorkspace(true);
      } else {
        const { base, revision } = reviewLocalWorkspace();
        const latest = base.projects.find((p) => p.id === project.id);
        if (
          !latest ||
          JSON.stringify(latest.aliases ?? []) !==
            JSON.stringify(project.aliases ?? [])
        )
          throw Error("Aliases changed. Reopen the editor.");
        validateAliases(base.projects, project.id, aliases);
        await commitLocalImport(
          base,
          {
            ...base,
            projects: base.projects.map((p) =>
              p.id === project.id ? { ...p, aliases } : p,
            ),
          },
          revision,
        );
      }
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save aliases.");
    } finally {
      setBusy(false);
    }
  }
  if (!editing)
    return (
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          setDraft((project.aliases ?? []).join("\n"));
          setEditing(true);
        }}
      >
        Aliases ({project.aliases?.length ?? 0})
      </Button>
    );
  return (
    <div className="my-1 space-y-1">
      <label>
        Project aliases, one per line
        <Textarea value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <Button size="xs" disabled={busy} onClick={() => void save()}>
        Save aliases
      </Button>{" "}
      <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </div>
  );
}
