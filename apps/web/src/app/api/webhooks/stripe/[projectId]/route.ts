import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { fulfillStripeSession } from "@/lib/orders/fulfill";
import { loadRestaurantWebhookSecret } from "@/lib/stripe/restaurant";
import { verifyStripeSignature } from "@/lib/stripe/signature";

export async function POST(
  req: Request,
  { params }: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await params;
  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, owner_id")
    .eq("id", projectId)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const secret = await loadRestaurantWebhookSecret(project.owner_id);
  const payload = await req.text();
  const header = req.headers.get("stripe-signature") || "";
  if (!secret || !verifyStripeSignature(payload, header, secret)) {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  let event: { type?: string; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(payload);
  } catch {
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }

  const session = event.data?.object || {};
  const sessionId = typeof session.id === "string" ? session.id : "";
  if (!sessionId) return NextResponse.json({ received: true });
  const meta =
    session.metadata && typeof session.metadata === "object"
      ? (session.metadata as Record<string, unknown>)
      : {};
  const orderId = typeof meta.order_id === "string" ? meta.order_id : undefined;

  try {
    if (event.type === "checkout.session.completed") {
      await fulfillStripeSession({ projectId, sessionId, orderId });
    } else if (event.type === "checkout.session.expired") {
      await admin
        .from("orders")
        .update({ payment_status: "expired" })
        .eq("stripe_checkout_session", sessionId)
        .eq("payment_status", "pending");
    } else if (event.type === "checkout.session.async_payment_failed") {
      await admin
        .from("orders")
        .update({ payment_status: "failed" })
        .eq("stripe_checkout_session", sessionId)
        .eq("payment_status", "pending");
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "fulfill failed" },
      { status: 400 },
    );
  }

  return NextResponse.json({ received: true });
}
