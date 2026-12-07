# AGENTS.md — PM Cortex Development Guide

## 1. Project Purpose

**PM Cortex** (*Project Portfolio & Resource Reporting*) is an internal IT project portfolio reporting and resource workload dashboard for Project Managers, Heads of Department, and executive management.

PM Cortex is **not** a project management or task management tool. An existing platform (**Klaarin**) handles operational tasks, assignments, and time tracking. PM Cortex consolidates multiple project timelines, preserves historical Excel baselines, provides editable weekly reporting cells and manual overrides, and visualizes cross-project developer workload.

**Zero-AI Mandate:** PM Cortex operates strictly without AI, LLMs, AI API keys, or AI-generated content. Timeline comments must always display verbatim original source titles.

---

## 2. Technology Stack

- **Framework:** Next.js 16 (App Router) + React 19
- **Language:** TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)
- **Styling:** Tailwind CSS v4 + shadcn/ui conventions (Radix UI primitives)
- **Icons:** Lucide React
- **Typography:** Geist Sans (UI) & Geist Mono (`tabular-nums` for numerical/tabular data)
- **Data Tables & Queries:** TanStack Table (`@tanstack/react-table`), TanStack Query (`@tanstack/react-query`)
- **Charts:** Recharts
- **Validation:** Zod
- **Testing:** Vitest
- **Future Persistence & Sync (Phase 02+):** Supabase PostgreSQL + Auth + RLS + Edge Functions + Cron, ExcelJS (+ OOXML comment fallback)
- **Package Manager:** `npm`

---

## 3. Design System

- **Theme:** Light mode by default (with Light / Dark / System switch).
- **Palette:**
  - Primary: `#18181B`
  - Background: `#FAFAFA`
  - Surface: `#FFFFFF`
  - Muted background: `#F4F4F5`
  - Border: `#E4E4E7`
  - Secondary text: `#71717A`
  - Semantic tokens: Success `#16A34A`, Warning `#D97706`, Error `#DC2626`, Info `#2563EB`
- **Visual Style:** Compact, dense, crisp 1px borders, minimal shadows, zero gradients, zero glassmorphism, zero decorative illustrations.
- **Accessibility:** Never rely on color alone (pair cell tints with `M`, `+`, `P`, `H`, and lock icons); include `aria-label` on icon buttons, `focus-visible` rings, keyboard shortcuts, and confirmation modals for destructive actions.

---

## 4. Folder Conventions

```text
src/
├── app/
│   ├── (dashboard)/       # Persistent AppShell routes (overview, timeline, workload, reports, integration, settings)
│   ├── layout.tsx         # Root layout, Geist fonts, ReportingStoreProvider
│   └── page.tsx           # Redirects to /overview
├── components/
│   ├── ui/                # Reusable shadcn-style primitives
│   ├── layout/            # Persistent collapsible sidebar & compact top bar
│   ├── dashboard/         # Overview page widgets
│   ├── timeline/          # Master Timeline grid, dialogs, Activity Details Drawer
│   ├── workload/          # Team Workload heatmap, chart, resource drawer
│   ├── settings/          # Settings configuration sections
│   └── shared/            # Semantic status and data-source badges
├── features/
│   ├── klaarin/           # Klaarin integration UI & provider interface
│   ├── excel/             # Excel historical baseline parser boundary
│   └── reporting/         # Reports configuration and live preview engine
├── services/
│   ├── repositories/      # IReportingRepository persistence contract
│   └── mock/              # LocalStorageMockReportingRepository (Phase 01)
├── lib/
│   ├── calculations/      # Pure domain logic (timeline, workload, metrics)
│   ├── supabase/          # Future Supabase client boundary
│   ├── utils/             # Timezone, weekly bucket, and className utilities
│   └── validation/        # Zod schemas
├── hooks/                 # Shared hydration-safe React context store
├── types/                 # Strongly typed domain models
└── data/                  # Reusable demonstration datasets
```

---

## 5. Development Rules

1. Keep domain calculation logic pure and isolated inside `src/lib/calculations/` — never scatter calculations inside UI components.
2. Derive every KPI, table subtotal, chart series, and report preview from the single shared reporting dataset.
3. Keep Client Components strictly scoped to interactive views; keep Server Components for route entry points and metadata.
4. Ensure hydration safety when reading `localStorage` or formatting timestamps (`Asia/Jakarta`).
5. Validate all interactive form inputs with Zod schemas.
6. Never hardcode supported Klaarin project IDs into application logic; projects must remain dynamically configurable or standalone.
7. Never fabricate completion metrics for historical Excel records lacking task status data, and never treat missing time logs as employee idleness.

---

## 6. Hybrid Data Source Architecture

PM Cortex supports three independent, coexisting sources (`type DataSource = "excel" | "klaarin" | "manual"`):

- **Source A — Excel Historical Baseline:** Preserves historical weekly activity blocks, numerical values, notes/threaded comments, and standalone rows without Klaarin ticket IDs.
- **Source B — Klaarin Synchronization:** Read-only ingestion keyed by unique `klaarinTaskId`, configurable per-project sync start date, deterministic mapping rules (tag, category, timeline ID, manual), and an Unmapped Tasks queue (never auto-classified as Additional Requests). Scheduled once daily at **09:00 AM WIB** (`Asia/Jakarta`, UTC cron `0 2 * * *`, job `klaarin-daily-sync`, including weekends) via Supabase Cron + Edge Functions, plus authorized manual **Sync Now** triggers (no periodic polling or refresh-triggered auto-sync).
- **Source C — Manual Input:** Standalone projects, manual rows, ad-hoc activities with optional PIC and effort, manual reporting notes, and planned future blocks.
- **Duplicate Prevention:** Historical or manual records can be explicitly linked to a `klaarinTaskId` via the UI (`linkedKlaarinTaskId`), deduplicating them from counts without AI or fuzzy matching.

---

## 7. Timeline & Workload Calculation Rules

- **Timezone:** `Asia/Jakarta` (WIB).
- **Centralized Weekly Buckets:**
  - `W1`: days 1–7
  - `W2`: days 8–14
  - `W3`: days 15–21
  - `W4`: day 22 through end of month
- **Unique Tasks vs Weekly Occurrences:** A multi-week task appears in every overlapped weekly bucket for Master Timeline reporting, but counts once in unique Klaarin ticket totals.
- **Working Capacity:** Calculated from actual working days minus configured holidays × daily hours (default 7h/day) — never assuming every W1–W4 bucket equals 5 days.
- **Estimated vs Actual Hours:** Kept strictly separate; never summed for the same task. Estimated effort for multi-week tasks distributes across actual working days; actual tracked hours attribute strictly to their logged date. Missing estimates render as `Unestimated`, never `0h`.

---

## 8. Manual Override Behavior

- Manual overrides live in a separate `ManualOverride` collection keyed by `cellKey`.
- Overriding a reported count preserves underlying synced, historical, and manual records untouched.
- Overriding a count **never** creates fake Klaarin tasks and **never** alters developer workload calculations.
- Sync runs (simulated now, live in Phase 02) protect active manual overrides and offer a one-click `Reset to Source Data` action.

---

## 9. Performance Requirements

- Memoize individual spreadsheet cells (`React.memo`) and apply `content-visibility: auto` on project groups for smooth multi-year timelines.
- Contain horizontal scrolling strictly inside the Master Timeline scroll container.
- Use `Map` and `Set` lookups inside timeline and workload aggregators.
- Avoid `transition: all`, layout reads during render, and unnecessary re-renders.

---

## 10. Explicitly Prohibited Features

Do **not** implement any of the following in PM Cortex:

- AI assistants, LLM APIs, AI-generated timeline comments, AI reports, or AI task classification.
- Task creation or assignment in Klaarin, Kanban boards, sprint management, chat systems.
- Employee surveillance or judgmental labels (e.g., idle/unproductive).
- GitHub or CI/CD monitoring.
- Client-side role switches for production authorization.
- Fake file download buttons claiming to generate XLSX/PDF before real export exists.

---

## 11. Future Integration Boundaries (Phase 02+)

- **Persistence (`src/services/repositories/reporting-repository.ts`):** Implement `SupabaseReportingRepository` behind `IReportingRepository`.
- **Auth & RLS (`supabase/migrations/README.md`):** Enable RLS on all exposed tables; enforce roles (`administrator`, `project_manager`, `management_viewer`) using server-controlled `app_metadata` or role tables (never `user_metadata`), with `TO authenticated`, `USING`, and `WITH CHECK` policies.
- **Secrets:** Never prefix `SUPABASE_SERVICE_ROLE_KEY`, `KLAARIN_API_TOKEN`, or webhook secrets with `NEXT_PUBLIC_`.
- **Excel (`src/features/excel/parser-boundary.ts`):** Support both classic VML notes and threaded comments when implementing ExcelJS import/export.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
