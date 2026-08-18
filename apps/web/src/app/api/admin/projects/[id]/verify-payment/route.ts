import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/admin";
import { notifyProjectOwner } from "@/lib/notifications";
import { PROJECT_STATUS } from "@/lib/projects/status";
import { markBuildPaidAndUnlock } from "@/lib/projects/unlock-setup";
import { createAdminClient } from "@/lib/supabase/admin";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireAdmin();
  if (!ctx) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const admin = createAdminClient();

  const { data: project } = await admin
    .from("projects")
    .select("id, owner_id, status, setup_unlocked")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  if (
    project.status !== PROJECT_STATUS.PAYMENT_PENDING &&
    project.status !== PROJECT_STATUS.AWAITING_PAYMENT
  ) {
    return NextResponse.json(
      { error: "Project is not awaiting payment verification" },
      { status: 400 },
    );
  }

  const { data: purchase } = await admin
    .from("build_purchases")
    .select("id, status")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!purchase || purchase.status !== "pending") {
    return NextResponse.json(
      { error: "No pending cash payment to verify" },
      { status: 400 },
    );
  }

  const unlocked = await markBuildPaidAndUnlock({
    projectId: id,
    ownerId: project.owner_id,
    verifiedBy: ctx.user.id,
    source: "cash_verified",
  });

  await notifyProjectOwner({
    projectId: id,
    ownerId: project.owner_id,
    kind: "payment_verified",
    title: "Payment confirmed — setup unlocked",
    body: unlocked.betaCustomerNumber
      ? `You're beta customer #${unlocked.betaCustomerNumber} — 0% Tablr transaction fees apply.`
      : "Complete Stripe, GitHub, and domain setup to go live.",
  });

  return NextResponse.json({
    ok: true,
    status: unlocked.status,
    betaCustomerNumber: unlocked.betaCustomerNumber,
    github: unlocked.github,
  });
}
