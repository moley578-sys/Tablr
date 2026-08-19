import { NextResponse } from "next/server";
import {
  fulfillStripeSession,
  getOrderByToken,
  markCheckoutAbandoned,
} from "@/lib/orders/fulfill";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const url = new URL(req.url);
  if (url.searchParams.get("cancelled") === "1") {
    await markCheckoutAbandoned(token);
  }
  const sessionId = url.searchParams.get("session_id");
  if (sessionId) {
    try {
      await fulfillStripeSession({ sessionId, token });
    } catch {
      // Page still renders pending/failed state.
    }
  }
  const order = await getOrderByToken(token);
  if (!order) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json(order);
}
