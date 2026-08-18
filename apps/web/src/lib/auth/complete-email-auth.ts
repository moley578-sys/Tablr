import type { EmailOtpType, SupabaseClient } from "@supabase/supabase-js";

function safeNext(raw: string | null): string {
  const next = raw || "/dashboard";
  if (!next.startsWith("/") || next.startsWith("//")) return "/dashboard";
  return next;
}

/**
 * Finish email confirmation / magic-link / password-reset auth in the browser.
 * Handles hash tokens, token_hash query, PKCE code, and a session already
 * established by the Supabase client detecting the URL.
 */
export async function completeEmailAuth(
  supabase: SupabaseClient,
  searchParams: URLSearchParams,
): Promise<{ next: string; error: string | null }> {
  const next = safeNext(searchParams.get("next"));

  const providerError =
    searchParams.get("error_description") || searchParams.get("error");
  if (providerError) {
    return { next, error: providerError };
  }

  const accessToken = searchParams.get("access_token");
  const refreshToken = searchParams.get("refresh_token");

  if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    return { next, error: error?.message ?? null };
  }

  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (!error) return { next, error: null };
    const { data } = await supabase.auth.getSession();
    if (data.session) return { next, error: null };
    return { next, error: error.message };
  }

  const code = searchParams.get("code");
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return { next, error: null };
    const { data } = await supabase.auth.getSession();
    if (data.session) return { next, error: null };
    return { next, error: error.message };
  }

  // Hash tokens may already have been consumed by createBrowserClient.
  const { data } = await supabase.auth.getSession();
  if (data.session) return { next, error: null };

  return {
    next,
    error:
      "Invalid or expired confirmation link. Request a new one from the verify page.",
  };
}
