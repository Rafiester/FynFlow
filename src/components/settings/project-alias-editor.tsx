"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  commitLocalImport,
  reviewLocalWorkspace,
  useReportingStore,
} from "@/hooks/use-reporting-store";
import { useAuthSession } from "@/hooks/use-auth-context";
import { validateAliases } from "@/features/excel/import-plan";
import type { Project } from "@/types/domain";

export function ProjectAliasesDialog({
  project,
  open,
  onOpenChange,
  onSaved,
}: {
  project: Project | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (message: string) => void;
}) {
  const { dataset, reloadWorkspace } = useReportingStore();
  const { supabaseConfigured } = useAuthSession();
  const initialDraft = (project?.aliases ?? []).join("\n");
  const [draft, setDraft] = useState(initialDraft);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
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
        ) {
          throw Error("Aliases changed. Reopen this dialog.");
        }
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
      onOpenChange(false);
      onSaved?.(`Updated aliases for ${project.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save aliases.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!busy) {
          if (!nextOpen) setError("");
          onOpenChange(nextOpen);
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Manage Project Aliases</DialogTitle>
          <DialogDescription>
            {project
              ? `Alternate names used when matching "${project.name}" during Excel imports (one per line).`
              : "Alternate names for Excel imports."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void save(e)} className="space-y-3">
          <div className="space-y-1.5">
            <label
              htmlFor="project-aliases-textarea"
              className="block text-xs font-medium text-foreground"
            >
              Aliases (one per line)
            </label>
            <Textarea
              id="project-aliases-textarea"
              rows={5}
              value={draft}
              disabled={busy}
              placeholder="e.g., Legacy Portal Name"
              onChange={(e) => {
                setDraft(e.target.value);
                setError("");
              }}
            />
          </div>
          {error ? (
            <p role="alert" className="text-xs text-error">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-[34px] rounded-[7px]"
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-[34px] rounded-[7px]"
              disabled={busy}
            >
              {busy ? "Saving…" : "Save Aliases"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ProjectAliasEditor({ project }: { project: Project }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="xs" variant="ghost" onClick={() => setOpen(true)}>
        Aliases ({project.aliases?.length ?? 0})
      </Button>
      {open ? (
        <ProjectAliasesDialog
          key={`${project.id}:${(project.aliases ?? []).join("|")}`}
          project={project}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}
