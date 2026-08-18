"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);

  async function sendReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    const supabase = createClient();
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      email,
      {
        redirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent("/reset-password")}`,
      },
    );
    setLoading(false);
    if (resetError) {
      setError(resetError.message);
      return;
    }
    // Always use the same message to avoid revealing registered emails.
    setSent(true);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-8 font-[family-name:var(--font-display)] text-2xl"
      >
        Tablr
      </Link>
      <h1 className="font-[family-name:var(--font-display)] text-3xl">
        Reset your password
      </h1>
      <p className="mt-2 text-sm text-muted">
        Enter your email and we&apos;ll send a secure reset link.
      </p>

      {sent ? (
        <div className="mt-8 rounded-2xl border border-line bg-panel/60 p-5">
          <p className="text-sm text-emerald-300">Check your inbox.</p>
          <p className="mt-2 text-sm text-muted">
            If an account exists for that email, a password reset link is on
            its way.
          </p>
          <Link href="/login" className="mt-5 inline-flex text-sm text-accent">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={sendReset} className="mt-8 space-y-4">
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
          {error ? <p className="text-sm text-red-300">{error}</p> : null}
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-full bg-accent py-3 font-medium text-[#1a1208] disabled:opacity-60"
          >
            {loading ? "Sending…" : "Send reset link"}
          </button>
        </form>
      )}
    </main>
  );
}
