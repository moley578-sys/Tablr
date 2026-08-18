import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/admin";
import { betaApprovalCountsAsPaid } from "@/lib/beta/config";
import { INITIAL_BUILD_CENTS } from "@/lib/pricing";
import { CAN_INITIATE_PAYMENT, PROJECT_STATUS } from "@/lib/projects/status";
import { notifyProjectOwner } from "@/lib/notifications";

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireUser();
  if (!ctx) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data: project } = await ctx.supabase
    .from("projects")
    .select("id, owner_id, status, setup_unlocked")
    .eq("id", id)
    .maybeSingle();

  if (!project || project.owner_id !== ctx.user.id) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  if (betaApprovalCountsAsPaid()) {
    return NextResponse.json(
      {
        error:
          "During beta, approving the site unlocks setup. No separate cash payment step.",
      },
      { status: 400 },
    );
  }

  if (!CAN_INITIATE_PAYMENT.includes(project.status)) {
    return NextResponse.json(
      {
        error:
          "Your project must be approved by Tablr before payment. We'll notify you when you're cleared to pay.",
      },
      { status: 403 },
    );
  }

  const { data: existing } = await ctx.supabase
    .from("build_purchases")
    .select("id, status")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!existing) {
    const { error: insertErr } = await ctx.supabase.from("build_purchases").insert({
      owner_id: ctx.user.id,
      project_id: id,
      amount_cents: INITIAL_BUILD_CENTS,
      currency: "usd",
      status: "pending",
      payment_method: "cash",
      beta_customer: true,
      setup_unlocked: false,
    });
    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }
  }

  await ctx.supabase
    .from("projects")
    .update({ status: PROJECT_STATUS.PAYMENT_PENDING })
    .eq("id", id);

  await notifyProjectOwner({
    projectId: id,
    ownerId: ctx.user.id,
    kind: "payment_pending",
    title: "Cash payment pending",
    body:
      "Your $250 build fee is due in cash. Setup unlocks once Tablr confirms receipt.",
  });

  return NextResponse.json({
    ok: true,
    paymentMethod: "cash",
    amountCents: INITIAL_BUILD_CENTS,
    instructions:
      "Pay $250 in cash to your Tablr operator at your setup appointment or as arranged. Setup unlocks after Tablr verifies payment.",
  });
}
