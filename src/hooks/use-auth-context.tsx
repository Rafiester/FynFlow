"use client";

import React, { createContext, useContext } from "react";
import type { AuthSessionContext, UserProfile, UserRole } from "@/types/domain";

interface AuthContextValue {
  authenticated: boolean;
  supabaseConfigured: boolean;
  user: UserProfile | null;
  effectiveRole: UserRole;
}

const AuthContext = createContext<AuthContextValue>({
  authenticated: false,
  supabaseConfigured: false,
  user: null,
  effectiveRole: "administrator",
});

export function AuthProvider({
  session,
  children,
}: {
  session: AuthSessionContext;
  children: React.ReactNode;
}) {
  // When Supabase is configured, use the authoritative server-verified role.
  // In unconfigured local dev mode, allow exploring full local features without faking production auth.
  const effectiveRole: UserRole = session.supabaseConfigured
    ? session.user?.role ?? "management_viewer"
    : "administrator";

  return (
    <AuthContext.Provider
      value={{
        authenticated: session.authenticated,
        supabaseConfigured: session.supabaseConfigured,
        user: session.user,
        effectiveRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuthSession(): AuthContextValue {
  return useContext(AuthContext);
}
