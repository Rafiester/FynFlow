"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, Search } from "lucide-react";
import { createProjectSchema, createTimelineRowSchema } from "@/lib/validation/schemas";
import type { Project, TimelineRow } from "@/types/domain";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";

interface AddProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (data: {
    code: string;
    name: string;
    department: string;
    status: Project["status"];
    klaarinProjectId: number | null;
    syncStartDate: string | null;
    defaultRows: string[];
  }) => void;
}

export function AddProjectDialog({
  open,
  onOpenChange,
  onCreate,
}: AddProjectDialogProps) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [department, setDepartment] = useState("Web Engineering");
  const [status, setStatus] = useState<Project["status"]>("active");
  const [klaarinId, setKlaarinId] = useState("");
  const [syncStartDate, setSyncStartDate] = useState("2026-12-01");
  const [rowsText, setRowsText] = useState(
    "Maintenance, Enhancement, Additional Request"
  );
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const parsedId = klaarinId.trim() === "" ? null : Number(klaarinId);
    if (parsedId !== null && (!Number.isInteger(parsedId) || parsedId <= 0)) {
      setError("Klaarin Project ID must be a positive whole number or blank.");
      return;
    }

    const defaultRows = rowsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const result = createProjectSchema.safeParse({
      code,
      name,
      department,
      status,
      klaarinProjectId: parsedId,
      syncStartDate: parsedId ? syncStartDate : null,
      defaultRows,
    });

    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Please review form fields.");
      return;
    }

    onCreate(result.data);
    setCode("");
    setName("");
    setKlaarinId("");
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Project to Master Timeline</DialogTitle>
          <DialogDescription>
            Create either a standalone reporting project or connect it to a
            Klaarin Project ID for future synchronization.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="proj-code" className="block text-[11px] font-medium">
                Short Code
              </label>
              <Input
                id="proj-code"
                name="code"
                spellCheck={false}
                placeholder="e.g., ERP…"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className="col-span-2 space-y-1">
              <label htmlFor="proj-name" className="block text-[11px] font-medium">
                Project Name
              </label>
              <Input
                id="proj-name"
                name="name"
                placeholder="e.g., Corporate ERP Modernization…"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="proj-dept" className="block text-[11px] font-medium">
                Department
              </label>
              <NativeSelect
                id="proj-dept"
                className="w-full"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              >
                <option value="Web Engineering">Web Engineering</option>
                <option value="Enterprise Platforms">Enterprise Platforms</option>
                <option value="Product Engineering">Product Engineering</option>
                <option value="Infrastructure & Ops">Infrastructure &amp; Ops</option>
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <label htmlFor="proj-status" className="block text-[11px] font-medium">
                Status
              </label>
              <NativeSelect
                id="proj-status"
                className="w-full"
                value={status}
                onChange={(e) => setStatus(e.target.value as Project["status"])}
              >
                <option value="active">Active</option>
                <option value="maintenance">Maintenance</option>
                <option value="planned">Planned</option>
                <option value="on_hold">On Hold</option>
                <option value="completed">Completed</option>
              </NativeSelect>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <label htmlFor="proj-klr-id" className="block text-[11px] font-medium">
                Klaarin Project ID (Optional)
              </label>
              <Input
                id="proj-klr-id"
                type="number"
                inputMode="numeric"
                placeholder="Leave blank for standalone…"
                value={klaarinId}
                onChange={(e) => setKlaarinId(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="proj-sync-start" className="block text-[11px] font-medium">
                Sync Start Date
              </label>
              <Input
                id="proj-sync-start"
                type="date"
                disabled={klaarinId.trim() === ""}
                value={syncStartDate}
                onChange={(e) => setSyncStartDate(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="proj-rows" className="block text-[11px] font-medium">
              Initial Activity Rows (comma-separated)
            </label>
            <Input
              id="proj-rows"
              placeholder="Maintenance, Enhancement, Additional Request…"
              value={rowsText}
              onChange={(e) => setRowsText(e.target.value)}
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-error">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Project</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface AddRowDialogProps {
  project: Project | null;
  onClose: () => void;
  onAdd: (input: {
    projectId: string;
    name: string;
    isAdditionalRequest: boolean;
  }) => void;
}

export function AddRowDialog({ project, onClose, onAdd }: AddRowDialogProps) {
  const [name, setName] = useState("");
  const [isAdditionalRequest, setIsAdditionalRequest] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setError(null);

    const result = createTimelineRowSchema.safeParse({
      projectId: project.id,
      name,
      isAdditionalRequest,
    });

    if (!result.success) {
      setError(result.error.issues[0]?.message ?? "Invalid activity row name.");
      return;
    }

    onAdd(result.data);
    setName("");
    setIsAdditionalRequest(false);
    onClose();
  };

  return (
    <Dialog open={project !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add Activity Row</DialogTitle>
          <DialogDescription>
            Define a new reporting activity row under {project?.name}.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="new-row-name" className="block text-[11px] font-medium">
              Activity Row Name
            </label>
            <Input
              id="new-row-name"
              placeholder="e.g., Performance Audit, Migration, Reporting…"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={isAdditionalRequest}
              onChange={(e) => setIsAdditionalRequest(e.target.checked)}
              className="rounded border-border"
            />
            <span>Flag activities in this row as Additional Requests</span>
          </label>
          {error ? (
            <p role="alert" className="text-xs text-error">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Add Activity Row</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface RenameRowDialogProps {
  row: TimelineRow | null;
  onClose: () => void;
  onRename: (rowId: string, newName: string) => void;
}

export function RenameRowDialog({
  row,
  onClose,
  onRename,
}: RenameRowDialogProps) {
  const [name, setName] = useState(row?.name ?? "");

  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent key={row?.id ?? "closed"}>
        <DialogHeader>
          <DialogTitle>Rename Activity Row</DialogTitle>
          <DialogDescription>
            Renaming preserves all linked Klaarin tasks, historical entries, and
            manual overrides.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (row && name.trim().length >= 2) {
              onRename(row.id, name.trim());
              onClose();
            }
          }}
          className="space-y-3"
        >
          <div className="space-y-1">
            <label htmlFor="rename-row-input" className="block text-[11px] font-medium">
              Activity Row Name
            </label>
            <Input
              id="rename-row-input"
              defaultValue={row?.name ?? ""}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Save Name</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface RemoveRowDialogProps {
  row: TimelineRow | null;
  onClose: () => void;
  onConfirm: (rowId: string) => void;
}

export function RemoveRowDialog({
  row,
  onClose,
  onConfirm,
}: RemoveRowDialogProps) {
  return (
    <Dialog open={row !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove Activity Row</DialogTitle>
          <DialogDescription>
            Remove “{row?.name}” from the Master Timeline? Any synchronized
            Klaarin tasks assigned to this row will be preserved and moved to
            Unmapped Tasks on the Integration page.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (row) onConfirm(row.id);
              onClose();
            }}
          >
            Remove Row
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface AddExistingProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  availableProjects: Project[];
  onAddProject: (projectId: string) => void;
}

export function AddExistingProjectDialog({
  open,
  onOpenChange,
  availableProjects,
  onAddProject,
}: AddExistingProjectDialogProps) {
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [query, setQuery] = useState("");

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return availableProjects;
    return availableProjects.filter((p) => p.name.toLowerCase().includes(q));
  }, [availableProjects, query]);

  const selectedProject = useMemo(
    () => availableProjects.find((p) => p.id === selectedProjectId) ?? null,
    [availableProjects, selectedProjectId]
  );

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setSelectedProjectId("");
      setQuery("");
      setDropdownOpen(false);
    }
    onOpenChange(nextOpen);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    onAddProject(selectedProject.id);
    handleClose(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-[420px] rounded-[10px]">
        <DialogHeader>
          <DialogTitle>Add Project</DialogTitle>
        </DialogHeader>

        {availableProjects.length === 0 ? (
          <div className="space-y-4">
            <p className="rounded-[10px] border border-border bg-muted/40 px-3 py-3 text-xs text-muted-foreground">
              All active projects are already on the Master Timeline. Manage
              projects in{" "}
              <Link
                href="/settings"
                onClick={() => handleClose(false)}
                className="font-medium text-foreground underline underline-offset-4 hover:text-foreground/80"
              >
                Settings → Projects
              </Link>
              .
            </p>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleClose(false)}
              >
                Cancel
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="relative space-y-1.5">
              <button
                type="button"
                aria-expanded={dropdownOpen}
                aria-haspopup="listbox"
                aria-label="Select project"
                onClick={() => setDropdownOpen((prev) => !prev)}
                className="flex h-9 w-full items-center justify-between rounded-[10px] border border-border bg-card px-3 text-left text-xs text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  className={
                    selectedProject
                      ? "truncate font-medium text-foreground"
                      : "truncate text-muted-foreground"
                  }
                >
                  {selectedProject ? selectedProject.name : "Select a project..."}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </button>

              {dropdownOpen ? (
                <div className="rounded-[10px] border border-border bg-card shadow-sm">
                  <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5">
                    <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <input
                      type="text"
                      autoFocus
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search projects..."
                      className="h-6 w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                    />
                  </div>
                  <div
                    role="listbox"
                    aria-label="Available projects"
                    data-lenis-prevent
                    className="max-h-48 overflow-y-auto p-1"
                  >
                    {filteredProjects.length === 0 ? (
                      <div className="px-2.5 py-2 text-center text-xs text-muted-foreground">
                        No matching projects.
                      </div>
                    ) : (
                      filteredProjects.map((project) => {
                        const isSelected = project.id === selectedProjectId;
                        return (
                          <button
                            key={project.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              setSelectedProjectId(project.id);
                              setDropdownOpen(false);
                              setQuery("");
                            }}
                            className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs text-foreground hover:bg-muted/60"
                          >
                            <span className="truncate">{project.name}</span>
                            {isSelected ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-foreground" />
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => handleClose(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!selectedProject}>
                Add Project
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
