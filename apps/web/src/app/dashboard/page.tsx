import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { formatCents, ORDER_PLATFORM_FEE_BPS } from "@/lib/pricing";
import { can, ROLE_LABEL, type ProjectRole } from "@/lib/permissions";

type OrderRow = {
  id: string;
  order_number: number;
  customer_name: string | null;
  fulfillment: string;
  status: string;
  total_cents: number;
  placed_at: string;
};

const ACTIVE_STATUSES = ["new", "accepted", "preparing", "ready"];

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const admin = await isPlatformAdmin(user.id);
  if (admin) redirect("/admin");

  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name, onboarding_step, plan_tier, is_platform_admin")
    .eq("id", user.id)
    .maybeSingle();

  const { data: projects } = await supabase
    .from("projects")
    .select("id, restaurant_name, source_url, status, owner_id")
    .order("created_at", { ascending: false });

  const project = projects?.[0] ?? null;

  let role: ProjectRole | null = null;
  if (project) {
    if (project.owner_id === user.id) {
      role = "owner";
    } else {
      const { data: membership } = await supabase
        .from("team_members")
        .select("role")
        .eq("project_id", project.id)
        .eq("member_id", user.id)
        .eq("status", "active")
        .maybeSingle();
      role = (membership?.role as ProjectRole) ?? null;
    }
  }

  const setupComplete =
    Boolean(project) && (profile?.onboarding_step ?? "account") === "done";

  let orders: OrderRow[] = [];
  if (project) {
    const { data } = await supabase
      .from("orders")
      .select(
        "id, order_number, customer_name, fulfillment, status, total_cents, placed_at",
      )
      .eq("project_id", project.id)
      .order("placed_at", { ascending: false })
      .limit(10);
    orders = (data as OrderRow[]) ?? [];
  }

  const liveOrders = orders.filter((o) => ACTIVE_STATUSES.includes(o.status));
  const grossCents = orders.reduce((sum, o) => sum + (o.total_cents || 0), 0);
  const feePct = ORDER_PLATFORM_FEE_BPS / 100;
  const netCents = Math.round(grossCents * (1 - feePct / 100));

  return (
    <main className="mx-auto min-h-screen max-w-5xl px-6 py-10">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <p className="font-[family-name:var(--font-display)] text-3xl">Tablr</p>
          <p className="mt-1 text-sm text-muted">
            {profile?.display_name || user.email}
            {role ? ` · ${ROLE_LABEL[role]}` : ""}
            {profile?.is_platform_admin ? " · Admin" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {profile?.is_platform_admin ? (
            <Link
              href="/admin"
              className="rounded-full border border-accent/50 px-4 py-2 text-sm text-accent hover:border-accent"
            >
              Admin
            </Link>
          ) : null}
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
            >
              Sign out
            </button>
          </form>
        </div>
      </header>

      {!setupComplete ? (
        <section className="mt-8 rounded-2xl border border-accent/40 bg-accent/10 p-6">
          <p className="text-xs uppercase tracking-[0.18em] text-accent">
            Finish setup
          </p>
          <h1 className="mt-2 font-[family-name:var(--font-display)] text-3xl">
            {project
              ? "Let's get your site live"
              : "Let's modernize your site"}
          </h1>
          <p className="mt-3 text-sm text-muted">
            {project
              ? "Review your preview and request a meeting. Stripe and GitHub unlock after Tablr confirms."
              : "Paste your current website and we'll build the modern version in minutes."}
          </p>
          <Link
            href="/onboarding"
            className="mt-5 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208]"
          >
            Continue setup
          </Link>
        </section>
      ) : null}

      {can(role, "view_orders") ? (
        <section className="mt-10 grid gap-4 md:grid-cols-3">
          <div className="rounded-2xl border border-line bg-panel/70 p-5">
            <p className="text-xs uppercase tracking-[0.18em] text-muted">
              Live orders
            </p>
            <p className="mt-3 font-[family-name:var(--font-display)] text-3xl">
              {liveOrders.length}
            </p>
            <p className="mt-2 text-sm text-muted">Waiting on the kitchen</p>
          </div>
          {can(role, "view_revenue") ? (
            <>
              <div className="rounded-2xl border border-line bg-panel/70 p-5">
                <p className="text-xs uppercase tracking-[0.18em] text-muted">
                  Recent sales
                </p>
                <p className="mt-3 font-[family-name:var(--font-display)] text-3xl">
                  {formatCents(grossCents)}
                </p>
                <p className="mt-2 text-sm text-muted">Last 10 orders</p>
              </div>
              <div className="rounded-2xl border border-line bg-panel/70 p-5">
                <p className="text-xs uppercase tracking-[0.18em] text-muted">
                  Your payout
                </p>
                <p className="mt-3 font-[family-name:var(--font-display)] text-3xl">
                  {formatCents(netCents)}
                </p>
                <p className="mt-2 text-sm text-muted">
                  After the {feePct}% Tablr fee
                </p>
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      <section className="mt-10">
        <div className="flex items-center justify-between">
          <h2 className="font-[family-name:var(--font-display)] text-2xl">
            Your restaurant
          </h2>
          {can(role, "manage_site") && project ? (
            <Link
              href={`/projects/${project.id}`}
              className="text-sm text-accent"
            >
              Open site
            </Link>
          ) : null}
        </div>
        {project ? (
          <div className="mt-4 rounded-2xl border border-line bg-panel/50 px-5 py-4">
            <p className="font-medium">
              {project.restaurant_name || "Your restaurant"}
            </p>
            <p className="mt-1 truncate text-sm text-muted">
              {project.source_url}
            </p>
            <p className="mt-2 text-xs uppercase tracking-wide text-accent">
              {project.status}
            </p>
          </div>
        ) : (
          <div className="mt-4 rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
            No site yet. Start setup and paste your current website address.
          </div>
        )}
      </section>

      {can(role, "view_orders") ? (
        <section className="mt-10">
          <h2 className="font-[family-name:var(--font-display)] text-2xl">
            Orders
          </h2>
          <ul className="mt-4 space-y-3">
            {orders.length === 0 ? (
              <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
                No orders yet. They&apos;ll appear here the moment a guest checks
                out on your site.
              </li>
            ) : (
              orders.map((order) => (
                <li
                  key={order.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/50 px-5 py-4"
                >
                  <div>
                    <p className="font-medium">
                      #{order.order_number}{" "}
                      {order.customer_name ? `· ${order.customer_name}` : ""}
                    </p>
                    <p className="mt-1 text-sm text-muted">
                      {order.fulfillment.replace("_", " ")} ·{" "}
                      {new Date(order.placed_at).toLocaleString()}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-medium">
                      {formatCents(order.total_cents)}
                    </p>
                    <p className="mt-1 text-xs uppercase tracking-wide text-accent">
                      {order.status}
                    </p>
                  </div>
                </li>
              ))
            )}
          </ul>
        </section>
      ) : null}

      {can(role, "manage_team") && project ? (
        <section className="mt-10 border-t border-line pt-8">
          <div className="flex items-center justify-between">
            <h2 className="font-[family-name:var(--font-display)] text-2xl">
              Your team
            </h2>
            <Link href="/team" className="text-sm text-accent">
              Manage access
            </Link>
          </div>
          <p className="mt-3 text-sm text-muted">
            Create a one-time invite link and send it however you like. Managers
            see orders, analytics, and the site. Staff only see the order queue —
            never revenue or billing.
          </p>
        </section>
      ) : null}
    </main>
  );
}
