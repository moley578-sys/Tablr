import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { betaApprovalCountsAsPaid } from "@/lib/beta/config";
import { notifyProjectOwner } from "@/lib/notifications";
import { buildPriceForProject } from "@/lib/pricing";
import { PROJECT_STATUS } from "@/lib/projects/status";
import { markBuildPaidAndUnlock } from "@/lib/projects/unlock-setup";

type ReviewAction = "approve" | "request_changes" | "reject";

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
  const action = String(body.action || "") as ReviewAction;
  const notes = String(body.notes || "").trim() || null;

  const { data: project } = await ctx.supabase
    .from("projects")
    .select("id, owner_id, status, restaurant_name, source_url")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const reviewable = [
    PROJECT_STATUS.APPOINTMENT_SCHEDULED,
    PROJECT_STATUS.ADMIN_REVIEW,
    PROJECT_STATUS.CHANGES_REQUESTED,
  ];
  if (!reviewable.includes(project.status)) {
    return NextResponse.json(
      { error: `Cannot review project in status: ${project.status}` },
      { status: 400 },
    );
  }

  if (action === "approve") {
    await ctx.supabase
      .from("projects")
      .update({
        status: PROJECT_STATUS.APPROVED,
        admin_review_notes: notes,
      })
      .eq("id", id);

    if (betaApprovalCountsAsPaid()) {
      const unlocked = await markBuildPaidAndUnlock({
        projectId: id,
        ownerId: project.owner_id,
        verifiedBy: ctx.user.id,
        source: "beta_approval",
      });
      await notifyProjectOwner({
        projectId: id,
        ownerId: project.owner_id,
        kind: "admin_approved",
        title: "Your site is approved",
        body: "Connect Stripe, GitHub, and your domain to go live.",
      });
      return NextResponse.json({
        ok: true,
        status: unlocked.status,
        betaCustomerNumber: unlocked.betaCustomerNumber,
        github: unlocked.github,
      });
    }

    await notifyProjectOwner({
      projectId: id,
      ownerId: project.owner_id,
      kind: "admin_approved",
      title: "Your site is approved",
      body: `You can now complete the ${buildPriceForProject({
        restaurantName: project.restaurant_name,
        sourceUrl: project.source_url,
      }).label} cash payment step to unlock setup.`,
    });

    return NextResponse.json({ ok: true, status: PROJECT_STATUS.APPROVED });
  }

  if (action === "request_changes") {
    await ctx.supabase
      .from("projects")
      .update({
        status: PROJECT_STATUS.CHANGES_REQUESTED,
        admin_review_notes: notes,
      })
      .eq("id", id);

    await notifyProjectOwner({
      projectId: id,
      ownerId: project.owner_id,
      kind: "changes_requested",
      title: "Changes requested",
      body:
        notes ||
        "We're updating your preview. You'll be notified when it's ready to review again.",
    });

    return NextResponse.json({ ok: true, status: PROJECT_STATUS.CHANGES_REQUESTED });
  }

  if (action === "reject") {
    await ctx.supabase
      .from("projects")
      .update({
        status: PROJECT_STATUS.REJECTED,
        admin_review_notes: notes,
      })
      .eq("id", id);

    await notifyProjectOwner({
      projectId: id,
      ownerId: project.owner_id,
      kind: "rejected",
      title: "Project not approved",
      body: notes || "Contact Tablr if you have questions.",
    });

    return NextResponse.json({ ok: true, status: PROJECT_STATUS.REJECTED });
  }

  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
