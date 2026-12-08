import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getSupabaseBoundaryStatus } from "@/lib/supabase/client";

const PUBLIC_AUTH_PATHS = new Set([
  "/login",
  "/forgot-password",
  "/reset-password",
  "/auth/callback",
  "/auth/confirm",
]);

function isPublicAuthPath(pathname: string): boolean {
  return PUBLIC_AUTH_PATHS.has(pathname);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Preserve local development mode when Supabase credentials are not configured
  const boundary = getSupabaseBoundaryStatus();
  if (!boundary.configured) {
    if (process.env.NODE_ENV === "production")
      return new NextResponse(
        "Production workspace storage is not configured.",
        { status: 503 }
      );
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  // Refresh session and validate user with Supabase Auth server
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (pathname.startsWith("/api/")) {
    return response;
  }

  if (!user) {
    if (isPublicAuthPath(pathname)) {
      return response;
    }
    const loginUrl = new URL("/login", request.url);
    if (pathname !== "/") {
      loginUrl.searchParams.set("next", pathname);
    }
    return NextResponse.redirect(loginUrl);
  }

  // Validate active account status & role from authoritative user_profiles table
  const { data: profile } = await supabase
    .from("user_profiles")
    .select("role, status")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || profile.status === "deactivated") {
    await supabase.auth.signOut();
    if (pathname === "/login") {
      return response;
    }
    const deactivatedUrl = new URL("/login?error=deactivated", request.url);
    return NextResponse.redirect(deactivatedUrl);
  }

  // Allow password setup/reset while authenticated for invite/recovery flows
  if (pathname === "/reset-password" || pathname.startsWith("/auth/")) {
    return response;
  }

  // Redirect already authenticated active users away from /login
  if (pathname === "/login" || pathname === "/forgot-password") {
    return NextResponse.redirect(new URL("/overview", request.url));
  }

  // Strict server-side route protection for Admin-only User Management
  if (pathname.startsWith("/users") && profile.role !== "administrator") {
    return NextResponse.redirect(new URL("/overview", request.url));
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
