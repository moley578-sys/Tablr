"use client";

import { useEffect } from "react";

const AUTH_TYPES = new Set([
  "magiclink",
  "email",
  "signup",
  "recovery",
  "invite",
]);

/** If a magic-link lands on the homepage (Supabase Site URL), finish auth. */
export default function AuthLinkCatcher() {
  useEffect(() => {
    const path = window.location.pathname;
    if (path.startsWith("/auth/confirm") || path.startsWith("/auth/callback")) {
      return;
    }

    const query = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const type = query.get("type") || hash.get("type") || "";
    const hasAuth =
      query.has("code") ||
      query.has("token_hash") ||
      query.has("access_token") ||
      hash.has("access_token") ||
      hash.has("refresh_token") ||
      AUTH_TYPES.has(type);
    if (!hasAuth) return;

    const dest = new URL("/auth/confirm", window.location.origin);
    query.forEach((value, key) => dest.searchParams.set(key, value));
    hash.forEach((value, key) => {
      if (!dest.searchParams.has(key)) dest.searchParams.set(key, value);
    });
    window.location.replace(
      `${dest.pathname}${dest.search}${window.location.hash}`,
    );
  }, []);

  return null;
}
