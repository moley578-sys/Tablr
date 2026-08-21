import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAdminEmail } from "@/lib/auth/admin-email";
import { isEmailVerified } from "@/lib/auth/email-verified";

const AUTH_TYPES = new Set([
  "magiclink",
  "email",
  "signup",
  "recovery",
  "invite",
]);

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "";

  const path = request.nextUrl.pathname;
  const authOnHome =
    path === "/" &&
    (request.nextUrl.searchParams.has("code") ||
      request.nextUrl.searchParams.has("token_hash") ||
      request.nextUrl.searchParams.has("access_token") ||
      AUTH_TYPES.has(request.nextUrl.searchParams.get("type") || ""));
  if (authOnHome) {
    const confirm = request.nextUrl.clone();
    confirm.pathname = "/auth/confirm";
    return NextResponse.redirect(confirm);
  }

  // Access lockdown: no open signup or team-invite account minting.
  if (path === "/signup" || path.startsWith("/invite/")) {
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/login";
    redirect.search = "";
    redirect.searchParams.set(
      "error",
      "New accounts are disabled. Operator sign-in only.",
    );
    return NextResponse.redirect(redirect);
  }

  const isPublicPreview =
    /^\/projects\/[^/]+\/preview(\/|$)/.test(path) ||
    /^\/api\/projects\/[^/]+\/preview(\/|$)/.test(path);
  if (isPublicPreview) {
    return supabaseResponse;
  }
  const isProtected =
    !isPublicPreview &&
    !path.startsWith("/order") &&
    (path.startsWith("/dashboard") ||
      path.startsWith("/onboarding") ||
      path.startsWith("/team") ||
      path.startsWith("/projects") ||
      path.startsWith("/admin") ||
      path.startsWith("/reset-password"));

  if (!url || !key) {
    if (isProtected) {
      const redirect = request.nextUrl.clone();
      redirect.pathname = "/login";
      return NextResponse.redirect(redirect);
    }
    return supabaseResponse;
  }

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options?: Record<string, unknown> }[]) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options as never),
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && isProtected) {
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/login";
    redirect.searchParams.set("next", path);
    return NextResponse.redirect(redirect);
  }

  // Non-operator sessions cannot use product surfaces.
  if (user && !isAdminEmail(user.email) && isProtected) {
    await supabase.auth.signOut();
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/login";
    redirect.search = "";
    redirect.searchParams.set(
      "error",
      "Access is limited to the platform operator.",
    );
    return NextResponse.redirect(redirect);
  }

  const verified = isEmailVerified(user) || isAdminEmail(user?.email);
  if (
    user &&
    !verified &&
    (isProtected || path === "/login" || path === "/signup")
  ) {
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/verify-email";
    redirect.search = "";
    if (user.email) redirect.searchParams.set("email", user.email);
    return NextResponse.redirect(redirect);
  }

  if (user && verified && path === "/login") {
    const redirect = request.nextUrl.clone();
    redirect.pathname = isAdminEmail(user.email) ? "/admin" : "/dashboard";
    redirect.search = "";
    return NextResponse.redirect(redirect);
  }

  if (user && verified && path === "/signup") {
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/admin";
    redirect.search = "";
    return NextResponse.redirect(redirect);
  }

  return supabaseResponse;
}
