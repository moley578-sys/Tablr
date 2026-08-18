import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { CopyInviteLink } from "@/components/copy-invite-link";
import { ROLE_BLURB, ROLE_LABEL, type ProjectRole } from "@/lib/permissions";
import { randomBytes, createHash } from "crypto";
import { publicOrigin } from "@/lib/site-url";

type MemberRow = {
  id: string;
  invited_email: string | null;
  role: ProjectRole;
  status: string;
};

type InviteRow = {
  id: string;
  role: ProjectRole;
  status: string;
  expires_at: string;
  created_at: string;
};

function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ created?: string; role?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (await isPlatformAdmin(user.id)) redirect("/admin");

  const { data: project } = await supabase
    .from("projects")
    .select("id, restaurant_name, owner_id")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!project) {
    return (
      <main className="mx-auto min-h-screen max-w-3xl px-6 py-10">
        <Link href="/dashboard" className="text-sm text-muted hover:text-accent">
          ← Dashboard
        </Link>
        <h1 className="mt-6 font-[family-name:var(--font-display)] text-4xl">
          Your team
        </h1>
        <p className="mt-3 text-muted">
          Once your site is set up you can invite staff here.
        </p>
      </main>
    );
  }

  const [{ data: members }, { data: invites }] = await Promise.all([
    supabase
      .from("team_members")
      .select("id, invited_email, role, status")
      .eq("project_id", project.id)
      .order("created_at", { ascending: true }),
    supabase
      .from("team_invites")
      .select("id, role, status, expires_at, created_at")
      .eq("project_id", project.id)
      .order("created_at", { ascending: false }),
  ]);

  async function createInvite(formData: FormData) {
    "use server";
    const role = String(formData.get("role") || "staff") as ProjectRole;
    if (role !== "staff" && role !== "manager") return;

    const db = await createClient();
    const {
      data: { user: current },
    } = await db.auth.getUser();
    if (!current) return;

    const { data: owned } = await db
      .from("projects")
      .select("id")
      .eq("owner_id", current.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!owned) return;

    const token = randomBytes(24).toString("base64url");
    const { error } = await db.from("team_invites").insert({
      project_id: owned.id,
      owner_id: current.id,
      token_hash: hashInviteToken(token),
      role,
    });
    if (error) return;

    redirect(`/team?created=${encodeURIComponent(token)}&role=${role}`);
  }

  async function revokeInvite(formData: FormData) {
    "use server";
    const inviteId = String(formData.get("invite_id") || "");
    if (!inviteId) return;
    const db = await createClient();
    await db
      .from("team_invites")
      .update({ status: "revoked" })
      .eq("id", inviteId)
      .eq("status", "active");
    revalidatePath("/team");
  }

  async function removeMember(formData: FormData) {
    "use server";
    const memberId = String(formData.get("member_id") || "");
    if (!memberId) return;
    const db = await createClient();
    await db.from("team_members").delete().eq("id", memberId);
    revalidatePath("/team");
  }

  const rows = (members as MemberRow[]) ?? [];
  const inviteRows = (invites as InviteRow[]) ?? [];
  const createdToken = params.created;
  const createdRole = (params.role as ProjectRole) || "staff";
  const createdUrl = createdToken
    ? `${publicOrigin()}/invite/${createdToken}`
    : null;

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-6 py-10">
      <Link href="/dashboard" className="text-sm text-muted hover:text-accent">
        ← Dashboard
      </Link>
      <h1 className="mt-6 font-[family-name:var(--font-display)] text-4xl">
        Your team
      </h1>
      <p className="mt-3 text-muted">
        Create a one-time invite link, copy it, and send it however you like.
        The permissions are baked into the link before anyone signs up.
      </p>

      <form action={createInvite} className="mt-8 flex flex-wrap gap-3">
        <select
          name="role"
          defaultValue="staff"
          className="rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
        >
          <option value="staff">Staff</option>
          <option value="manager">Manager</option>
        </select>
        <button
          type="submit"
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208]"
        >
          Create invite link
        </button>
      </form>

      {createdUrl ? (
        <section className="mt-6 rounded-2xl border border-accent/40 bg-accent/10 p-5">
          <p className="text-sm font-medium">
            {ROLE_LABEL[createdRole]} invite is ready
          </p>
          <p className="mt-2 break-all text-sm text-muted">{createdUrl}</p>
          <p className="mt-2 text-xs text-muted">
            This link works once. Copy it now — Tablr does not store the
            original URL after you leave this page.
          </p>
          <div className="mt-4">
            <CopyInviteLink url={createdUrl} />
          </div>
        </section>
      ) : null}

      <section className="mt-10">
        <h2 className="font-[family-name:var(--font-display)] text-2xl">
          Invite links
        </h2>
        <ul className="mt-4 space-y-3">
          {inviteRows.length === 0 ? (
            <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
              No invite links yet.
            </li>
          ) : (
            inviteRows.map((invite) => (
              <li
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/50 px-5 py-4"
              >
                <div>
                  <p className="font-medium">{ROLE_LABEL[invite.role]} link</p>
                  <p className="mt-1 text-sm text-muted">
                    Created {new Date(invite.created_at).toLocaleString()} ·
                    expires {new Date(invite.expires_at).toLocaleString()}
                  </p>
                </div>
                <div className="flex items-center gap-3 text-right text-sm">
                  <span className="text-xs uppercase tracking-wide text-accent">
                    {invite.status}
                  </span>
                  {invite.status === "active" ? (
                    <form action={revokeInvite}>
                      <input type="hidden" name="invite_id" value={invite.id} />
                      <button
                        type="submit"
                        className="text-sm text-red-300 hover:text-red-200"
                      >
                        Revoke
                      </button>
                    </form>
                  ) : null}
                </div>
              </li>
            ))
          )}
        </ul>
      </section>

      <section className="mt-10">
        <h2 className="font-[family-name:var(--font-display)] text-2xl">
          Who has access
        </h2>
        <ul className="mt-4 space-y-3">
          <li className="rounded-2xl border border-line bg-panel/60 px-5 py-4">
            <p className="font-medium">You</p>
            <p className="mt-1 text-sm text-muted">{ROLE_BLURB.owner}</p>
          </li>
          {rows.map((member) => (
            <li
              key={member.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/50 px-5 py-4"
            >
              <div>
                <p className="font-medium">
                  {member.invited_email || "Team member"}
                </p>
                <p className="mt-1 text-sm text-muted">
                  {ROLE_BLURB[member.role]}
                </p>
              </div>
              <div className="flex items-center gap-3 text-right text-sm">
                <div>
                  <p>{ROLE_LABEL[member.role]}</p>
                  <p className="mt-1 text-xs uppercase tracking-wide text-accent">
                    {member.status}
                  </p>
                </div>
                <form action={removeMember}>
                  <input type="hidden" name="member_id" value={member.id} />
                  <button
                    type="submit"
                    className="text-sm text-red-300 hover:text-red-200"
                  >
                    Remove
                  </button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
