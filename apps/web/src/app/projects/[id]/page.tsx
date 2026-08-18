import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { INITIAL_BUILD_LABEL } from "@/lib/pricing";
import { isPreviewReady, isSetupUnlocked } from "@/lib/projects/status";
import { displayRestaurantName } from "@/lib/projects/display-name";
import { canonicalPreviewPath } from "@/lib/previews/persist";
import { betaApprovalCountsAsPaid } from "@/lib/beta/config";
import { healBetaApprovedProject } from "@/lib/projects/unlock-setup";
import ProjectWorkspace from "./workspace";

type BuildStatus =
  | "none"
  | "queued"
  | "scraping"
  | "generating"
  | "polishing"
  | "verifying"
  | "done"
  | "failed";

const KNOWN_STATUSES: BuildStatus[] = [
  "queued",
  "scraping",
  "generating",
  "polishing",
  "verifying",
  "done",
  "failed",
];

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ start?: string }>;
}) {
  const { id } = await params;
  const { start } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: me } = await supabase
    .from("profiles")
    .select("is_platform_admin, email")
    .eq("id", user.id)
    .maybeSingle();
  if (me?.is_platform_admin || /yoboidlee/i.test(me?.email || user.email || "")) {
    redirect(`/admin/projects/${id}`);
  }

  const { data: project } = await supabase
    .from("projects")
    .select(
      "id, restaurant_name, source_url, status, niche, setup_unlocked, beta_customer_number, admin_review_notes, owner_id",
    )
    .eq("id", id)
    .maybeSingle();

  if (!project || project.owner_id !== user.id) redirect("/dashboard");

  if (betaApprovalCountsAsPaid()) {
    await healBetaApprovedProject({
      projectId: id,
      ownerId: project.owner_id,
      actorUserId: user.id,
    });
    const { data: refreshed } = await supabase
      .from("projects")
      .select(
        "id, restaurant_name, source_url, status, niche, setup_unlocked, beta_customer_number, admin_review_notes, owner_id",
      )
      .eq("id", id)
      .maybeSingle();
    if (refreshed) Object.assign(project, refreshed);
  }

  const { data: jobs } = await supabase
    .from("jobs")
    .select("id, status, stage, error, created_at")
    .eq("project_id", id)
    .order("created_at", { ascending: false })
    .limit(5);

  const { data: preview } = await supabase
    .from("artifacts")
    .select("public_url")
    .eq("kind", "preview")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: appointment } = await supabase
    .from("appointments")
    .select("id, scheduled_at, status, notes")
    .eq("project_id", id)
    .in("status", ["pending", "scheduled"])
    .order("scheduled_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const { data: deniedMeeting } = await supabase
    .from("appointments")
    .select("notes, scheduled_at")
    .eq("project_id", id)
    .eq("status", "cancelled")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const latestJob = jobs?.[0];
  const initialStatus: BuildStatus =
    latestJob && KNOWN_STATUSES.includes(latestJob.status as BuildStatus)
      ? (latestJob.status as BuildStatus)
      : latestJob
        ? "generating"
        : "none";

  const previewUrl = canonicalPreviewPath(id);
  const initialPreviewReady =
    Boolean(preview?.public_url) || isPreviewReady(project.status);
  const autoStart =
    start === "1" &&
    initialStatus === "none" &&
    ["draft", "changes_requested"].includes(project.status);

  return (
    <main className="mx-auto min-h-screen max-w-4xl px-6 py-10">
      <Link href="/dashboard" className="text-sm text-muted hover:text-accent">
        ← Dashboard
      </Link>
      <h1 className="mt-6 font-[family-name:var(--font-display)] text-4xl">
        {displayRestaurantName(project)}
      </h1>
      <p className="mt-2 text-sm text-muted">{project.source_url}</p>

      <div className="mt-8">
        <ProjectWorkspace
          projectId={id}
          projectStatus={project.status}
          setupUnlocked={isSetupUnlocked(
            project.status,
            project.setup_unlocked,
          )}
          adminNotes={project.admin_review_notes}
          initialStatus={initialStatus}
          initialStage={latestJob?.stage || ""}
          previewUrl={previewUrl}
          initialPreviewReady={initialPreviewReady}
          autoStart={autoStart}
          buildPriceLabel={INITIAL_BUILD_LABEL}
          betaCustomerNumber={project.beta_customer_number}
          hasAppointment={Boolean(appointment)}
          appointmentAt={appointment?.scheduled_at ?? null}
          appointmentStatus={appointment?.status ?? null}
          meetingDeniedNote={
            appointment ? null : deniedMeeting?.notes ?? null
          }
          skipBuildPayment={betaApprovalCountsAsPaid()}
        />
      </div>

      <section className="mt-10">
        <h2 className="font-[family-name:var(--font-display)] text-2xl">
          Build history
        </h2>
        <ul className="mt-4 space-y-3">
          {(jobs ?? []).length === 0 ? (
            <li className="rounded-2xl border border-dashed border-line px-5 py-8 text-sm text-muted">
              No builds yet.
            </li>
          ) : (
            jobs!.map((job) => (
              <li
                key={job.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-panel/50 px-5 py-4"
              >
                <div>
                  <p className="font-medium capitalize">
                    {job.stage || job.status}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {new Date(job.created_at).toLocaleString()}
                  </p>
                  {job.error ? (
                    <p className="mt-1 text-sm text-red-300">{job.error}</p>
                  ) : null}
                </div>
                <span className="text-xs uppercase tracking-wide text-accent">
                  {job.status}
                </span>
              </li>
            ))
          )}
        </ul>
      </section>
    </main>
  );
}
