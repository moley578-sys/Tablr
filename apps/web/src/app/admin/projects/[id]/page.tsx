import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { readJobStatus } from "@/lib/engine/jobs";
import {
  displayRestaurantName,
  friendlyStatusCopy,
  isBlankRestaurantName,
  readBrandNameForJob,
} from "@/lib/projects/display-name";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentDomain, toPublic } from "@/lib/domains/service";
import { BETA_TIMEZONE, betaApprovalCountsAsPaid } from "@/lib/beta/config";
import { buildPriceForProject } from "@/lib/pricing";
import { healBetaApprovedProject } from "@/lib/projects/unlock-setup";
import { canonicalPreviewPath, canonicalPreviewUrl } from "@/lib/previews/persist";
import { isLocalPublicOrigin, publicSiteUrl, vercelSiteHost, vercelSiteName } from "@/lib/site-url";
import AdminProjectActions from "./actions";
import AdminDomainPanel from "./domain-panel";
import AdminPreviewControls from "./preview-controls";
import RegenerateSiteButton from "@/app/admin/regenerate-button";

export default async function AdminProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await isPlatformAdmin(user.id))) redirect("/dashboard");

  const { data: project } = await supabase
    .from("projects")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (!project) redirect("/admin");

  if (betaApprovalCountsAsPaid() && user) {
    await healBetaApprovedProject({
      projectId: id,
      ownerId: project.owner_id,
      actorUserId: user.id,
    });
    const { data: refreshed } = await supabase
      .from("projects")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (refreshed) Object.assign(project, refreshed);
  }

  const { data: owner } = await supabase
    .from("profiles")
    .select("id, email, display_name")
    .eq("id", project.owner_id)
    .maybeSingle();

  const { data: jobs } = await supabase
    .from("jobs")
    .select("id, status, stage, error, created_at, finished_at")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  const latestJob = jobs?.[0];
  const engineStatus = latestJob ? readJobStatus(latestJob.id) : null;

  let restaurantName = displayRestaurantName(project, "This restaurant");
  if (isBlankRestaurantName(project.restaurant_name) && latestJob?.id) {
    const fromBrand = readBrandNameForJob(latestJob.id);
    if (fromBrand) {
      restaurantName = fromBrand;
      await createAdminClient()
        .from("projects")
        .update({ restaurant_name: fromBrand })
        .eq("id", id);
    }
  }

  const domainPublic = toPublic(await getCurrentDomain(id));

  const { data: purchase } = await supabase
    .from("build_purchases")
    .select("*")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: appointment } = await supabase
    .from("appointments")
    .select("*")
    .eq("project_id", id)
    .in("status", ["pending", "scheduled"])
    .order("scheduled_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const previewUrl = canonicalPreviewUrl(id);
  const previewPath = canonicalPreviewPath(id);
  const siteUrl = publicSiteUrl();
  const vercelHost = vercelSiteHost();
  const vercelName = vercelSiteName();
  const localOrigin = isLocalPublicOrigin();
  const previewStatus =
    project.preview_status === "archived" ? "archived" : "active";
  const paymentStatus = project.setup_unlocked
    ? "Unlocked"
    : purchase?.payment_verified_at || purchase?.status === "paid"
      ? "Paid"
      : purchase
        ? purchase.status
        : "Unpaid";
  const appointmentStatus = appointment
    ? appointment.status === "pending"
      ? "Awaiting confirmation"
      : appointment.status
    : "None";

  return (
    <main className="mx-auto min-h-screen max-w-6xl px-6 py-10">
      <Link href="/admin" className="text-sm text-muted hover:text-accent">
        ← Command center
      </Link>
      <h1 className="mt-4 font-[family-name:var(--font-display)] text-4xl">
        {restaurantName}
      </h1>
      <p className="mt-2 text-sm text-muted">{friendlyStatusCopy(project.status)}</p>
      <p className="mt-1 text-sm text-muted">
        Original site:{" "}
        <a
          href={project.source_url}
          target="_blank"
          rel="noreferrer"
          className="text-accent"
        >
          {project.source_url}
        </a>
      </p>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-line bg-panel/60 p-5">
          <h2 className="font-medium">Customer</h2>
          <p className="mt-2 text-sm">{owner?.display_name || "—"}</p>
          <p className="text-sm text-muted">{owner?.email}</p>
          <h2 className="mt-6 font-medium">Original site</h2>
          <a
            href={project.source_url}
            target="_blank"
            rel="noreferrer"
            className="mt-1 block text-sm text-accent"
          >
            {project.source_url}
          </a>
          {appointment ? (
            <>
              <h2 className="mt-6 font-medium">Meeting</h2>
              <p className="mt-1 text-sm">
                {new Intl.DateTimeFormat("en-US", {
                  timeZone: BETA_TIMEZONE,
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  hour12: true,
                }).format(new Date(appointment.scheduled_at))}
              </p>
              <p className="text-xs uppercase tracking-wide text-accent">
                {appointment.status === "pending"
                  ? "Waiting for your confirmation"
                  : "Time confirmed"}
              </p>
            </>
          ) : null}
          {purchase ? (
            <>
              <h2 className="mt-6 font-medium">Payment</h2>
              <p className="mt-1 text-sm">
                ${(purchase.amount_cents / 100).toFixed(0)} · {purchase.status} ·{" "}
                {purchase.payment_method}
              </p>
              {purchase.payment_verified_at ? (
                <p className="text-xs text-muted">
                  Verified {new Date(purchase.payment_verified_at).toLocaleString()}
                </p>
              ) : null}
              {project.beta_customer_number ? (
                <p className="text-sm text-emerald-300">
                  Beta customer #{project.beta_customer_number}
                </p>
              ) : null}
            </>
          ) : null}
          {project.github_repository_url ? (
            <>
              <h2 className="mt-6 font-medium">GitHub</h2>
              <a
                href={project.github_repository_url}
                target="_blank"
                rel="noreferrer"
                className="mt-1 block text-sm text-accent"
              >
                {project.github_repository_url}
              </a>
            </>
          ) : null}
          <h2 className="mt-6 font-medium">Domain</h2>
          <div className="mt-2">
            <AdminDomainPanel
              projectId={id}
              domain={domainPublic.domain}
              registrar={domainPublic.registrarLabel}
              dnsProvider={domainPublic.dnsProviderLabel}
              verificationStatus={domainPublic.verificationStatus}
              sslStatus={domainPublic.sslStatus}
              targetStatus={domainPublic.targetStatus}
              lastVerificationAt={domainPublic.lastVerificationAt}
              lastVerificationError={domainPublic.lastVerificationError}
              records={domainPublic.records}
            />
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-panel/60 p-5">
          <h2 className="font-medium">Admin actions</h2>
          <div className="mt-4">
            <AdminProjectActions
              projectId={id}
              status={project.status}
              hasPurchase={Boolean(purchase)}
              meetingStatus={appointment?.status ?? null}
              skipBuildPayment={betaApprovalCountsAsPaid()}
              buildPriceLabel={buildPriceForProject({
                restaurantName: restaurantName,
                sourceUrl: project.source_url,
              }).label}
            />
          </div>
        </section>
      </div>

      <section className="mt-8 rounded-2xl border border-line bg-panel/60 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="font-medium">Generated preview</h2>
            <p className="mt-2 text-sm text-muted">
              Outreach link stays available until you archive it. Regenerating
              updates the site at the same URL.
            </p>
            {localOrigin ? (
              <p className="mt-2 text-xs text-amber-200">
                Copy Preview Link currently uses this machine&apos;s origin.
                Set NEXT_PUBLIC_APP_URL to the deployed Tablr HTTPS origin
                before sending links to businesses.
              </p>
            ) : null}
          </div>
          <span
            className={`rounded-full px-3 py-1 text-xs uppercase tracking-wide ${
              previewStatus === "archived"
                ? "border border-line text-muted"
                : "bg-emerald-500/15 text-emerald-300"
            }`}
          >
            {previewStatus === "archived" ? "Archived" : "Active"}
          </span>
        </div>
        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Business
            </dt>
            <dd>{restaurantName}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Customer status
            </dt>
            <dd>{friendlyStatusCopy(project.status)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Project ID
            </dt>
            <dd className="break-all">{id}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Original website
            </dt>
            <dd className="break-all">
              <a href={project.source_url} target="_blank" rel="noreferrer" className="text-accent">
                {project.source_url}
              </a>
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Vercel site
            </dt>
            <dd className="break-all">
              {vercelName || vercelHost || "Not set"}
              {vercelHost && vercelName && vercelName !== vercelHost ? (
                <span className="mt-1 block text-xs text-muted">{vercelHost}</span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Public Preview URL
            </dt>
            <dd className="break-all text-accent">{previewUrl}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Main Tablr website
            </dt>
            <dd className="break-all text-accent">{siteUrl}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Appointment
            </dt>
            <dd>{appointmentStatus}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Date generated
            </dt>
            <dd>
              {project.preview_generated_at
                ? new Intl.DateTimeFormat("en-US", {
                    timeZone: BETA_TIMEZONE,
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(new Date(project.preview_generated_at))
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Last regenerated
            </dt>
            <dd>
              {project.preview_regenerated_at
                ? new Intl.DateTimeFormat("en-US", {
                    timeZone: BETA_TIMEZONE,
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  }).format(new Date(project.preview_regenerated_at))
                : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">
              Payment
            </dt>
            <dd>{paymentStatus}</dd>
          </div>
        </dl>
        <AdminPreviewControls
          projectId={id}
          previewUrl={previewUrl}
          previewPath={previewPath}
          siteUrl={siteUrl}
          previewStatus={previewStatus}
        />
        <div className="mt-3">
          <RegenerateSiteButton
            projectId={id}
            restaurantName={restaurantName}
          />
        </div>
        <div className="mt-4 overflow-hidden rounded-xl border border-line">
          <iframe
            src={previewPath}
            title="Admin preview"
            className="h-[700px] w-full bg-white"
          />
        </div>
      </section>

      <section className="mt-8">
        <h2 className="font-medium">Engine status</h2>
        <p className="mt-2 text-sm text-muted">
          Job: {latestJob?.status || "none"}
          {engineStatus?.stage ? ` · ${engineStatus.stage}` : ""}
        </p>
        {latestJob?.error || engineStatus?.error ? (
          <p className="mt-1 text-sm text-red-300">
            {latestJob?.error || engineStatus?.error}
          </p>
        ) : null}
        <ul className="mt-4 space-y-2">
          {(jobs ?? []).map((job) => (
            <li key={job.id} className="text-sm text-muted">
              {new Date(job.created_at).toLocaleString()} — {job.status}
              {job.stage ? ` (${job.stage})` : ""}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
