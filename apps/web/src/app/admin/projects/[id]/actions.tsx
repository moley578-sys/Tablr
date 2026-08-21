"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function AdminProjectActions({
  projectId,
  status,
  hasPurchase,
  meetingStatus,
  skipBuildPayment,
  buildPriceLabel = "$250",
}: {
  projectId: string;
  status: string;
  hasPurchase: boolean;
  meetingStatus: string | null;
  skipBuildPayment: boolean;
  buildPriceLabel?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const review = async (action: "approve" | "request_changes" | "reject") => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${projectId}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Review failed");
      if (action === "approve" && skipBuildPayment) {
        setMessage(
          data.betaCustomerNumber
            ? `Approved — beta customer #${data.betaCustomerNumber}. Setup unlocked.`
            : "Approved. Setup is unlocked.",
        );
      } else {
        setMessage(`Project ${action.replace("_", " ")}d.`);
      }
      router.refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Review failed");
    } finally {
      setBusy(false);
    }
  };

  const verifyPayment = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/admin/projects/${projectId}/verify-payment`,
        { method: "POST" },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      setMessage(
        data.betaCustomerNumber
          ? `Payment verified — beta customer #${data.betaCustomerNumber}. Setup unlocked.`
          : "Payment verified. Setup unlocked.",
      );
      router.refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  };

  const syncGithub = async (forceNew = false) => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/github/${projectId}/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ forceNew }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "GitHub sync failed");
      const repo = data.repoUrl ? ` → ${data.repoUrl}` : "";
      setMessage(
        forceNew || data.created
          ? `Deployed ${data.pushed?.length ?? 0} file(s) to a new GitHub repo${repo}`
          : `Synced ${data.pushed?.length ?? 0} file(s) to GitHub${repo}`,
      );
      router.refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "GitHub sync failed");
    } finally {
      setBusy(false);
    }
  };

  const meeting = async (action: "confirm" | "deny") => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${projectId}/meeting`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update meeting");
      setMessage(
        action === "confirm"
          ? "Time confirmed. They've been notified."
          : "Time declined. We asked them to pick another slot.",
      );
      router.refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not update meeting");
    } finally {
      setBusy(false);
    }
  };

  const canReview = ["admin_review", "changes_requested"].includes(status);
  const canVerify =
    !skipBuildPayment &&
    ["payment_pending", "awaiting_payment"].includes(status) &&
    hasPurchase;

  return (
    <div className="space-y-4">
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Notes for the customer (optional)"
        rows={3}
        className="w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
      />

      {meetingStatus === "pending" || status === "appointment_scheduled" ? (
        <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/10 p-4">
          <p className="text-sm font-medium">This meeting time</p>
          <p className="text-sm text-muted">
            Confirm it, or decline and we&apos;ll email them to pick another
            time because this one is inconvenient.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => meeting("confirm")}
              className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              Confirm time
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => meeting("deny")}
              className="rounded-full border border-red-500/50 px-4 py-2 text-sm text-red-300 hover:border-red-400 disabled:opacity-60"
            >
              Time doesn&apos;t work
            </button>
          </div>
        </div>
      ) : null}

      {canReview && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => review("approve")}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-[#1a1208] disabled:opacity-60"
          >
            Approve
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => review("request_changes")}
            className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
          >
            Request changes
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => review("reject")}
            className="rounded-full border border-red-500/50 px-4 py-2 text-sm text-red-300 hover:border-red-400 disabled:opacity-60"
          >
            Reject
          </button>
        </div>
      )}

      {canVerify && (
        <button
          type="button"
          disabled={busy}
          onClick={verifyPayment}
          className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          Verify {buildPriceLabel} cash payment
        </button>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => syncGithub(false)}
          className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
        >
          Sync to GitHub
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => syncGithub(true)}
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-[#1a1208] disabled:opacity-60"
        >
          Deploy generated site to new repo
        </button>
      </div>

      {message ? <p className="text-sm text-muted">{message}</p> : null}
    </div>
  );
}
