import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdminEmail } from "@/lib/auth/admin-email";
import { createClient } from "@/lib/supabase/server";
import { INITIAL_BUILD_LABEL } from "@/lib/pricing";

export default async function OnboardingPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("onboarding_step, is_platform_admin, email")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.is_platform_admin || isAdminEmail(profile?.email || user.email)) {
    redirect("/admin");
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, source_url, restaurant_name, status, setup_unlocked")
    .eq("owner_id", user.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: connections } = await supabase
    .from("owner_connections")
    .select("provider, status");

  const { data: meeting } = project
    ? await supabase
        .from("appointments")
        .select("status")
        .eq("project_id", project.id)
        .in("status", ["pending", "scheduled"])
        .order("scheduled_at", { ascending: true })
        .limit(1)
        .maybeSingle()
    : { data: null };

  const connected = new Set(
    (connections ?? [])
      .filter((c) => c.status === "connected")
      .map((c) => c.provider),
  );
  const meetingConfirmed =
    meeting?.status === "scheduled" || Boolean(project?.setup_unlocked);

  async function startProject(formData: FormData) {
    "use server";
    const raw = String(formData.get("source_url") || "").trim();
    if (!raw) return;
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

    const db = await createClient();
    const {
      data: { user: current },
    } = await db.auth.getUser();
    if (!current) return;

    const { data: created } = await db
      .from("projects")
      .insert({
        owner_id: current.id,
        source_url: url,
        status: "draft",
      })
      .select("id")
      .single();

    await db
      .from("profiles")
      .update({ onboarding_step: "first_project" })
      .eq("id", current.id);

    if (created?.id) {
      // Kick off the autonomous engine immediately and show the live preview.
      redirect(`/projects/${created.id}?start=1`);
    }
    redirect("/dashboard");
  }

  const steps = [
    {
      key: "site",
      title: "Point us at your current site",
      body: "We read your menu, prices, hours, and brand — then rebuild it modern and mobile-first.",
      done: Boolean(project),
    },
    {
      key: "preview",
      title: "Review your new site",
      body: "See the preview and tell us what to change. Nothing goes live until you approve it.",
      done: project
        ? !["draft", "generating"].includes(project.status)
        : false,
    },
    {
      key: "meeting",
      title: "Request a meeting",
      body: "Pick a time to walk through the preview with Tablr. Stripe, GitHub, and domain stay locked until that meeting is confirmed.",
      done: meetingConfirmed,
    },
    {
      key: "stripe",
      title: "Connect Stripe",
      body: "Order payments land in your own Stripe account. You keep 90% of every order.",
      done: connected.has("stripe"),
    },
    {
      key: "github",
      title: "Connect GitHub",
      body: "Your site's code lives in your own repository, so you always own it.",
      done: connected.has("github"),
    },
    {
      key: "launch",
      title: `Approve and launch — ${INITIAL_BUILD_LABEL}`,
      body: "Domain setup unlocks after Tablr verifies payment (or approves during beta).",
      done:
        Boolean(project?.setup_unlocked) ||
        ["live", "deployed"].includes(project?.status || ""),
    },
  ];

  const currentIndex = steps.findIndex((s) => !s.done);

  return (
    <main className="mx-auto min-h-screen max-w-3xl px-6 py-10">
      <Link href="/dashboard" className="text-sm text-muted hover:text-accent">
        ← Dashboard
      </Link>
      <h1 className="mt-6 font-[family-name:var(--font-display)] text-4xl">
        Let&apos;s modernize your site
      </h1>
      <p className="mt-3 text-muted">
        Five short steps. Most restaurants see their new site in minutes.
      </p>

      {project ? (
        <div className="mt-8 rounded-2xl border border-accent/40 bg-accent/10 p-5">
          <p className="text-sm font-medium">Your site build</p>
          <p className="mt-1 text-sm text-muted">
            {project.status === "draft"
              ? "Ready to build. Open it to start and watch the preview."
              : "Open it to see your live preview and finish setup."}
          </p>
          <Link
            href={`/projects/${project.id}${
              project.status === "draft" ? "?start=1" : ""
            }`}
            className="mt-4 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208]"
          >
            {project.status === "draft" ? "Build my site" : "Open my site"}
          </Link>
        </div>
      ) : (
        <form
          action={startProject}
          className="mt-8 rounded-2xl border border-accent/40 bg-accent/10 p-5"
        >
          <label className="block text-sm font-medium" htmlFor="source_url">
            Your current website
          </label>
          <p className="mt-1 text-sm text-muted">
            Paste the address guests use today. An old or outdated site is fine.
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <input
              id="source_url"
              name="source_url"
              required
              placeholder="yourrestaurant.com"
              className="min-w-56 flex-1 rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
            />
            <button
              type="submit"
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208]"
            >
              Build my site
            </button>
          </div>
        </form>
      )}

      <ol className="mt-10 space-y-3">
        {steps.map((step, i) => {
          const isCurrent = i === currentIndex;
          return (
            <li
              key={step.key}
              className={`rounded-2xl border px-5 py-4 ${
                isCurrent
                  ? "border-accent/50 bg-accent/10"
                  : "border-line bg-panel/60"
              }`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-muted">Step {i + 1}</p>
                  <p className="mt-1 font-medium">{step.title}</p>
                  <p className="mt-1 text-sm text-muted">{step.body}</p>
                </div>
                <span
                  className={
                    step.done
                      ? "shrink-0 text-sm text-emerald-300"
                      : isCurrent
                        ? "shrink-0 text-sm text-accent"
                        : "shrink-0 text-sm text-muted"
                  }
                >
                  {step.done ? "Done" : isCurrent ? "Now" : "Next"}
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="mt-8 text-sm text-muted">
        Setup progress: {profile?.onboarding_step ?? "getting started"}
      </p>
    </main>
  );
}
