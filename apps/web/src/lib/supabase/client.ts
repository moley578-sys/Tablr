import { createBrowserClient } from "@supabase/ssr";

function publicEnv() {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "";
  return { url, key };
}

/**
 * Browser client. Stores the session in cookies (not localStorage) so the
 * server, middleware, and client all read the same session.
 */
export function createClient() {
  const { url, key } = publicEnv();
  return createBrowserClient(url, key);
}
