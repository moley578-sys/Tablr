"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isAdminEmail } from "@/lib/auth/admin-email";

function LoginInner() {
  const params = useSearchParams();
  const urlError = params.get("error");
  const invite = params.get("invite");
  const next = params.get("next") || (invite ? `/invite/${invite}` : "/dashboard");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [loading, setLoading] = useState(false);

  const adminLogin = isAdminEmail(email);

  useEffect(() => {
    const fromQuery = params.get("email") || "";
    if (fromQuery) setEmail(fromQuery.trim().toLowerCase());
  }, [params]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setNeedsConfirm(false);
    setLoading(true);
    const normalized = email.trim().toLowerCase();

    if (isAdminEmail(normalized)) {
      try {
        const res = await fetch("/api/auth/admin-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: normalized }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error || "Could not send the login email.");
          setLoading(false);
          return;
        }
        const supabase = createClient();
        const emailRedirectTo = `${window.location.origin}/auth/confirm`;
        const { error: otpError } = await supabase.auth.signInWithOtp({
          email: normalized,
          options: {
            shouldCreateUser: false,
            emailRedirectTo,
          },
        });
        if (otpError) {
          setError(otpError.message || "Could not send the login email.");
          setLoading(false);
          return;
        }
        setNotice("Check your inbox for a login link. That account has no password.");
        setLoading(false);
      } catch {
        setError("Could not send the login email.");
        setLoading(false);
      }
      return;
    }

    const supabase = createClient();
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: normalized,
      password,
    });
    if (signInError) {
      const msg = signInError.message;
      setError(msg);
      setNeedsConfirm(/not confirmed|confirm your email/i.test(msg));
      setLoading(false);
      return;
    }
    window.location.href = next;
  }

  const shown = error || urlError;

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-8 font-[family-name:var(--font-display)] text-2xl"
      >
        Tablr
      </Link>
      <h1 className="font-[family-name:var(--font-display)] text-3xl">
        Sign in
      </h1>
      <p className="mt-2 text-sm text-muted">
        {adminLogin
          ? "This operator account signs in with an email link — no password."
          : invite
            ? "Sign in to accept your restaurant team invitation."
            : "Welcome back to your restaurant dashboard."}
      </p>

      <form onSubmit={signIn} className="mt-8 space-y-4">
        <label className="block text-sm">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
          />
        </label>
        {adminLogin ? null : (
          <label className="block text-sm">
            Password
            <input
              type="password"
              required={!adminLogin}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
            />
          </label>
        )}
        {adminLogin ? null : (
          <div className="flex justify-end">
            <Link href="/forgot-password" className="text-sm text-accent">
              Forgot password?
            </Link>
          </div>
        )}
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-full bg-accent py-3 font-medium text-[#1a1208] disabled:opacity-60"
        >
          {loading
            ? adminLogin
              ? "Sending link…"
              : "Signing in…"
            : adminLogin
              ? "Email me a login link"
              : "Sign in"}
        </button>
      </form>

      {notice ? (
        <p className="mt-4 text-sm text-emerald-300">{notice}</p>
      ) : null}
      {shown ? (
        <p className="mt-4 break-words text-sm text-red-300">{shown}</p>
      ) : null}
      {needsConfirm ? (
        <p className="mt-2 text-sm text-muted">
          <Link
            href={`/verify-email?email=${encodeURIComponent(email)}${invite ? `&invite=${encodeURIComponent(invite)}` : ""}`}
            className="text-accent"
          >
            Resend confirmation email
          </Link>
        </p>
      ) : null}

      <p className="mt-8 text-sm text-muted">
        New to Tablr?{" "}
        <Link
          href={invite ? `/signup?invite=${encodeURIComponent(invite)}` : "/signup"}
          className="text-accent"
        >
          Create an account
        </Link>
      </p>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginInner />
    </Suspense>
  );
}
