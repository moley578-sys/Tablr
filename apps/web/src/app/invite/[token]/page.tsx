import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { ROLE_BLURB, ROLE_LABEL, type ProjectRole } from "@/lib/permissions";

type InvitePreview = {
  project_id: string;
  restaurant_name: string;
  role: ProjectRole;
  status: string;
  expires_at: string;
};

export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error: queryError } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { data } = await supabase.rpc("preview_team_invite", {
    p_token: token,
  });
  const invite = (data?.[0] as InvitePreview | undefined) ?? null;
  const usable = invite?.status === "active";

  async function acceptInvite() {
    "use server";
    const db = await createClient();
    const {
      data: { user: current },
    } = await db.auth.getUser();
    if (!current) {
      redirect(`/login?invite=${encodeURIComponent(token)}`);
    }

    const { error } = await db.rpc("consume_team_invite", {
      p_token: token,
    });
    if (error) {
      redirect(
        `/invite/${encodeURIComponent(token)}?error=${encodeURIComponent(error.message)}`,
      );
    }
    redirect("/dashboard");
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-6 py-12">
      <Link
        href="/"
        className="mb-8 font-[family-name:var(--font-display)] text-2xl"
      >
        Tablr
      </Link>

      {!invite ? (
        <>
          <h1 className="font-[family-name:var(--font-display)] text-3xl">
            Invite not found
          </h1>
          <p className="mt-3 text-muted">
            This link is invalid. Ask the restaurant owner to create a new one.
          </p>
        </>
      ) : (
        <>
          <p className="text-xs uppercase tracking-[0.18em] text-accent">
            Team invitation
          </p>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-4xl">
            Join {invite.restaurant_name}
          </h1>
          <div className="mt-6 rounded-2xl border border-line bg-panel/60 p-5">
            <p className="font-medium">{ROLE_LABEL[invite.role]}</p>
            <p className="mt-2 text-sm text-muted">
              {ROLE_BLURB[invite.role]}
            </p>
            <p className="mt-4 text-xs text-muted">
              This is a one-time link and expires{" "}
              {new Date(invite.expires_at).toLocaleString()}.
            </p>
          </div>

          {queryError ? (
            <p className="mt-4 text-sm text-red-300">{queryError}</p>
          ) : null}

          {!usable ? (
            <p className="mt-5 text-sm text-red-300">
              This invite has been {invite.status}. Ask the owner for a new
              link.
            </p>
          ) : user ? (
            <form action={acceptInvite} className="mt-6">
              <button
                type="submit"
                className="w-full rounded-full bg-accent py-3 font-medium text-[#1a1208]"
              >
                Accept invitation
              </button>
            </form>
          ) : (
            <div className="mt-6 grid gap-3">
              <Link
                href={`/signup?invite=${encodeURIComponent(token)}`}
                className="rounded-full bg-accent py-3 text-center font-medium text-[#1a1208]"
              >
                Create an account
              </Link>
              <Link
                href={`/login?invite=${encodeURIComponent(token)}`}
                className="rounded-full border border-line py-3 text-center"
              >
                I already have an account
              </Link>
            </div>
          )}
        </>
      )}
    </main>
  );
}
