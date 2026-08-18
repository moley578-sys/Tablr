import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/admin";
import { formatSlotLabel } from "@/lib/appointments/slots";
import { APPOINTMENT_DURATION_MINUTES } from "@/lib/beta/config";
import { sendTransactionalEmail } from "@/lib/email/send";
import { notifyPlatformAdmins, notifyProjectOwner } from "@/lib/notifications";
import { PROJECT_STATUS } from "@/lib/projects/status";
import { createAdminClient } from "@/lib/supabase/admin";
import { publicOrigin } from "@/lib/site-url";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireUser();
  if (!ctx) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const scheduledAt = String(body.scheduledAt || "").trim();
  if (!scheduledAt) {
    return NextResponse.json({ error: "scheduledAt is required" }, { status: 400 });
  }

  const { data: project } = await ctx.supabase
    .from("projects")
    .select("id, owner_id, status, restaurant_name, source_url")
    .eq("id", id)
    .maybeSingle();
  if (!project || project.owner_id !== ctx.user.id) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { data: existingAppt } = await ctx.supabase
    .from("appointments")
    .select("id")
    .eq("project_id", id)
    .in("status", ["pending", "scheduled"])
    .maybeSingle();

  if (
    !existingAppt &&
    ["payment_pending", "awaiting_payment", "customer_review"].includes(
      project.status,
    )
  ) {
    await ctx.supabase
      .from("projects")
      .update({ status: PROJECT_STATUS.GENERATED })
      .eq("id", id);
  }

  const { data: owner } = await ctx.supabase
    .from("profiles")
    .select("email, display_name")
    .eq("id", ctx.user.id)
    .maybeSingle();

  const { data: appointmentId, error } = await ctx.supabase.rpc(
    "book_appointment",
    {
      p_project_id: id,
      p_scheduled_at: scheduledAt,
      p_duration_minutes: APPOINTMENT_DURATION_MINUTES,
    },
  );

  if (error) {
    const msg = error.message.includes("slot_taken")
      ? "That time was just booked. Please pick another slot."
      : error.message.includes("already_booked")
        ? "You already have a meeting request in. We'll email you if that time doesn't work."
        : error.message.includes("invalid_project_status")
          ? "Please wait for your preview to finish before requesting a meeting."
          : error.message;
    return NextResponse.json({ error: msg }, { status: 409 });
  }

  const when = formatSlotLabel(scheduledAt);
  const who = owner?.display_name || owner?.email || "A customer";
  const place = project.restaurant_name || project.source_url;
  const origin = publicOrigin();

  await notifyProjectOwner({
    projectId: id,
    ownerId: ctx.user.id,
    kind: "appointment_requested",
    title: "Meeting request sent",
    body: `You asked for ${when}. Tablr will confirm this time or ask you to pick another.`,
  });

  await notifyPlatformAdmins({
    projectId: id,
    kind: "meeting_requested",
    title: `Meeting request — ${place}`,
    body: `${who} requested ${when}. Confirm or decline this time in the command center.`,
  });

  if (owner?.email) {
    await sendTransactionalEmail({
      to: owner.email,
      subject: `Meeting request received — ${place}`,
      text: `We received your meeting request for ${when}. Tablr will confirm this time shortly, or email you if we need a different slot.`,
    });
  }

  const admin = createAdminClient();
  const { data: admins } = await admin
    .from("profiles")
    .select("email")
    .eq("is_platform_admin", true);

  for (const row of admins ?? []) {
    if (!row.email) continue;
    await sendTransactionalEmail({
      to: row.email,
      subject: `New meeting request — ${place}`,
      text: `${who} requested a setup meeting for ${place} at ${when}.\n\nConfirm or decline:\n${origin}/admin/projects/${id}`,
    });
  }

  return NextResponse.json({ ok: true, appointmentId, scheduledAt, when });
}
