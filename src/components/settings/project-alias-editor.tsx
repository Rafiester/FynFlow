"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  saveReviewedLocalEdit,
  reviewLocalWorkspace,
  useReportingStore,
} from "@/hooks/use-reporting-store";
import { useAuthSession } from "@/hooks/use-auth-context";
import { validateAliases } from "@/features/excel/import-plan";
import type { Project } from "@/types/domain";

export function EditProjectDialog({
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
  const { dataset, renameProject, reloadWorkspace } = useReportingStore();
  const { supabaseConfigured } = useAuthSession();
  const [nameDraft, setNameDraft] = useState(project?.name ?? "");
  const [aliasesDraft, setAliasesDraft] = useState(
    (project?.aliases ?? []).join("\n"),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!project) return;
    const trimmedName = nameDraft.trim();
    if (!trimmedName) {
      setError("Project name is required.");
      return;
    }
    const duplicateName = dataset.projects.some(
      (p) =>
        p.id !== project.id &&
        p.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (duplicateName) {
      setError("A project with this name already exists.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const nextAliases = validateAliases(
        dataset.projects,
        project.id,
        aliasesDraft
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      const nameChanged = trimmedName !== project.name;
      const aliasesChanged =
        JSON.stringify(nextAliases) !== JSON.stringify(project.aliases ?? []);

      if (nameChanged) {
        renameProject(project.id, trimmedName);
      }

      if (aliasesChanged) {
        if (supabaseConfigured) {
          const res = await fetch("/api/workspace/excel-import", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              projectId: project.id,
              aliases: nextAliases,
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
          validateAliases(base.projects, project.id, nextAliases);
          await saveReviewedLocalEdit(
            base,
            {
              ...base,
              projects: base.projects.map((p) =>
                p.id === project.id
                  ? { ...p, name: trimmedName, aliases: nextAliases }
                  : p
              ),
            },
            revision
          );
        }
      }

      onOpenChange(false);
      onSaved?.(
        nameChanged && !aliasesChanged
          ? `Renamed project to "${trimmedName}".`
          : `Updated project "${trimmedName}".`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update project.");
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
          <DialogTitle>Edit Project</DialogTitle>
          <DialogDescription>
            Update the project name and Excel import aliases while keeping its
            workspace ID and history intact.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void save(e)} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="edit-project-name"
              className="block text-[13px] font-medium text-foreground"
            >
              Project Name
            </label>
            <Input
              id="edit-project-name"
              value={nameDraft}
              disabled={busy}
              placeholder="Enter project name…"
              onChange={(e) => {
                setNameDraft(e.target.value);
                setError("");
              }}
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="edit-project-aliases"
              className="block text-[13px] font-medium text-foreground"
            >
              Import Aliases{" "}
              <span className="font-normal text-muted-foreground">
                (optional, one per line)
              </span>
            </label>
            <Textarea
              id="edit-project-aliases"
              rows={4}
              value={aliasesDraft}
              disabled={busy}
              placeholder="e.g., Legacy Portal Name"
              onChange={(e) => {
                setAliasesDraft(e.target.value);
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
              disabled={busy}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? "Saving…" : "Save Changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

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
        await saveReviewedLocalEdit(
          base,
          {
            ...base,
            projects: base.projects.map((p) =>
              p.id === project.id ? { ...p, aliases } : p
            ),
          },
          revision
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
