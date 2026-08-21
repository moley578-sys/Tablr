import Link from "next/link";

/** Team invites are disabled while platform access is operator-only. */
export default async function InvitePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-8 font-[family-name:var(--font-display)] text-2xl"
      >
        Tablr
      </Link>
      <h1 className="font-[family-name:var(--font-display)] text-3xl">
        Invites disabled
      </h1>
      <p className="mt-3 text-muted">
        Team invitations and new accounts are turned off. Platform access is
        limited to the operator.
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
