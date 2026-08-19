import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/projects/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { listProjectLocations } from "@/lib/orders/locations";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const ctx = await requireProjectAccess(id);
  if ("error" in ctx) {
    return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  }

  const admin = createAdminClient();
  const { data: orders } = await admin
    .from("orders")
    .select(
      "id, order_number, customer_name, customer_phone, fulfillment, status, payment_status, subtotal_cents, tax_cents, total_cents, location_id, location_name, notes, placed_at",
    )
    .eq("project_id", id)
    .eq("payment_status", "paid")
    .order("placed_at", { ascending: false })
    .limit(50);

  const ids = (orders || []).map((o) => o.id);
  const { data: items } = ids.length
    ? await admin
        .from("order_items")
        .select("order_id, name, quantity, unit_price_cents, modifiers")
        .in("order_id", ids)
    : { data: [] };

  const byOrder = new Map<string, typeof items>();
  for (const item of items || []) {
    const list = byOrder.get(item.order_id) || [];
    list.push(item);
    byOrder.set(item.order_id, list);
  }

  const locations = await listProjectLocations(id);
  return NextResponse.json({
    role: ctx.role,
    locations,
    orders: (orders || []).map((order) => ({
      ...order,
      items: byOrder.get(order.id) || [],
    })),
  });
}
