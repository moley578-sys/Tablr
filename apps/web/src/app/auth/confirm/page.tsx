"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { completeEmailAuth } from "@/lib/auth/complete-email-auth";
import { isAdminEmail } from "@/lib/auth/admin-email";
import { createClient } from "@/lib/supabase/client";

function AuthConfirmInner() {
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(true);

  useEffect(() => {
    let active = true;

    (async () => {
      const params = new URLSearchParams(searchParams.toString());
      if (typeof window !== "undefined") {
        const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
        hash.forEach((value, key) => {
          if (!params.has(key)) params.set(key, value);
        });
        const storedNext = sessionStorage.getItem("tablr_auth_next");
        if (storedNext && !params.get("next")) params.set("next", storedNext);
      }
      const supabase = createClient();
      const result = await completeEmailAuth(supabase, params);
      if (!active) return;

      if (result.error) {
        setError(result.error);
        setWorking(false);
        return;
      }

      const { data: sessionData } = await supabase.auth.getSession();
      const email = sessionData.session?.user?.email;
      if (!isAdminEmail(email)) {
        await supabase.auth.signOut();
        window.location.replace(
          "/login?error=" +
            encodeURIComponent("Access is limited to the platform operator."),
        );
        return;
      }
      const dest = "/admin";
      sessionStorage.removeItem("tablr_auth_next");
      window.location.replace(dest);
    })();

    return () => {
      active = false;
    };
  }, [searchParams]);

  if (error) {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
        <Link
          href="/"
          className="mb-8 font-[family-name:var(--font-display)] text-2xl"
        >
          Tablr
        </Link>
        <h1 className="font-[family-name:var(--font-display)] text-3xl">
          Link didn&apos;t work
        </h1>
        <p className="mt-4 break-words text-sm text-red-300">{error}</p>
        <p className="mt-4 text-sm text-muted">
          Request a fresh confirmation email, then open the new link in this
          browser.
        </p>
        <Link
          href="/verify-email"
          className="mt-6 inline-flex rounded-full bg-accent px-6 py-3 text-sm font-medium text-[#1a1208]"
        >
          Resend confirmation
        </Link>
        <Link href="/login" className="mt-4 text-sm text-accent">
          Back to sign in
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <p className="text-sm text-muted">
        {working ? "Confirming your email…" : "Redirecting…"}
      </p>
    </main>
  );
}

export default function AuthConfirmPage() {
  return (
    <Suspense fallback={<p className="p-8 text-sm text-muted">Loading…</p>}>
      <AuthConfirmInner />
    </Suspense>
  );
}
