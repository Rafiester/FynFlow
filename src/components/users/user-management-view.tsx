"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  KeyRound,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Search,
  UserCheck,
  UserX,
} from "lucide-react";
import { useAuthSession } from "@/hooks/use-auth-context";
import { getRoleDisplayLabel } from "@/lib/auth/permissions";
import { cn } from "@/lib/utils/cn";
import type { UserProfile, UserRole } from "@/types/domain";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, NativeSelect } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function getStatusBadgeVariant(
  status: UserProfile["status"]
): "success" | "warning" | "neutral" {
  switch (status) {
    case "active":
      return "success";
    case "invited":
      return "warning";
    default:
      return "neutral";
  }
}

export function UserManagementView() {
  const { supabaseConfigured, user: currentUser } = useAuthSession();

  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(supabaseConfigured);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  // Add User Dialog
  const [addOpen, setAddOpen] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<UserRole>("project_manager");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);

  // Edit User Dialog
  const [editTarget, setEditTarget] = useState<UserProfile | null>(null);
  const [editName, setEditName] = useState("");
  const [editRole, setEditRole] = useState<UserRole>("project_manager");
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Action busy tracker
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!supabaseConfigured) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/admin/users", { cache: "no-store" });
        const data = (await res.json()) as {
          users?: UserProfile[];
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setNotice({
            type: "error",
            message: data.error ?? "Unable to load users.",
          });
          return;
        }
        setUsers(data.users ?? []);
      } catch {
        if (!cancelled) {
          setNotice({ type: "error", message: "Unable to load users." });
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabaseConfigured]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        getRoleDisplayLabel(u.role).toLowerCase().includes(q)
    );
  }, [users, search]);

  const handleInviteUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviteError(null);
    if (!inviteName.trim() || !inviteEmail.trim()) {
      setInviteError("Full name and email address are required.");
      return;
    }

    setInviting(true);
    try {
      const res = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: inviteName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
        }),
      });
      const data = (await res.json()) as {
        user?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setInviteError(data.error ?? "Failed to invite user.");
        return;
      }

      setUsers((prev) => [...prev, data.user!]);
      setNotice({
        type: "success",
        message: `Invitation sent to ${data.user.email}.`,
      });
      setInviteName("");
      setInviteEmail("");
      setInviteRole("project_manager");
      setAddOpen(false);
    } catch {
      setInviteError("Failed to invite user.");
    } finally {
      setInviting(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    if (!editName.trim()) {
      setEditError("Full name is required.");
      return;
    }

    setSavingEdit(true);
    try {
      const res = await fetch(`/api/admin/users/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_profile",
          fullName: editName.trim(),
          role: editRole,
        }),
      });
      const data = (await res.json()) as {
        user?: UserProfile;
        error?: string;
      };
      if (!res.ok || !data.user) {
        setEditError(data.error ?? "Failed to update user.");
        return;
      }

      setUsers((prev) =>
        prev.map((u) => (u.id === data.user!.id ? data.user! : u))
      );
      setNotice({
        type: "success",
        message: `Updated ${data.user.fullName}.`,
      });
      setEditTarget(null);
    } catch {
      setEditError("Failed to update user.");
    } finally {
      setSavingEdit(false);
    }
  };

  const runUserAction = async (
    target: UserProfile,
    action:
      | "deactivate"
      | "reactivate"
      | "resend_invite"
      | "send_password_reset"
  ) => {
    setBusyUserId(target.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/users/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = (await res.json()) as {
        user?: UserProfile;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setNotice({
          type: "error",
          message: data.error ?? "Action failed.",
        });
        return;
      }

      if (data.user) {
        setUsers((prev) =>
          prev.map((u) => (u.id === data.user!.id ? data.user! : u))
        );
      }

      setNotice({
        type: "success",
        message:
          data.message ??
          (action === "deactivate"
            ? `Deactivated ${target.fullName}.`
            : `Reactivated ${target.fullName}.`),
      });
    } catch {
      setNotice({ type: "error", message: "Request failed." });
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-4">
      {!supabaseConfigured ? (
        <div className="rounded-[10px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          Supabase credentials are not configured in this environment. User
          invitations, role assignments, and password resets require{" "}
          <span className="font-medium">NEXT_PUBLIC_SUPABASE_URL</span>,{" "}
          <span className="font-medium">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</span>
          , and <span className="font-medium">SUPABASE_SECRET_KEY</span>.
        </div>
      ) : null}

      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-border bg-surface p-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            aria-label="Search users"
            placeholder="Search users…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-60 pl-8"
          />
        </div>

        <Button
          size="sm"
          disabled={!supabaseConfigured}
          onClick={() => {
            setInviteName("");
            setInviteEmail("");
            setInviteRole("project_manager");
            setInviteError(null);
            setAddOpen(true);
          }}
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add User
        </Button>
      </div>

      {notice ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "rounded-[10px] border px-3 py-2 text-xs",
            notice.type === "error"
              ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
              : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
          )}
        >
          {notice.message}
        </div>
      ) : null}

      {/* Compact Users Table */}
      <Card>
        <CardContent className="p-0">
          <div data-lenis-prevent-horizontal className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[11px] font-semibold text-muted-foreground">
                  <th className="w-[26%] px-4 py-2.5 text-left">User</th>
                  <th className="w-[28%] px-4 py-2.5 text-left">Email</th>
                  <th className="w-[15%] px-4 py-2.5 text-left">Role</th>
                  <th className="w-[13%] px-4 py-2.5 text-left">Status</th>
                  <th className="w-[18%] px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Loading users…
                      </span>
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      {supabaseConfigured
                        ? "No matching users found."
                        : "Connect Supabase to view and manage workspace users."}
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((profile) => {
                    const isSelf = currentUser?.id === profile.id;
                    const busy = busyUserId === profile.id;
                    return (
                      <tr
                        key={profile.id}
                        className={cn(
                          "hover:bg-muted/30",
                          profile.status === "deactivated" && "opacity-65"
                        )}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground">
                              {getInitials(profile.fullName)}
                            </span>
                            <span className="font-medium text-foreground">
                              {profile.fullName}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground">
                          {profile.email}
                        </td>
                        <td className="px-4 py-2.5 text-foreground">
                          {getRoleDisplayLabel(profile.role)}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge
                            variant={getStatusBadgeVariant(profile.status)}
                            className="capitalize"
                          >
                            {profile.status}
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={busy}
                              onClick={() => {
                                setEditTarget(profile);
                                setEditName(profile.fullName);
                                setEditRole(profile.role);
                                setEditError(null);
                              }}
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                              Edit
                            </Button>

                            {profile.status === "invited" ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={busy}
                                onClick={() =>
                                  void runUserAction(profile, "resend_invite")
                                }
                              >
                                <Mail className="h-3 w-3" aria-hidden="true" />
                                Resend
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={
                                  busy || profile.status === "deactivated"
                                }
                                onClick={() =>
                                  void runUserAction(
                                    profile,
                                    "send_password_reset"
                                  )
                                }
                              >
                                <KeyRound
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                Reset Password
                              </Button>
                            )}

                            {profile.status === "deactivated" ? (
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={busy}
                                onClick={() =>
                                  void runUserAction(profile, "reactivate")
                                }
                              >
                                <UserCheck
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                Reactivate
                              </Button>
                            ) : (
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={busy || isSelf}
                                className="text-muted-foreground hover:text-error"
                                title={
                                  isSelf
                                    ? "You cannot deactivate your own account"
                                    : "Deactivate user"
                                }
                                onClick={() =>
                                  void runUserAction(profile, "deactivate")
                                }
                              >
                                <UserX
                                  className="h-3 w-3"
                                  aria-hidden="true"
                                />
                                Deactivate
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Add User Dialog */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Add User</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleInviteUser} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="invite-full-name"
                className="block text-[11px] font-medium"
              >
                Full Name
              </label>
              <Input
                id="invite-full-name"
                placeholder="Jane Doe"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                disabled={inviting}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite-email"
                className="block text-[11px] font-medium"
              >
                Email Address
              </label>
              <Input
                id="invite-email"
                type="email"
                placeholder="jane@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                disabled={inviting}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="invite-role"
                className="block text-[11px] font-medium"
              >
                Role
              </label>
              <NativeSelect
                id="invite-role"
                className="w-full"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as UserRole)}
                disabled={inviting}
              >
                <option value="administrator">Administrator</option>
                <option value="project_manager">Project Manager</option>
                <option value="management_viewer">Viewer</option>
              </NativeSelect>
            </div>

            {inviteError ? (
              <p role="alert" className="text-xs text-error">
                {inviteError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddOpen(false)}
                disabled={inviting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={inviting}>
                {inviting ? "Inviting…" : "Invite User"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog
        open={editTarget !== null}
        onOpenChange={(open) => !open && setEditTarget(null)}
      >
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Edit User</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <div className="space-y-1">
              <label
                htmlFor="edit-user-name"
                className="block text-[11px] font-medium"
              >
                Full Name
              </label>
              <Input
                id="edit-user-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                disabled={savingEdit}
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="edit-user-role"
                className="block text-[11px] font-medium"
              >
                Role
              </label>
              <NativeSelect
                id="edit-user-role"
                className="w-full"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value as UserRole)}
                disabled={savingEdit || currentUser?.id === editTarget?.id}
              >
                <option value="administrator">Administrator</option>
                <option value="project_manager">Project Manager</option>
                <option value="management_viewer">Viewer</option>
              </NativeSelect>
            </div>

            {editError ? (
              <p role="alert" className="text-xs text-error">
                {editError}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setEditTarget(null)}
                disabled={savingEdit}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? "Saving…" : "Save Changes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
