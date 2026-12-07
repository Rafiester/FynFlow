# PM Cortex — Supabase & Vercel Setup Guide

## 1. Environment Variables (Vercel & Local `.env.local`)

Configure the following environment variables in Vercel Project Settings (and `.env.local` for local development):

```env
NEXT_PUBLIC_APP_NAME="PM Cortex"
NEXT_PUBLIC_APP_TIMEZONE="Asia/Jakarta"
NEXT_PUBLIC_APP_URL="https://your-production-domain.vercel.app"

NEXT_PUBLIC_SUPABASE_URL="https://your-project-ref.supabase.co"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="sb_publishable_..."
SUPABASE_SECRET_KEY="sb_secret_..."
```

> **Security rule:** Never prefix `SUPABASE_SECRET_KEY` (or `KLAARIN_API_TOKEN`) with `NEXT_PUBLIC_`. Never commit `.env.local`.

---

## 2. Apply PostgreSQL Schema & RLS Migrations

Run the SQL migrations in `supabase/migrations/` in order using the Supabase CLI (`supabase db push`) or the Supabase Dashboard SQL Editor:

1. `supabase/migrations/202612070001_init_pm_cortex_schema.sql` — creates auth profile table, shared workspace tables, indexes, triggers, and default 5 reporting statuses.
2. `supabase/migrations/202612070002_rls_and_security_policies.sql` — creates the non-exposed `app_security` schema helpers and enables strict Row Level Security (`TO authenticated`) for `administrator`, `project_manager`, and `management_viewer` roles.

Verify after applying:
- Every table in `public` has RLS enabled.
- Deactivated users (`user_profiles.status = 'deactivated'`) immediately fail all protected database reads and writes.

---

## 3. Authentication Configuration (Supabase Dashboard)

1. **Disable Public Self-Registration:**
   - Go to **Authentication → Providers → Email** and disable **Allow new users to sign up** (`OFF`). Only Administrators invite users from **User Management** via the server-side Admin API.
2. **Site URL & Redirect URLs:**
   - Go to **Authentication → URL Configuration**:
     - **Site URL:** `https://your-production-domain.vercel.app` (or `http://localhost:3000` for local dev)
     - **Redirect URLs:**
       - `https://your-production-domain.vercel.app/auth/callback`
       - `https://your-production-domain.vercel.app/auth/confirm`
       - `https://your-production-domain.vercel.app/reset-password`
       - `http://localhost:3000/auth/callback`
       - `http://localhost:3000/auth/confirm`
       - `http://localhost:3000/reset-password`
3. **Email Templates (Invite & Recovery):**
   - Invite links redirect to `/auth/callback?next=/reset-password` (or `/auth/confirm?token_hash={{ .TokenHash }}&type=invite`) so invited users set their own password before entering `/overview`.
   - Password recovery links redirect to `/auth/callback?next=/reset-password`.

---

## 4. One-Time Initial Administrator Bootstrap

Do **not** create default passwords in source code. After applying the SQL migrations:

1. In the Supabase Dashboard, go to **Authentication → Users → Add user → Create new user** (or **Invite user**) and create your initial Administrator email.
2. Copy that user's UUID (`id`) and run this one-time SQL in the Supabase SQL Editor:

```sql
insert into public.user_profiles (id, email, full_name, role, status)
values (
  '<AUTH_USER_UUID>',
  'admin@your-company.com',
  'Initial Administrator',
  'administrator',
  'active'
)
on conflict (id) do update
set role = 'administrator',
    status = 'active';
```

3. Sign in at `/login` as that Administrator, then invite Project Managers and Viewers via **System → User Management**.

---

## 5. Controlled Local-to-Supabase Data Migration

If an Administrator previously maintained reporting records in browser local storage:

1. Sign in as an **Administrator** and open **Settings → Workspace Backup & Migration**.
2. Click **Export Local Backup (.json)** first to save an explicit offline backup of the local dataset.
3. Click **Migrate Local Data to Supabase** to run `POST /api/workspace/migrate`.
   - Preserves stable project, row, status, entry, comment, and manual override IDs.
   - Uses duplicate-safe insert (`ignoreDuplicates: true`) so existing Supabase records are never overwritten.
   - Never auto-uploads mock/demo seed data on startup.
