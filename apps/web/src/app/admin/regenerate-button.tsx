"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function RegenerateSiteButton({
  projectId,
  restaurantName,
  endpoint,
}: {
  projectId: string;
  restaurantName?: string;
  endpoint?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const url = endpoint || `/api/admin/projects/${projectId}/build`;

  async function regenerate() {
    const who = restaurantName ? ` for ${restaurantName}` : "";
    const ok = window.confirm(
      `Regenerate the site${who}? The preview URL stays the same. The new build replaces the current preview when it finishes.`,
    );
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(url, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start regenerate");
      setMessage("Regenerate started. Refresh in a minute to see the new preview.");
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Could not start regenerate");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        disabled={busy}
        onClick={regenerate}
        className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
      >
        {busy ? "Starting…" : "Regenerate site"}
      </button>
      {message ? <p className="mt-2 text-xs text-muted">{message}</p> : null}
    </div>
  );
}
