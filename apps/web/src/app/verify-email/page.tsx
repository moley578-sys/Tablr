"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const EMAIL_STORAGE_KEY = "tablr_verify_email";

function VerifyEmailInner() {
  const params = useSearchParams();
  const invite = params.get("invite");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [showCode, setShowCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const nextAfterVerify = invite ? `/invite/${invite}` : "/dashboard";

  useEffect(() => {
    const fromQuery = params.get("email") || "";
    const fromStorage =
      typeof window !== "undefined"
        ? sessionStorage.getItem(EMAIL_STORAGE_KEY) || ""
        : "";
    setEmail((fromQuery || fromStorage).trim().toLowerCase());
  }, [params]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  async function verifyWithCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);

    const token = code.trim().replace(/\s/g, "");
    if (!/^\d{6,8}$/.test(token)) {
      setError("Enter the 6-digit code from your email.");
      setLoading(false);
      return;
    }

    const supabase = createClient();
    let verifyError = (
      await supabase.auth.verifyOtp({
        email,
        token,
        type: "signup",
      })
    ).error;

    if (verifyError) {
      verifyError = (
        await supabase.auth.verifyOtp({
          email,
          token,
          type: "email",
        })
      ).error;
    }

    if (verifyError) {
      setError(verifyError.message);
      setLoading(false);
      return;
    }

    sessionStorage.removeItem(EMAIL_STORAGE_KEY);
    window.location.href = nextAfterVerify;
  }

  async function resend() {
    if (!email || resendCooldown > 0) return;
    setError(null);
    setNotice(null);
    setResendLoading(true);

    try {
      const res = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, next: nextAfterVerify }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Could not resend the email.");
        return;
      }
      setNotice("We sent another confirmation email.");
      setResendCooldown(60);
    } catch {
      setError("Could not resend the email. Try again in a moment.");
    } finally {
      setResendLoading(false);
    }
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
        Check your email
      </h1>
      <p className="mt-2 text-sm text-muted">
        We sent a confirmation link to{" "}
        <span className="text-foreground">{email || "your email"}</span>.
        Click the link in that email to finish creating your account.
      </p>

      <div className="mt-8 rounded-2xl border border-line bg-panel/60 p-5 text-sm text-muted">
        <p>
          Open the link in this browser. Check spam if you do not see it — old
          links expire, so use resend below if needed.
        </p>
      </div>

      {error ? <p className="mt-4 text-sm text-red-300">{error}</p> : null}
      {notice ? <p className="mt-4 text-sm text-emerald-300">{notice}</p> : null}

      <button
        type="button"
        onClick={resend}
        disabled={!email || resendLoading || resendCooldown > 0}
        className="mt-6 w-full rounded-full bg-accent py-3 font-medium text-[#1a1208] disabled:opacity-60"
      >
        {resendLoading
          ? "Sending…"
          : resendCooldown > 0
            ? `Resend email (${resendCooldown}s)`
            : "Resend confirmation email"}
      </button>

      <button
        type="button"
        onClick={() => setShowCode((v) => !v)}
        className="mt-4 text-sm text-accent"
      >
        {showCode ? "Hide code entry" : "Have a 6-digit code instead?"}
      </button>

      {showCode ? (
        <form onSubmit={verifyWithCode} className="mt-4 space-y-4">
          <label className="block text-sm">
            Verification code
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              maxLength={8}
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, "").slice(0, 8))
              }
              placeholder="123456"
              className="mt-1 w-full rounded-xl border border-line bg-panel px-3 py-3 text-center text-xl tracking-[0.35em] outline-none focus:border-accent"
            />
          </label>
          <button
            type="submit"
            disabled={loading || !email}
            className="w-full rounded-full border border-line py-3 text-sm font-medium hover:border-accent disabled:opacity-60"
          >
            {loading ? "Verifying…" : "Verify with code"}
          </button>
        </form>
      ) : null}

      <p className="mt-8 text-sm text-muted">
        Already confirmed?{" "}
        <Link href="/login" className="text-accent">
          Sign in
        </Link>
      </p>
    </main>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailInner />
    </Suspense>
  );
}
