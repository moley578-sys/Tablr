import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { formatDayLabel, formatSlotLabel } from "@/lib/appointments/slots";
import { BETA_TIMEZONE } from "@/lib/beta/config";
import { sendTransactionalEmail } from "@/lib/email/send";
import { syncLatestProjectDist } from "@/lib/github/repository";
import { notifyProjectOwner } from "@/lib/notifications";
import { PROJECT_STATUS } from "@/lib/projects/status";
import { publicOrigin } from "@/lib/site-url";

function whenLabel(iso: string) {
  const ymd = new Intl.DateTimeFormat("en-CA", {
    timeZone: BETA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
  return `${formatDayLabel(ymd)} at ${formatSlotLabel(iso)}`;
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const action = String(body.action || "");
  const notes = String(body.notes || "").trim();

  const { data: project } = await ctx.supabase
    .from("projects")
    .select("id, owner_id, restaurant_name, source_url, status")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const { data: appointment } = await ctx.supabase
    .from("appointments")
    .select("id, scheduled_at, status")
    .eq("project_id", id)
    .in("status", ["pending", "scheduled"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!appointment) {
    return NextResponse.json(
      { error: "No meeting request to review." },
      { status: 400 },
    );
  }

  const { data: owner } = await ctx.supabase
    .from("profiles")
    .select("email, display_name")
    .eq("id", project.owner_id)
    .maybeSingle();

  const when = whenLabel(appointment.scheduled_at);
  const place = project.restaurant_name || project.source_url || "your restaurant";
  const origin = publicOrigin();

  if (action === "confirm") {
    await ctx.supabase
      .from("appointments")
      .update({ status: "scheduled", notes: notes || null })
      .eq("id", appointment.id);

    await ctx.supabase
      .from("projects")
      .update({ status: PROJECT_STATUS.ADMIN_REVIEW })
      .eq("id", id);

    await notifyProjectOwner({
      projectId: id,
      ownerId: project.owner_id,
      kind: "meeting_confirmed",
      title: "Your meeting time is confirmed",
      body: `We're on for ${when}. Finish Stripe and GitHub setup on your project page.`,
    });

    let github: { repoUrl?: string | null; created?: boolean; error?: string } =
      {};
    try {
      github = await syncLatestProjectDist(id);
    } catch (err) {
      github = {
        error: err instanceof Error ? err.message : "GitHub sync failed",
      };
    }

    if (owner?.email) {
      await sendTransactionalEmail({
        to: owner.email,
        subject: `Tablr confirmed your meeting — ${when}`,
        text: `Hi${owner.display_name ? ` ${owner.display_name}` : ""},\n\nYour setup meeting for ${place} is confirmed for ${when}.\n\nFinish these steps before we meet:\n1. Connect Stripe — paste the restaurant secret key so online orders go to their account.\n2. Connect GitHub — add their GitHub username so we can transfer the site repository to them. They'll accept the transfer in GitHub.\n\nOpen your project:\n${origin}/projects/${id}\n\n— Tablr`,
      });
    }

    return NextResponse.json({ ok: true, status: "scheduled", github });
  }

  if (action === "deny") {
    const reason =
      notes ||
      "That time doesn't work on our side. Please pick another slot — the one you chose was inconvenient.";

    await ctx.supabase
      .from("appointments")
      .update({ status: "cancelled", notes: reason })
      .eq("id", appointment.id);

    await ctx.supabase
      .from("projects")
      .update({
        status: PROJECT_STATUS.GENERATED,
        admin_review_notes: reason,
      })
      .eq("id", id);

    await notifyProjectOwner({
      projectId: id,
      ownerId: project.owner_id,
      kind: "meeting_denied",
      title: "Please pick another meeting time",
      body: reason,
    });

    if (owner?.email) {
      await sendTransactionalEmail({
        to: owner.email,
        subject: "Please pick another Tablr meeting time",
        text: `Hi${owner.display_name ? ` ${owner.display_name}` : ""},\n\nThanks for requesting a setup meeting for ${place} on ${when}.\n\nThat time is inconvenient on our side, so we need you to choose another slot.\n\n${reason}\n\nPick a new time here:\n${origin}/projects/${id}\n\n— Tablr`,
      });
    }

    return NextResponse.json({ ok: true, status: "cancelled" });
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
