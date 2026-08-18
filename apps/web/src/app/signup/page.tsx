"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { isAdminEmail } from "@/lib/auth/admin-email";

function SignupInner() {
  const params = useSearchParams();
  const invite = params.get("invite");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const [loading, setLoading] = useState(false);

  async function signUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setAlreadyRegistered(false);

    if (password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (isAdminEmail(normalizedEmail)) {
      setError("That account signs in with an email link. Use Sign in instead.");
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const nextAfterVerify = invite ? `/invite/${invite}` : "/dashboard";
    const emailRedirectTo = `${window.location.origin}/auth/confirm`;

    const { data, error: signUpError } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        emailRedirectTo,
        data: { invite: invite || null },
      },
    });

    if (signUpError) {
      setError(signUpError.message);
      setLoading(false);
      return;
    }

    const confirmed = Boolean(
      data.user?.email_confirmed_at ||
        (data.user as { confirmed_at?: string | null } | null)?.confirmed_at,
    );
    if (data.session && !confirmed) {
      await supabase.auth.signOut();
    }
    if (data.session && confirmed) {
      window.location.href = nextAfterVerify;
      return;
    }

    // Existing email: Supabase returns a user with no identities and sends nothing.
    const alreadyExists =
      Boolean(data.user) && (data.user?.identities?.length ?? -1) === 0;
    if (alreadyExists) {
      setAlreadyRegistered(true);
      setError(
        "An account with this email already exists. Sign in, or resend confirmation if you never verified.",
      );
      setLoading(false);
      return;
    }

    sessionStorage.setItem("tablr_verify_email", normalizedEmail);
    sessionStorage.setItem("tablr_auth_next", nextAfterVerify);
    const query = new URLSearchParams({ email: normalizedEmail });
    if (invite) query.set("invite", invite);
    window.location.href = `/verify-email?${query.toString()}`;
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
        Create your account
      </h1>
      <p className="mt-2 text-sm text-muted">
        {invite
          ? "Create an account, verify your email, then join the restaurant team."
          : "Start modernizing your restaurant site."}
      </p>

      <form onSubmit={signUp} className="mt-8 space-y-4">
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
        <label className="block text-sm">
          Password
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
          />
        </label>
        <label className="block text-sm">
          Confirm password
          <input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
          />
        </label>
        {error ? <p className="text-sm text-red-300">{error}</p> : null}
        {alreadyRegistered ? (
          <p className="text-sm text-muted">
            <Link
              href={
                invite
                  ? `/login?invite=${encodeURIComponent(invite)}&email=${encodeURIComponent(email.trim().toLowerCase())}`
                  : `/login?email=${encodeURIComponent(email.trim().toLowerCase())}`
              }
              className="text-accent"
            >
              Sign in
            </Link>
            {" · "}
            <Link
              href={`/verify-email?email=${encodeURIComponent(email.trim().toLowerCase())}${invite ? `&invite=${encodeURIComponent(invite)}` : ""}`}
              className="text-accent"
            >
              Resend confirmation
            </Link>
          </p>
        ) : null}
        <button
          type="submit"
          disabled={loading}
          className="w-full rounded-full bg-accent py-3 font-medium text-[#1a1208] disabled:opacity-60"
        >
          {loading ? "Creating account…" : "Create account"}
        </button>
      </form>

      <p className="mt-8 text-sm text-muted">
        Already have an account?{" "}
        <Link
          href={invite ? `/login?invite=${encodeURIComponent(invite)}` : "/login"}
          className="text-accent"
        >
          Sign in
        </Link>
      </p>
    </main>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupInner />
    </Suspense>
  );
}
