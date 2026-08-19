"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ScheduleAppointment from "./schedule";
import SetupPanel from "./setup-panel";
import { BETA_TIMEZONE } from "@/lib/beta/config";

type BuildStatus =
  | "none"
  | "queued"
  | "scraping"
  | "generating"
  | "polishing"
  | "verifying"
  | "done"
  | "failed";

const STAGE_PCT: Record<string, number> = {
  queued: 8,
  scraping: 25,
  generating: 60,
  polishing: 88,
  verifying: 94,
};

const IN_PROGRESS: BuildStatus[] = [
  "queued",
  "scraping",
  "generating",
  "polishing",
  "verifying",
];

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

export default function ProjectWorkspace({
  projectId,
  projectStatus,
  setupUnlocked,
  adminNotes,
  initialStatus,
  initialStage,
  previewUrl,
  initialPreviewReady,
  autoStart,
  buildPriceLabel,
  vercelSiteHost,
  vercelSiteName,
  hasAppointment: hasAppointmentInitial,
  appointmentAt: appointmentAtInitial,
  appointmentStatus: appointmentStatusInitial,
  meetingDeniedNote,
  skipBuildPayment,
}: {
  projectId: string;
  projectStatus: string;
  setupUnlocked: boolean;
  adminNotes: string | null;
  initialStatus: BuildStatus;
  initialStage: string;
  previewUrl: string;
  initialPreviewReady: boolean;
  autoStart: boolean;
  buildPriceLabel: string;
  vercelSiteHost: string | null;
  vercelSiteName: string | null;
  hasAppointment: boolean;
  appointmentAt: string | null;
  appointmentStatus: string | null;
  meetingDeniedNote: string | null;
  skipBuildPayment: boolean;
}) {
  const [status, setStatus] = useState<BuildStatus>(initialStatus);
  const [stage, setStage] = useState(initialStage);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(
    initialPreviewReady || initialStatus === "done" ? previewUrl : null,
  );
  const [hasAppointment, setHasAppointment] = useState(hasAppointmentInitial);
  const [appointmentAt, setAppointmentAt] = useState(appointmentAtInitial);
  const [busy, setBusy] = useState(false);
  const [cashInstructions, setCashInstructions] = useState<string | null>(null);
  const [meetingSent, setMeetingSent] = useState(false);
  const [previewBroken, setPreviewBroken] = useState(false);
  const startedRef = useRef(false);

  const inProgress = IN_PROGRESS.includes(status);

  const previewReady =
    Boolean(preview) || initialPreviewReady || status === "done";

  const showMeetingPicker =
    previewReady &&
    !hasAppointment &&
    !meetingSent &&
    !setupUnlocked &&
    !["rejected", "setup", "live", "deployed", "payment_verified", "paid"].includes(
      projectStatus,
    );

  const showApprovedPay =
    !skipBuildPayment && projectStatus === "approved" && !setupUnlocked;

  const showCashPayment =
    !skipBuildPayment &&
    ["payment_pending", "awaiting_payment"].includes(projectStatus) &&
    hasAppointment;

  const showAwaitingAdmin =
    (hasAppointment || meetingSent) &&
    !showApprovedPay &&
    !showCashPayment &&
    !setupUnlocked &&
    !showMeetingPicker;

  const meetingConfirmed = appointmentStatusInitial === "scheduled";
  const showFinishSetup =
    !showApprovedPay &&
    !showCashPayment &&
    (setupUnlocked || meetingConfirmed);

  const startBuild = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/projects/${projectId}/build`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start the build");
      setStatus((data.status as BuildStatus) || "queued");
      setStage("Queued");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the build");
    } finally {
      setBusy(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (autoStart && !startedRef.current && status === "none") {
      startedRef.current = true;
      startBuild();
    }
  }, [autoStart, status, startBuild]);

  useEffect(() => {
    if (!inProgress) return;
    let active = true;
    const tick = async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/status`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!active) return;
        setStatus(data.status as BuildStatus);
        setStage(data.stage || "");
        setPct(typeof data.pct === "number" ? data.pct : null);
        if (data.status === "done") setPreview(data.previewUrl || previewUrl);
        if (data.status === "failed") {
          setError(data.error || "The build failed. Please try again.");
        }
      } catch {
        // keep polling
      }
    };
    tick();
    const iv = setInterval(tick, 1500);
    return () => {
      active = false;
      clearInterval(iv);
    };
  }, [inProgress, projectId, previewUrl]);

  const initiateCashPayment = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/purchase`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start payment");
      setCashInstructions(data.instructions || null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start payment");
    } finally {
      setBusy(false);
    }
  };

  const onMeetingBooked = (at?: string) => {
    setHasAppointment(true);
    setMeetingSent(true);
    if (at) setAppointmentAt(at);
  };

  const progress = pct ?? STAGE_PCT[status] ?? 0;

  return (
    <div className="space-y-8">
      <section className="rounded-2xl border border-line bg-panel/60 p-5">
        <p className="text-xs uppercase tracking-[0.18em] text-muted">
          Your new site
        </p>
        {vercelSiteHost || vercelSiteName ? (
          <p className="mt-2 text-sm text-muted">
            Vercel site{" "}
            <span className="break-all font-medium">
              {vercelSiteName || vercelSiteHost}
            </span>
            {vercelSiteHost && vercelSiteName && vercelSiteName !== vercelSiteHost
              ? ` · ${vercelSiteHost}`
              : ""}
          </p>
        ) : null}

        {status === "none" && !setupUnlocked && (
          <div className="mt-4">
            <p className="text-sm text-muted">
              Ready when you are. We&apos;ll read your current site and rebuild it
              modern and mobile-first.
            </p>
            <button
              onClick={startBuild}
              disabled={busy}
              className="mt-4 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              {busy ? "Starting…" : "Build my site"}
            </button>
          </div>
        )}

        {inProgress && (
          <div className="mt-4">
            <div className="flex items-center justify-between text-sm">
              <span className="font-medium">{stage || "Building your site…"}</span>
              <span className="text-muted">{Math.round(progress)}%</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line">
              <div
                className="h-full rounded-full bg-accent transition-all duration-700"
                style={{ width: `${Math.max(5, Math.min(100, progress))}%` }}
              />
            </div>
            <p className="mt-3 text-sm text-muted">
              This usually takes a couple of minutes. You can leave and come back.
            </p>
          </div>
        )}

        {status === "failed" && (
          <div className="mt-4">
            <p className="text-sm text-red-300">
              {error || "The build failed. Please try again."}
            </p>
            <button
              onClick={startBuild}
              disabled={busy}
              className="mt-4 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              {busy ? "Retrying…" : "Try again"}
            </button>
          </div>
        )}

        {previewReady && !inProgress && status !== "failed" && (
          <div className="mt-4">
            <div className="mb-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
              <strong>Generated preview</strong> — this site has not been launched
              yet. Menus, hours, and copy are from your current website. Nothing is
              live until Tablr approves and you complete setup.
            </div>
            <div className="overflow-hidden rounded-xl border border-line">
              {previewBroken ? (
                <div className="flex h-[280px] items-center justify-center bg-[#140d0a] px-6 text-center text-sm text-muted">
                  Preview is not published yet. Rebuild the site so Tablr can host it.
                </div>
              ) : (
                <iframe
                  src={preview || previewUrl}
                  title="Site preview"
                  className="h-[620px] w-full bg-white"
                  onLoad={(event) => {
                    try {
                      const doc = event.currentTarget.contentDocument;
                      const text = (doc?.body?.innerText || "").trim();
                      if (
                        doc &&
                        text.length < 200 &&
                        /not found|preview not published|preview_failed/i.test(text)
                      ) {
                        setPreviewBroken(true);
                      }
                    } catch {
                      // Cross-origin previews still render in the frame.
                    }
                  }}
                />
              )}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <a
                href={preview || previewUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex rounded-full border border-line px-5 py-2.5 text-sm font-medium hover:border-accent"
              >
                Open full preview
              </a>
              <button
                type="button"
                onClick={startBuild}
                disabled={busy}
                className="inline-flex rounded-full border border-line px-5 py-2.5 text-sm font-medium hover:border-accent disabled:opacity-60"
              >
                {busy ? "Starting…" : "Regenerate site"}
              </button>
            </div>
          </div>
        )}

        {error && status !== "failed" && (
          <p className="mt-3 text-sm text-red-300">{error}</p>
        )}
      </section>

      {showMeetingPicker && (
        <section className="rounded-2xl border border-accent/40 bg-accent/10 p-5">
          <h2 className="font-[family-name:var(--font-display)] text-2xl">
            Request a meeting
          </h2>
          {meetingDeniedNote ? (
            <p className="mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
              {meetingDeniedNote}
            </p>
          ) : null}
          <p className="mt-2 text-sm text-muted">
            Like what you see? Pick a time in the next three days (after 1:00 PM)
            and we&apos;ll walk through your new site together before launch.
          </p>
          <div className="mt-4">
            <ScheduleAppointment
              projectId={projectId}
              onBooked={onMeetingBooked}
            />
          </div>
        </section>
      )}

      {showAwaitingAdmin && (
        <section className="rounded-2xl border border-line bg-panel/60 p-5">
          <h2 className="font-medium">
            {appointmentStatusInitial === "scheduled"
              ? "Meeting confirmed"
              : "Meeting request sent"}
          </h2>
          <p className="mt-2 text-sm text-muted">
            {appointmentAt
              ? appointmentStatusInitial === "scheduled"
                ? `You're booked for ${formatWhen(appointmentAt)}. We'll review your site together.`
                : `You asked for ${formatWhen(appointmentAt)}. Tablr will confirm this time or email you if we need a different slot.`
              : "Your meeting request was sent to the Tablr team."}{" "}
            {meetingConfirmed
              ? skipBuildPayment
                ? "Finish Stripe, GitHub, and your domain below after Tablr approves the site."
                : "Finish Stripe and GitHub below. The cash build fee is still due after Tablr approves the site."
              : skipBuildPayment
                ? `After the meeting is confirmed, you can connect Stripe and GitHub. Domain setup unlocks when Tablr approves the site.`
                : `After the meeting is confirmed, you can connect Stripe and GitHub, then complete the ${buildPriceLabel} cash payment when Tablr approves the site.`}
          </p>
        </section>
      )}

      {showApprovedPay && (
        <section className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5">
          <h2 className="font-medium text-emerald-200">Approved — ready to pay</h2>
          <p className="mt-2 text-sm text-muted">
            Tablr approved your site. Complete the {buildPriceLabel} cash payment
            to unlock domain setup and go live.
          </p>
          <button
            onClick={initiateCashPayment}
            disabled={busy}
            className="mt-4 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
          >
            {busy ? "Processing…" : `Approve & launch — ${buildPriceLabel}`}
          </button>
        </section>
      )}

      {showCashPayment && (
        <section className="rounded-2xl border border-line bg-panel/60 p-5">
          <h2 className="font-medium">Cash payment — {buildPriceLabel}</h2>
          <p className="mt-2 text-sm text-muted">
            {cashInstructions ||
              `Pay ${buildPriceLabel} in cash to your Tablr operator. Setup unlocks once Tablr verifies receipt.`}
          </p>
          <p className="mt-3 text-sm text-muted">
            Payment method: <strong>cash only</strong>.
          </p>
        </section>
      )}

      {projectStatus === "changes_requested" && (
        <section className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-5">
          <h2 className="font-medium">Changes requested</h2>
          <p className="mt-2 text-sm text-muted">
            {adminNotes ||
              "We're updating your preview. You'll be notified when it's ready to review again."}
          </p>
          <button
            onClick={startBuild}
            disabled={busy}
            className="mt-4 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
          >
            {busy ? "Rebuilding…" : "Rebuild preview"}
          </button>
        </section>
      )}

      {projectStatus === "rejected" && (
        <section className="rounded-2xl border border-red-500/30 bg-red-500/10 p-5">
          <h2 className="font-medium text-red-200">Not approved</h2>
          <p className="mt-2 text-sm text-muted">
            {adminNotes || "Contact Tablr if you have questions."}
          </p>
        </section>
      )}

      {showFinishSetup && (
        <SetupPanel
          projectId={projectId}
          showGoLive={setupUnlocked}
        />
      )}
    </div>
  );
}
