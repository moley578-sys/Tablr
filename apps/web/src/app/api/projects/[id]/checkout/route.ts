import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createRestaurantCheckoutSession } from "@/lib/stripe/restaurant";
import { publicOrigin } from "@/lib/site-url";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const url = new URL(req.url);
  const cents = Number(url.searchParams.get("cents") || "0");
  const origin = publicOrigin();
  const success =
    url.searchParams.get("success_url") ||
    `${origin}/projects/${id}/preview?paid=1`;
  const cancel =
    url.searchParams.get("cancel_url") ||
    `${origin}/projects/${id}/preview`;

  const admin = createAdminClient();
  const { data: project } = await admin
    .from("projects")
    .select("id, owner_id, restaurant_name")
    .eq("id", id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  try {
    const checkoutUrl = await createRestaurantCheckoutSession({
      ownerId: project.owner_id,
      projectId: id,
      restaurantName: `${project.restaurant_name || "Restaurant"} order`,
      amountCents: cents,
      successUrl: success,
      cancelUrl: cancel,
    });
    return NextResponse.redirect(checkoutUrl, { status: 303 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Checkout failed" },
      { status: 400 },
    );
  }
}
