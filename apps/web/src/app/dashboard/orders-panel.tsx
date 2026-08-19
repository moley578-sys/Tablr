"use client";

import { useEffect, useMemo, useState } from "react";
import { formatCents } from "@/lib/pricing";

type OrderItem = {
  name: string;
  quantity: number;
  unit_price_cents: number;
  modifiers: { label?: string }[] | null;
};

type Order = {
  id: string;
  order_number: number;
  customer_name: string | null;
  customer_phone: string | null;
  fulfillment: string;
  status: string;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  location_id: string | null;
  location_name: string | null;
  notes: string | null;
  placed_at: string;
  items: OrderItem[];
};

type Location = { id: string; name: string; address: string };

const NEXT: Record<string, { status: string; label: string }[]> = {
  new: [
    { status: "accepted", label: "Accept" },
    { status: "cancelled", label: "Cancel" },
  ],
  accepted: [
    { status: "preparing", label: "Preparing" },
    { status: "cancelled", label: "Cancel" },
  ],
  preparing: [
    { status: "ready", label: "Ready" },
    { status: "cancelled", label: "Cancel" },
  ],
  ready: [{ status: "completed", label: "Complete" }],
};

export default function OrdersPanel({ projectId }: { projectId: string }) {
  const [orders, setOrders] = useState<Order[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const res = await fetch(`/api/projects/${projectId}/orders`);
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "Could not load orders");
      return;
    }
    setOrders(data.orders || []);
    setLocations(data.locations || []);
    setError(null);
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [projectId]);

  const visible = useMemo(() => {
    if (filter === "all") return orders;
    return orders.filter((o) => o.location_id === filter);
  }, [orders, filter]);

  const live = visible.filter((o) =>
    ["new", "accepted", "preparing", "ready"].includes(o.status),
  );

  async function setStatus(orderId: string, status: string) {
    setBusy(orderId);
    try {
      const res = await fetch(`/api/projects/${projectId}/orders/${orderId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update order");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update order");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-[family-name:var(--font-display)] text-2xl">
            Orders
          </h2>
          <p className="mt-1 text-sm text-muted">
            {live.length} live · paid orders only
          </p>
        </div>
        {locations.length > 1 ? (
          <label className="text-sm">
            Location
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="ml-2 rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
            >
              <option value="all">All locations</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}

      <ul className="mt-4 space-y-3">
        {visible.length === 0 ? (
          <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
            No paid orders yet. They appear here after Stripe confirms payment.
          </li>
        ) : (
          visible.map((order) => (
            <li
              key={order.id}
              className="rounded-2xl border border-line bg-panel/50 px-5 py-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-medium">
                    #{order.order_number}
                    {order.customer_name ? ` · ${order.customer_name}` : ""}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {order.fulfillment.replace("_", " ")}
                    {order.location_name ? ` · ${order.location_name}` : ""}
                    {order.customer_phone ? ` · ${order.customer_phone}` : ""}
                  </p>
                  <p className="mt-1 text-xs uppercase tracking-wide text-accent">
                    {order.status}
                  </p>
                </div>
                <p className="font-medium">{formatCents(order.total_cents)}</p>
              </div>
              <ul className="mt-3 space-y-1 text-sm">
                {order.items.map((item, i) => (
                  <li key={`${order.id}-${i}`}>
                    {item.quantity} × {item.name}
                    {item.modifiers?.length
                      ? ` (${item.modifiers.map((m) => m.label).filter(Boolean).join(", ")})`
                      : ""}{" "}
                    · {formatCents(item.unit_price_cents * item.quantity)}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted">
                Subtotal {formatCents(order.subtotal_cents)}
                {order.tax_cents
                  ? ` · Tax ${formatCents(order.tax_cents)}`
                  : ""}{" "}
                · Total {formatCents(order.total_cents)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {(NEXT[order.status] || []).map((action) => (
                  <button
                    key={action.status}
                    type="button"
                    disabled={busy === order.id}
                    onClick={() => setStatus(order.id, action.status)}
                    className="rounded-full border border-line px-4 py-1.5 text-sm hover:border-accent disabled:opacity-60"
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </li>
          ))
        )}
      </ul>
    </section>
  );
}
