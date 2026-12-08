"use client";

import { configuredAppOrigin } from "@/lib/auth/app-origin";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import { z } from "zod";
import { AuthShell } from "@/components/auth/auth-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const emailSchema = z.string().trim().email("Enter a valid email address.");

export default function ForgotPasswordPage() {
  const boundary = getSupabaseBoundaryStatus();
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setErrorMessage(parsed.error.issues[0]?.message ?? "Invalid email.");
      return;
    }

    if (!boundary.configured) {
      setErrorMessage(
        "Supabase authentication is not configured in this environment."
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const origin = process.env.NODE_ENV === "production" ? configuredAppOrigin() : window.location.origin;
      if (!origin) throw Error("Application URL is not configured.");
      const redirectTo = `${origin}/auth/callback?next=/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(
        parsed.data,
        { redirectTo }
      );
      if (error) {
        setErrorMessage(error.message || "Unable to send recovery email.");
        return;
      }
      setSent(true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to send recovery email."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div className="mb-4">
        <h1 className="text-base font-semibold tracking-tight text-foreground">
          Reset password
        </h1>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Enter your work email and we will send a password recovery link.
        </p>
      </div>

      {sent ? (
        <div className="space-y-4">
          <div className="rounded-[8px] border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
            If an account exists for <span className="font-medium">{email}</span>,
            a recovery link has been sent.
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
          <div className="space-y-1">
            <label
              htmlFor="forgot-email"
              className="block text-xs font-medium text-foreground"
            >
              Email address
            </label>
            <Input
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={isSubmitting}
            />
          </div>

          {errorMessage ? (
            <p
              role="alert"
              className="rounded-[8px] border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              {errorMessage}
            </p>
          ) : null}

          <Button
            type="submit"
            size="md"
            disabled={isSubmitting}
            className="w-full rounded-[8px]"
          >
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : null}
            <span>
              {isSubmitting ? "Sending link…" : "Send recovery link"}
            </span>
          </Button>

          <div className="pt-1 text-center">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Sign in
            </Link>
          </div>
        </form>
      )}
    </AuthShell>
  );
}
