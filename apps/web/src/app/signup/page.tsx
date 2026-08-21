"use client";

import Link from "next/link";
import { Suspense } from "react";

function SignupClosed() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-8 font-[family-name:var(--font-display)] text-2xl"
      >
        Tablr
      </Link>
      <h1 className="font-[family-name:var(--font-display)] text-3xl">
        Accounts closed
      </h1>
      <p className="mt-3 text-sm text-muted">
        New restaurant accounts and team invites are disabled. Platform access
        is limited to the single operator account.
      </p>
      <Link
        href="/login"
        className="mt-8 rounded-full bg-accent py-3 text-center font-medium text-[#1a1208]"
      >
        Operator sign in
      </Link>
    </main>
  );
}

export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupClosed />
    </Suspense>
  );
}
