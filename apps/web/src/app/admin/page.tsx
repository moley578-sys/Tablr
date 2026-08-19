import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isAdminEmail } from "@/lib/auth/admin-email";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { BETA_CUSTOMER_LIMIT } from "@/lib/pricing";
import { BETA_TIMEZONE, isBetaActive } from "@/lib/beta/config";
import { displayRestaurantName } from "@/lib/projects/display-name";
import { canonicalPreviewPath } from "@/lib/previews/persist";
import { vercelSiteHost, vercelSiteName } from "@/lib/site-url";
import RegenerateSiteButton from "./regenerate-button";
import QuickGenerate from "./quick-generate";

function formatWhen(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: BETA_TIMEZONE,
    weekday: "long",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

function paymentLabel(
  setupUnlocked: boolean | null,
  purchase?: { status: string; payment_verified_at: string | null } | null,
) {
  if (setupUnlocked) return "unlocked";
  if (purchase?.payment_verified_at || purchase?.status === "paid") return "paid";
  if (purchase) return purchase.status;
  return "unpaid";
}

function PreviewSummary({
  projectId,
  previewStatus,
  generatedAt,
  regeneratedAt,
  customerStatus,
  appointmentLabel,
  payment,
  vercelHost,
  vercelName,
}: {
  projectId: string;
  previewStatus?: string | null;
  generatedAt?: string | null;
  regeneratedAt?: string | null;
  customerStatus: string;
  appointmentLabel: string;
  payment: string;
  vercelHost: string | null;
  vercelName: string | null;
}) {
  const archived = previewStatus === "archived";
  return (
    <>
      <p className="mt-1 text-xs text-muted">
        Preview {archived ? "archived" : "active"} · {customerStatus} ·{" "}
        {appointmentLabel} · {payment}
      </p>
      <p className="mt-1 text-xs text-muted">
        {generatedAt ? `Generated ${formatWhen(generatedAt)}` : "Not generated yet"}
        {regeneratedAt ? ` · last regenerated ${formatWhen(regeneratedAt)}` : ""}
      </p>
      {vercelHost || vercelName ? (
        <p className="mt-1 break-all text-xs text-muted">
          Vercel site {vercelName || vercelHost}
          {vercelHost && vercelName && vercelName !== vercelHost ? ` · ${vercelHost}` : ""}
        </p>
      ) : null}
      <p className="mt-1 break-all text-xs text-accent">
        {canonicalPreviewPath(projectId)}
      </p>
    </>
  );
}

const SETUP_STATUSES = new Set([
  "setup",
  "live",
  "deployed",
  "payment_verified",
  "paid",
  ...(isBetaActive() ? ["approved", "payment_pending", "awaiting_payment"] : []),
]);

export default async function AdminPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isPlatformAdmin(user.id))) redirect("/dashboard");

  const { data: initialProjects, error: projectError } = await supabase
    .from("projects")
    .select(
      "id, restaurant_name, source_url, status, owner_id, setup_unlocked, updated_at, preview_status, preview_generated_at, preview_regenerated_at",
    )
    .order("updated_at", { ascending: false });
  let projects: typeof initialProjects | null = initialProjects;
  if (projectError) {
    const fallback = await supabase
      .from("projects")
      .select(
        "id, restaurant_name, source_url, status, owner_id, setup_unlocked, updated_at",
      )
      .order("updated_at", { ascending: false });
    projects = fallback.data as typeof initialProjects;
  }

  const ownerIds = [...new Set((projects ?? []).map((p) => p.owner_id))];
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, email, display_name, is_platform_admin")
    .in("id", ownerIds.length ? ownerIds : ["00000000-0000-0000-0000-000000000000"]);

  const profileMap = new Map((profiles ?? []).map((p) => [p.id, p]));

  const customerProjects = (projects ?? []).filter((p) => {
    const owner = profileMap.get(p.owner_id);
    if (owner?.is_platform_admin || isAdminEmail(owner?.email)) return false;
    return true;
  });

  const { count: verifiedBeta } = await supabase
    .from("build_purchases")
    .select("*", { count: "exact", head: true })
    .eq("status", "paid")
    .eq("beta_customer", true)
    .not("payment_verified_at", "is", null);

  const { data: meetings } = await supabase
    .from("appointments")
    .select("id, project_id, restaurant_name, scheduled_at, status")
    .in("status", ["pending", "scheduled"])
    .order("scheduled_at", { ascending: true });

  const meetingByProject = new Map<
    string,
    { scheduled_at: string; status: string }
  >();
  for (const row of meetings ?? []) {
    if (!meetingByProject.has(row.project_id)) {
      meetingByProject.set(row.project_id, {
        scheduled_at: row.scheduled_at,
        status: row.status,
      });
    }
  }

  const pendingRestaurants = customerProjects.filter((p) => {
    if (p.setup_unlocked || SETUP_STATUSES.has(p.status)) return false;
    return meetingByProject.has(p.id);
  });

  const setupRestaurants = customerProjects.filter(
    (p) => p.setup_unlocked || SETUP_STATUSES.has(p.status),
  );
  const listedIds = new Set([
    ...pendingRestaurants.map((p) => p.id),
    ...setupRestaurants.map((p) => p.id),
  ]);
  const otherRestaurants = customerProjects.filter((p) => !listedIds.has(p.id));

  const projectIds = customerProjects.map((p) => p.id);
  const { data: purchases } = await supabase
    .from("build_purchases")
    .select("project_id, status, payment_verified_at")
    .in(
      "project_id",
      projectIds.length ? projectIds : ["00000000-0000-0000-0000-000000000000"],
    );
  const purchaseByProject = new Map<
    string,
    { status: string; payment_verified_at: string | null }
  >();
  for (const row of purchases ?? []) {
    if (!purchaseByProject.has(row.project_id)) {
      purchaseByProject.set(row.project_id, {
        status: row.status,
        payment_verified_at: row.payment_verified_at,
      });
    }
  }

  const vercelHost = vercelSiteHost();
  const vercelName = vercelSiteName();

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-6 py-10">
      <header className="border-b border-line pb-6">
        <h1 className="font-[family-name:var(--font-display)] text-4xl">
          Command center
        </h1>
        <p className="mt-2 text-sm text-muted">
          Grand Rapids & Wyoming beta · {verifiedBeta ?? 0}/{BETA_CUSTOMER_LIMIT}{" "}
          verified beta customers
        </p>
      </header>

      <section className="mt-8">
        <QuickGenerate />
      </section>

      <section className="mt-10">
        <h2 className="font-[family-name:var(--font-display)] text-3xl">
          Restaurants
        </h2>

        <h3 className="mt-8 text-sm uppercase tracking-[0.18em] text-muted">
          Pending — calendar date
        </h3>
        <ul className="mt-3 space-y-3">
          {pendingRestaurants.length === 0 ? (
            <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
              No restaurants waiting on a meeting time.
            </li>
          ) : (
            pendingRestaurants.map((p) => {
              const meeting = meetingByProject.get(p.id)!;
              const customer = profileMap.get(p.owner_id);
              const purchase = purchaseByProject.get(p.id);
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/10 px-5 py-4"
                >
                  <div>
                    <p className="font-medium">
                      {displayRestaurantName(p, "Restaurant")}
                    </p>
                    <p className="mt-1 text-sm text-muted">
                      {formatWhen(meeting.scheduled_at)}
                      {meeting.status === "pending" ? " · awaiting confirmation" : " · confirmed"}
                    </p>
                    <p className="mt-1 text-xs text-muted">
                      {customer?.email || customer?.display_name}
                    </p>
                    <PreviewSummary
                      projectId={p.id}
                      previewStatus={p.preview_status}
                      generatedAt={p.preview_generated_at}
                      regeneratedAt={p.preview_regenerated_at}
                      customerStatus={p.status}
                      appointmentLabel={
                        meeting.status === "pending"
                          ? "awaiting confirmation"
                          : "confirmed"
                      }
                      payment={paymentLabel(p.setup_unlocked, purchase)}
                      vercelHost={vercelHost}
                      vercelName={vercelName}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={canonicalPreviewPath(p.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
                    >
                      Open Preview
                    </a>
                    <RegenerateSiteButton
                      projectId={p.id}
                      restaurantName={displayRestaurantName(p, "Restaurant")}
                    />
                    <Link
                      href={`/admin/projects/${p.id}`}
                      className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-[#1a1208]"
                    >
                      {meeting.status === "pending" ? "Review time" : "Open"}
                    </Link>
                  </div>
                </li>
              );
            })
          )}
        </ul>

        <h3 className="mt-10 text-sm uppercase tracking-[0.18em] text-muted">
          Fully set up
        </h3>
        <ul className="mt-3 space-y-3">
          {setupRestaurants.length === 0 ? (
            <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
              No restaurants have completed setup yet.
            </li>
          ) : (
            setupRestaurants.map((p) => {
              const customer = profileMap.get(p.owner_id);
              const purchase = purchaseByProject.get(p.id);
              const meeting = meetingByProject.get(p.id);
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/50 px-5 py-4"
                >
                  <div>
                    <p className="font-medium">
                      {displayRestaurantName(p, "Restaurant")}
                    </p>
                    <p className="mt-1 text-sm text-muted">{p.source_url}</p>
                    <p className="mt-1 text-xs text-muted">
                      {customer?.email || customer?.display_name}
                    </p>
                    <PreviewSummary
                      projectId={p.id}
                      previewStatus={p.preview_status}
                      generatedAt={p.preview_generated_at}
                      regeneratedAt={p.preview_regenerated_at}
                      customerStatus={p.status}
                      appointmentLabel={
                        meeting
                          ? meeting.status === "pending"
                            ? "awaiting confirmation"
                            : "confirmed"
                          : "none"
                      }
                      payment={paymentLabel(p.setup_unlocked, purchase)}
                      vercelHost={vercelHost}
                      vercelName={vercelName}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={canonicalPreviewPath(p.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
                    >
                      Open Preview
                    </a>
                    <RegenerateSiteButton
                      projectId={p.id}
                      restaurantName={displayRestaurantName(p, "Restaurant")}
                    />
                    <Link
                      href={`/admin/projects/${p.id}`}
                      className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
                    >
                      Open
                    </Link>
                  </div>
                </li>
              );
            })
          )}
        </ul>

        <h3 className="mt-10 text-sm uppercase tracking-[0.18em] text-muted">
          Outreach previews
        </h3>
        <ul className="mt-3 space-y-3">
          {otherRestaurants.length === 0 ? (
            <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
              No other restaurant previews right now.
            </li>
          ) : (
            otherRestaurants.map((p) => {
              const customer = profileMap.get(p.owner_id);
              const purchase = purchaseByProject.get(p.id);
              const meeting = meetingByProject.get(p.id);
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/50 px-5 py-4"
                >
                  <div>
                    <p className="font-medium">
                      {displayRestaurantName(p, "Restaurant")}
                    </p>
                    <p className="mt-1 text-sm text-muted">{p.source_url}</p>
                    <p className="mt-1 text-xs text-muted">
                      {customer?.email || customer?.display_name}
                    </p>
                    <PreviewSummary
                      projectId={p.id}
                      previewStatus={p.preview_status}
                      generatedAt={p.preview_generated_at}
                      regeneratedAt={p.preview_regenerated_at}
                      customerStatus={p.status}
                      appointmentLabel={
                        meeting
                          ? meeting.status === "pending"
                            ? "awaiting confirmation"
                            : "confirmed"
                          : "none"
                      }
                      payment={paymentLabel(p.setup_unlocked, purchase)}
                      vercelHost={vercelHost}
                      vercelName={vercelName}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={canonicalPreviewPath(p.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
                    >
                      Open Preview
                    </a>
                    <RegenerateSiteButton
                      projectId={p.id}
                      restaurantName={displayRestaurantName(p, "Restaurant")}
                    />
                    <Link
                      href={`/admin/projects/${p.id}`}
                      className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
                    >
                      Open
                    </Link>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </section>
    </main>
  );
}
