import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/projects/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { can } from "@/lib/permissions";
import { nextStatuses } from "@/lib/orders/fulfill";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; orderId: string }> },
) {
  const { id, orderId } = await params;
  const ctx = await requireProjectAccess(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }
  if (!can(ctx.role, "update_orders")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const status = String(body.status || "");
  const admin = createAdminClient();
  const { data: order } = await admin
    .from("orders")
    .select("id, status, payment_status, project_id")
    .eq("id", orderId)
    .eq("project_id", id)
    .maybeSingle();
  if (!order || order.payment_status !== "paid") {
    return NextResponse.json({ error: "Order not found." }, { status: 404 });
  }
  if (!nextStatuses(order.status).includes(status)) {
    return NextResponse.json(
      { error: `Cannot move this order from ${order.status} to ${status}.` },
      { status: 400 },
    );
  }

  const { data: updated, error } = await admin
    .from("orders")
    .update({ status })
    .eq("id", orderId)
    .select("id, status")
    .single();
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ ok: true, status: updated.status });
}
