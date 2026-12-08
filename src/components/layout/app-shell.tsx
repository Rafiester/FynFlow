"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Database,
  Info,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  PanelLeft,
  Plug,
  RefreshCw,
  Settings,
  Users,
  UsersRound,
  X,
} from "lucide-react";
import { z } from "zod";
import { useAuthSession } from "@/hooks/use-auth-context";
import { useReportingStore } from "@/hooks/use-reporting-store";
import { SmoothScrollProvider } from "@/components/layout/smooth-scroll-provider";
import {
  canManageUsers,
  canTriggerSync,
} from "@/lib/auth/permissions";
import { resolveSidebarAccountSummary } from "@/lib/auth/user-profile";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils/cn";
import {
  formatTimestampJakarta,
  getNextDailySyncJakarta,
} from "@/lib/utils/date";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/controls";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  section: "REPORTING" | "TOOLS" | "SYSTEM";
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/overview", label: "Dashboard", icon: LayoutDashboard, section: "REPORTING" },
  { href: "/timeline", label: "Master Timeline", icon: CalendarRange, section: "REPORTING" },
  { href: "/workload", label: "Team Workload", icon: Users, section: "REPORTING" },
  { href: "/tools/push-notification-report", label: "Push Notification Report", icon: Bell, section: "TOOLS" },
  { href: "/tools/email-marketing-report", label: "Email Marketing Report", icon: Mail, section: "TOOLS" },
  { href: "/integration", label: "Integration", icon: Plug, section: "SYSTEM" },
  {
    href: "/users",
    label: "User Management",
    icon: UsersRound,
    section: "SYSTEM",
    adminOnly: true,
  },
  { href: "/settings", label: "Settings", icon: Settings, section: "SYSTEM" },
];

const ROUTE_META: Record<string, { title: string; description: string }> = {
  "/overview": {
    title: "Dashboard",
    description: "Track project activity, workload, and reporting at a glance.",
  },
  "/timeline": {
    title: "Master Timeline",
    description: "Project activities and weekly reporting.",
  },
  "/workload": {
    title: "Team Workload",
    description: "Resource allocation and individual workload.",
  },
  "/tools/push-notification-report": {
    title: "Push Notification Report",
    description: "Track notification performance and identify your best and lowest-performing campaigns.",
  },
  "/tools/email-marketing-report": {
    title: "Email Marketing Report",
    description: "Browse synchronized Mailjet campaigns and their statistics.",
  },
  "/integration": {
    title: "Integration",
    description: "Manage connected projects and synchronization.",
  },
  "/users": {
    title: "User Management",
    description: "Manage application users, roles, and access.",
  },
  "/settings": {
    title: "Settings",
    description: "Manage preferences and master data.",
  },
};

function CortexLogomark({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center bg-primary text-primary-foreground",
        compact ? "h-8 w-8 rounded-[8px]" : "h-9 w-9 rounded-[9px]"
      )}
      aria-hidden="true"
    >
      <svg
        width={compact ? 17 : 20}
        height={compact ? 17 : 20}
        viewBox="0 0 16 16"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <rect x="2" y="2" width="5" height="5" rx="1" fill="currentColor" />
        <rect
          x="9"
          y="2"
          width="5"
          height="5"
          rx="1"
          fill="currentColor"
          fillOpacity="0.45"
        />
        <rect
          x="2"
          y="9"
          width="5"
          height="5"
          rx="1"
          fill="currentColor"
          fillOpacity="0.45"
        />
        <rect x="9" y="9" width="5" height="5" rx="1" fill="currentColor" />
      </svg>
    </span>
  );
}

const changePasswordSchema = z
  .object({
    password: z.string().min(8, "Password must be at least 8 characters."),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, effectiveRole, supabaseConfigured } = useAuthSession();
  const {
    dataset,
    isHydrated,
    isSyncing,
    lastSyncBanner,
    dismissSyncBanner,
    simulateSync,
  } = useReportingStore();

  const [collapsed, setCollapsed] = useState(false);
  const [changePwOpen, setChangePwOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  const handleSignOut = async () => {
    if (supabaseConfigured) {
      try {
        const supabase = createSupabaseBrowserClient();
        await supabase.auth.signOut();
      } catch {
        // Fallback to redirecting to login
      }
    }
    router.replace("/login");
    router.refresh();
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    const parsed = changePasswordSchema.safeParse({
      password: newPassword,
      confirmPassword,
    });
    if (!parsed.success) {
      setPwError(parsed.error.issues[0]?.message ?? "Invalid password.");
      return;
    }
    if (!supabaseConfigured) {
      setPwError(
        "Password updates require Supabase authentication to be configured."
      );
      return;
    }
    setSavingPw(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.updateUser({
        password: parsed.data.password,
      });
      if (error) {
        setPwError(error.message || "Unable to update password.");
        return;
      }
      setPwSuccess(true);
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      setPwError("Unable to update password.");
    } finally {
      setSavingPw(false);
    }
  };

  const currentRouteMeta = useMemo(() => {
    const match = Object.entries(ROUTE_META).find(([route]) =>
      pathname.startsWith(route)
    );
    return (
      match?.[1] ?? {
        title: "Dashboard",
        description: "Track project activity, workload, and reporting at a glance.",
      }
    );
  }, [pathname]);

  const formattedLastSync = useMemo(
    () => formatTimestampJakarta(dataset.lastSyncedAt),
    [dataset.lastSyncedAt]
  );
  const formattedNextSync = useMemo(
    () => formatTimestampJakarta(getNextDailySyncJakarta()),
    // Re-evaluate only after hydration or sync completion
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isHydrated, dataset.lastSyncedAt]
  );

  const isToolsRoute = pathname.startsWith("/tools");
  const isIntegrationRoute = pathname.startsWith("/integration");
  const hideGlobalSync = isToolsRoute || isIntegrationRoute;
  const usesRefinedPadding =
    pathname.startsWith("/tools/email-marketing-report") || isIntegrationRoute;
  const isAdmin = canManageUsers(effectiveRole);
  const canSync = canTriggerSync(effectiveRole);
  const reportingNav = NAV_ITEMS.filter(
    (item) => item.section === "REPORTING" && (!item.adminOnly || isAdmin)
  );
  const toolsNav = NAV_ITEMS.filter((item) => item.section === "TOOLS");
  const systemNav = NAV_ITEMS.filter(
    (item) => item.section === "SYSTEM" && (!item.adminOnly || isAdmin)
  );
  const compactSidebar = dataset.settings.appearance.sidebarDensity === "compact";

  const {
    displayName,
    roleLabel: displayRole,
    initials: displayInitials,
  } = resolveSidebarAccountSummary(user);

  return (
    <TooltipProvider delayDuration={180}>
      <div className="flex h-screen w-full overflow-hidden bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-1.5 focus:text-xs focus:font-medium focus:text-primary-foreground"
        >
          Skip to main content
        </a>

        {/* Collapsible Sidebar */}
        <aside
          aria-label="Primary navigation"
          className={cn(
            "sticky top-0 flex h-screen shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-150",
            collapsed ? "w-14" : "w-[280px]"
          )}
        >
          <div
            className={cn(
              "flex min-h-[60px] items-center border-b border-border py-2.5",
              collapsed ? "justify-center px-2" : "justify-between px-4"
            )}
          >
            <Link
              href="/overview"
              className="flex min-w-0 items-center gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md"
              translate="no"
            >
              <CortexLogomark compact={collapsed} />
              {!collapsed ? (
                <div className="min-w-0 space-y-0.5 leading-tight">
                  <div className="truncate text-[17px] font-semibold tracking-tight text-foreground">
                    PM Cortex
                  </div>
                  <div className="truncate text-[12px] font-light text-muted-foreground">
                    Portfolio Reporting
                  </div>
                </div>
              ) : null}
            </Link>
            {!collapsed ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Collapse sidebar"
                onClick={() => setCollapsed(true)}
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
            ) : null}
          </div>

          <nav
            data-lenis-prevent
            className={cn(
              "flex-1 overflow-y-auto py-4 space-y-6",
              collapsed ? "px-2" : "px-4"
            )}
          >
            {[
              { title: "REPORTING", items: reportingNav },
              { title: "TOOLS", items: toolsNav },
              { title: "SYSTEM", items: systemNav },
            ].map((group) => (
              <div key={group.title} className="space-y-1.5">
                {!collapsed ? (
                  <div className="px-3 pb-1 text-[11px] font-medium tracking-wider text-muted-foreground">
                    {group.title}
                  </div>
                ) : (
                  <div className="mx-auto my-1 h-px w-6 bg-border" />
                )}

                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = pathname.startsWith(item.href);

                  const linkEl = (
                    <Link
                      key={item.href}
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex items-center rounded-[8px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        collapsed
                          ? "h-8 w-8 justify-center mx-auto text-xs"
                          : compactSidebar
                          ? "h-10 gap-3 px-3 text-[13.5px]"
                          : "h-[44px] gap-3 px-3 text-[13.5px]",
                        active
                          ? "bg-accent text-accent-foreground font-medium"
                          : "font-normal text-muted-foreground hover:bg-muted hover:text-foreground"
                      )}
                    >
                      <Icon
                        className={cn(
                          "shrink-0",
                          collapsed ? "h-4 w-4" : "h-5 w-5"
                        )}
                        aria-hidden="true"
                      />
                      {!collapsed ? (
                        <span className="truncate">{item.label}</span>
                      ) : null}
                    </Link>
                  );

                  if (collapsed) {
                    return (
                      <Tooltip key={item.href}>
                        <TooltipTrigger asChild>{linkEl}</TooltipTrigger>
                        <TooltipContent side="right">{item.label}</TooltipContent>
                      </Tooltip>
                    );
                  }

                  return linkEl;
                })}
              </div>
            ))}
          </nav>

          <div className={cn("border-t border-border", collapsed ? "p-2 space-y-1.5" : "p-3")}>
            {collapsed ? (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={`Account menu for ${displayName}`}
                      className="mx-auto flex h-8 w-8 items-center justify-center rounded-full bg-accent text-[11px] font-semibold text-accent-foreground transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                    >
                      {displayInitials}
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="right" align="end">
                    <DropdownMenuItem onSelect={() => router.push("/settings")}>
                      <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                      Account Settings
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() => {
                        setPwError(null);
                        setPwSuccess(false);
                        setChangePwOpen(true);
                      }}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      Change Password
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() => void handleSignOut()}
                      className="text-error focus:text-error"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      Sign Out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>

                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="mx-auto flex"
                      aria-label="Expand sidebar"
                      onClick={() => setCollapsed(false)}
                    >
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">Expand Sidebar</TooltipContent>
                </Tooltip>
              </>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2.5 rounded-[8px] px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-semibold text-accent-foreground">
                        {displayInitials}
                      </span>
                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-xs font-semibold text-foreground">
                          {displayName}
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {displayRole}
                        </div>
                      </div>
                    </div>
                    <ChevronsUpDown
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="start" className="w-56">
                  <DropdownMenuItem onSelect={() => router.push("/settings")}>
                    <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                    Account Settings
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setPwError(null);
                      setPwSuccess(false);
                      setChangePwOpen(true);
                    }}
                  >
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Change Password
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => void handleSignOut()}
                    className="text-error focus:text-error"
                  >
                    <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                    Sign Out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </aside>

        {/* Main workspace column */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {/* Compact Top Navigation Bar */}
          <header className="sticky top-0 z-30 flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border bg-surface/95 px-4 py-1.5 backdrop-blur-xs">
            <div className="flex min-w-0 items-center gap-2.5">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
                onClick={() => setCollapsed((prev) => !prev)}
              >
                <PanelLeft className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              </Button>
              <nav aria-label="Breadcrumb" className="min-w-0">
                <div className="truncate text-[14.5px] font-semibold leading-tight text-foreground">
                  {currentRouteMeta.title}
                </div>
                <p className="truncate text-[12px] leading-tight text-muted-foreground">
                  {currentRouteMeta.description}
                </p>
              </nav>
            </div>

            {!hideGlobalSync ? (
              <div className="flex shrink-0 items-center gap-2.5">
                <div className="hidden sm:flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Database className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  <span>Last Sync:</span>
                  <span
                    className="tabular-nums-mono text-foreground"
                    suppressHydrationWarning
                  >
                    {isHydrated ? formattedLastSync : "07 Dec 2026, 09:00"}
                  </span>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label="Synchronization schedule details"
                        className="inline-flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                      >
                        <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent
                      side="bottom"
                      align="end"
                      className="space-y-1 text-left"
                    >
                      {dataset.settings.sync.dailyAutoSyncEnabled ? (
                        <>
                          <div className="font-medium">
                            Automatic synchronization runs daily at 09:00 WIB
                          </div>
                          <div
                            className="text-[11px] opacity-85 tabular-nums-mono"
                            suppressHydrationWarning
                          >
                            Next scheduled:{" "}
                            {isHydrated
                              ? `${formattedNextSync} WIB`
                              : "08 Dec 2026, 09:00 WIB"}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="font-medium">
                            Automatic daily synchronization is disabled
                          </div>
                          <div className="text-[11px] opacity-85">
                            Daily 09:00 WIB schedule is paused in Settings. Use
                            Sync Now to trigger manually.
                          </div>
                        </>
                      )}
                    </TooltipContent>
                  </Tooltip>
                </div>

                {canSync ? (
                  <Button
                    variant="default"
                    size="xs"
                    className="rounded-md"
                    disabled={isSyncing}
                    onClick={() => {
                      void simulateSync();
                    }}
                  >
                    <RefreshCw
                      className={cn(
                        "h-3.5 w-3.5",
                        isSyncing && "animate-spin"
                      )}
                      aria-hidden="true"
                    />
                    <span>{isSyncing ? "Syncing…" : "Sync Now"}</span>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </header>

          {/* Polite Live Sync / Action Feedback Banner */}
          {!hideGlobalSync && lastSyncBanner ? (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 border-b border-border bg-muted/70 px-4 py-1.5 text-xs text-foreground"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Badge variant="info">Mock Mode</Badge>
                <span className="truncate">{lastSyncBanner}</span>
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Dismiss status notice"
                onClick={dismissSyncBanner}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </div>
          ) : null}

          <main
            id="main-content"
            className="flex flex-1 min-h-0 min-w-0 flex-col overflow-hidden"
          >
            <SmoothScrollProvider
              className={cn(
                "flex-1 min-h-0 min-w-0 overflow-y-auto overflow-x-hidden [&>*]:min-w-0",
                usesRefinedPadding ? "px-4 py-4 md:px-7 md:py-5" : "p-4 md:p-6",
              )}
            >
              {children}
            </SmoothScrollProvider>
          </main>
        </div>
      </div>

      {/* Change Password Dialog */}
      <Dialog open={changePwOpen} onOpenChange={setChangePwOpen}>
        <DialogContent className="max-w-sm rounded-[10px]">
          <DialogHeader>
            <DialogTitle>Change Password</DialogTitle>
          </DialogHeader>
          {pwSuccess ? (
            <div className="space-y-3">
              <p className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                Your password has been updated.
              </p>
              <DialogFooter>
                <Button onClick={() => setChangePwOpen(false)}>Close</Button>
              </DialogFooter>
            </div>
          ) : (
            <form onSubmit={handleChangePassword} className="space-y-3">
              <div className="space-y-1">
                <label
                  htmlFor="shell-new-pw"
                  className="block text-[11px] font-medium"
                >
                  New Password
                </label>
                <Input
                  id="shell-new-pw"
                  type="password"
                  placeholder="Minimum 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  disabled={savingPw}
                />
              </div>
              <div className="space-y-1">
                <label
                  htmlFor="shell-confirm-pw"
                  className="block text-[11px] font-medium"
                >
                  Confirm Password
                </label>
                <Input
                  id="shell-confirm-pw"
                  type="password"
                  placeholder="Re-enter password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  disabled={savingPw}
                />
              </div>
              {pwError ? (
                <p role="alert" className="text-xs text-error">
                  {pwError}
                </p>
              ) : null}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setChangePwOpen(false)}
                  disabled={savingPw}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={savingPw}>
                  {savingPw ? "Saving…" : "Update Password"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}
