"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";

export function createSupabaseBrowserClient() {
  const status = getSupabaseBoundaryStatus();
  if (!status.configured) {
    throw new Error(
      "Supabase public credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
    );
  }

  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    { cookieOptions: { secure: process.env.NODE_ENV === "production" } }
  );
}
