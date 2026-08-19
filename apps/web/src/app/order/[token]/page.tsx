import { formatCents } from "@/lib/pricing";
import {
  fulfillStripeSession,
  getOrderByToken,
  markCheckoutAbandoned,
} from "@/lib/orders/fulfill";

export default async function OrderStatusPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ session_id?: string; cancelled?: string }>;
}) {
  const { token } = await params;
  const query = await searchParams;
  if (query.cancelled === "1") {
    await markCheckoutAbandoned(token);
  }
  if (query.session_id) {
    try {
      await fulfillStripeSession({ sessionId: query.session_id, token });
    } catch {
      // Render whatever state we have.
    }
  }
  const order = await getOrderByToken(token);
  if (!order) {
    return (
      <main className="mx-auto min-h-screen max-w-lg px-6 py-16">
        <p className="font-[family-name:var(--font-display)] text-3xl">Tablr</p>
        <h1 className="mt-6 text-2xl font-medium">Order not found</h1>
        <p className="mt-3 text-sm text-muted">
          This confirmation link is invalid or has expired.
        </p>
      </main>
    );
  }

  const paid = order.paymentStatus === "paid";
  const cancelled =
    query.cancelled === "1" ||
    order.paymentStatus === "cancelled" ||
    order.paymentStatus === "expired";

  return (
    <main className="mx-auto min-h-screen max-w-lg px-6 py-16">
      <p className="text-sm text-muted">{order.restaurantName}</p>
      <h1 className="mt-2 font-[family-name:var(--font-display)] text-4xl">
        {paid
          ? `Order #${order.orderNumber}`
          : cancelled
            ? "Checkout cancelled"
            : "Waiting for payment"}
      </h1>
      <p className="mt-3 text-sm text-muted">
        {paid
          ? `Status: ${order.status.replace("_", " ")}`
          : cancelled
            ? "No charge was made. You can return to the menu and try again."
            : "If you already paid, this page updates when Stripe confirms the payment."}
      </p>

      {order.locationName ? (
        <p className="mt-4 text-sm">
          Pickup: {order.locationName}
          {order.locationAddress ? ` — ${order.locationAddress}` : ""}
        </p>
      ) : null}

      <ul className="mt-8 space-y-3">
        {order.items.map((item, i) => (
          <li
            key={`${item.name}-${i}`}
            className="rounded-2xl border border-line bg-panel/60 px-4 py-3"
          >
            <p className="font-medium">
              {item.quantity} × {item.name}
            </p>
            {item.modifiers.length ? (
              <p className="mt-1 text-sm text-muted">
                {item.modifiers.map((m) => m.label).filter(Boolean).join(", ")}
              </p>
            ) : null}
            <p className="mt-1 text-sm text-muted">
              {formatCents(item.unitPriceCents * item.quantity)}
            </p>
          </li>
        ))}
      </ul>

      <div className="mt-6 space-y-1 text-sm">
        <p className="flex justify-between">
          <span className="text-muted">Subtotal</span>
          <span>{formatCents(order.subtotalCents)}</span>
        </p>
        {order.taxCents > 0 ? (
          <p className="flex justify-between">
            <span className="text-muted">Tax</span>
            <span>{formatCents(order.taxCents)}</span>
          </p>
        ) : null}
        <p className="flex justify-between text-base font-medium">
          <span>Total</span>
          <span>{formatCents(order.totalCents)}</span>
        </p>
      </div>

      {paid ? (
        <p className="mt-8 text-sm text-muted">
          Keep this page. Kitchen status updates here as the restaurant works
          your order.
        </p>
      ) : null}

      {paid ? <OrderPoll token={token} /> : null}
    </main>
  );
}

function OrderPoll({ token }: { token: string }) {
  return (
    <script
      dangerouslySetInnerHTML={{
        __html: `setInterval(function(){fetch("/api/orders/${token}").then(function(r){return r.json()}).then(function(d){if(!d||!d.status)return;var el=document.querySelector("h1+p");if(el&&d.paymentStatus==="paid"){el.textContent="Status: "+String(d.status).replace("_"," ");}}).catch(function(){})},5000);`,
      }}
    />
  );
}
