"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type JobState = {
  projectId: string;
  jobId: string;
  status: string;
  stage: string;
  pct: number;
  previewUrl?: string;
  error?: string;
};

export default function QuickGenerate() {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [job, setJob] = useState<JobState | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const pollStatus = useCallback(
    (projectId: string, jobId: string) => {
      stopPolling();
      pollRef.current = setInterval(async () => {
        try {
          const res = await fetch(`/api/admin/projects/${projectId}/status`);
          if (!res.ok) return;
          const data = await res.json();
          setJob((prev) => ({
            projectId,
            jobId,
            status: data.status,
            stage: data.stage || prev?.stage || "",
            pct: data.pct ?? prev?.pct ?? 5,
            previewUrl: data.previewUrl,
            error: data.error,
          }));
          if (data.status === "done" || data.status === "failed") {
            stopPolling();
            setBusy(false);
          }
        } catch {
          /* network blip — keep polling */
        }
      }, 3000);
    },
    [stopPolling],
  );

  const generate = async () => {
    if (!url.trim()) return;
    setBusy(true);
    setJob(null);
    try {
      const res = await fetch("/api/admin/quick-generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          restaurant_name: name.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Generation failed");
      setJob({
        projectId: data.projectId,
        jobId: data.jobId,
        status: data.jobStatus || "queued",
        stage: "Queued — engine accepted",
        pct: 5,
        previewUrl: data.previewUrl,
      });
      // Immediate first poll so a reused/stuck job surfaces within one tick.
      void fetch(`/api/admin/projects/${data.projectId}/status`)
        .then((r) => r.json())
        .then((first) => {
          if (!first?.status) return;
          setJob((prev) =>
            prev
              ? {
                  ...prev,
                  status: first.status,
                  stage: first.stage || prev.stage,
                  pct: first.pct ?? prev.pct,
                  previewUrl: first.previewUrl,
                  error: first.error,
                }
              : prev,
          );
          if (first.status === "done" || first.status === "failed") {
            setBusy(false);
            return;
          }
          pollStatus(data.projectId, data.jobId);
        })
        .catch(() => pollStatus(data.projectId, data.jobId));
    } catch (e) {
      setJob(null);
      setBusy(false);
      setJob({
        projectId: "",
        jobId: "",
        status: "failed",
        stage: "",
        pct: 0,
        error: e instanceof Error ? e.message : "Failed",
      });
    }
  };

  const isDone = job?.status === "done";
  const isFailed = job?.status === "failed";
  const isRunning = busy && !isDone && !isFailed;

  return (
    <div className="rounded-2xl border border-accent/40 bg-accent/5 p-5">
      <h3 className="text-sm font-medium uppercase tracking-wide">
        Quick generate
      </h3>
      <p className="mt-1 text-xs text-muted">
        Paste a restaurant URL &rarr; get a modernized preview link to send
        them. No customer account needed. Large brochure sites (many menu
        pages) can stay on &ldquo;Reading site&rdquo; for several minutes —
        that is normal. Click Generate again to force a fresh run if it truly
        stalls.
      </p>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.allmenus.com/mi/..."
          className="flex-1 rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
          disabled={isRunning}
        />
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Restaurant name (optional)"
          className="rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent sm:w-56"
          disabled={isRunning}
        />
        <button
          type="button"
          disabled={busy || !url.trim()}
          onClick={generate}
          className="whitespace-nowrap rounded-full bg-accent px-5 py-2 text-sm font-medium text-[#1a1208] disabled:opacity-60"
        >
          {isRunning ? "Building…" : "Generate site"}
        </button>
      </div>

      {/* Progress bar */}
      {isRunning && job && (
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">{job.stage || "Starting…"}</span>
            <span className="tabular-nums text-accent">{job.pct}%</span>
          </div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-accent transition-all duration-700 ease-out"
              style={{ width: `${job.pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Error */}
      {isFailed && (
        <p className="mt-3 text-sm text-red-300">
          {job.error || "Build failed"}
        </p>
      )}

      {/* Done */}
      {isDone && job.previewUrl && (
        <div className="mt-4 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
          <p className="text-sm font-medium text-emerald-300">
            Site ready!
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            <a
              href={job.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="text-accent underline"
            >
              Preview link
            </a>
            <a
              href={`/admin/projects/${job.projectId}`}
              className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent"
            >
              Manage
            </a>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(
                  window.location.origin + job.previewUrl!,
                );
              }}
              className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent"
            >
              Copy link
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
