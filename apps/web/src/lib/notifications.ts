import { createAdminClient } from "@/lib/supabase/admin";

export async function notifyProjectOwner(opts: {
  projectId: string;
  ownerId: string;
  kind: string;
  title: string;
  body?: string;
}) {
  try {
    const admin = createAdminClient();
    await admin.from("project_notifications").insert({
      project_id: opts.projectId,
      owner_id: opts.ownerId,
      kind: opts.kind,
      title: opts.title,
      body: opts.body ?? null,
    });
  } catch {
    // Notifications are best-effort during beta.
  }
}

/** Alert every platform admin (e.g. new meeting request). */
export async function notifyPlatformAdmins(opts: {
  projectId: string;
  kind: string;
  title: string;
  body?: string;
}) {
  try {
    const admin = createAdminClient();
    const { data: admins } = await admin
      .from("profiles")
      .select("id")
      .eq("is_platform_admin", true);
    if (!admins?.length) return;
    await admin.from("project_notifications").insert(
      admins.map((a) => ({
        project_id: opts.projectId,
        owner_id: a.id,
        kind: opts.kind,
        title: opts.title,
        body: opts.body ?? null,
      })),
    );
  } catch {
    // Best-effort during beta.
  }
}
