"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export default function AdminPreviewControls({
  projectId,
  previewUrl,
  previewPath,
  siteUrl,
  previewStatus,
}: {
  projectId: string;
  previewUrl: string;
  previewPath: string;
  siteUrl: string;
  previewStatus: "active" | "archived";
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"preview" | "site" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const copy = async (value: string, which: "preview" | "site") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(which);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setMessage("Could not copy the link.");
    }
  };

  const setStatus = async (action: "archive" | "restore") => {
    if (action === "archive") {
      const ok = window.confirm(
        "Archive this preview? The public outreach link will stop working. Generated files, the project, GitHub, and purchase records stay intact.",
      );
      if (!ok) return;
    } else {
      const ok = window.confirm(
        "Restore this preview? The original preview URL will work again.",
      );
      if (!ok) return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${projectId}/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update preview");
      setMessage(
        action === "archive"
          ? "Preview archived. The public link is no longer available."
          : "Preview restored. The original link works again.",
      );
      router.refresh();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not update preview");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={previewPath}
          target="_blank"
          rel="noreferrer"
          className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-[#1a1208]"
        >
          Open Preview
        </a>
        <button
          type="button"
          onClick={() => copy(previewUrl, "preview")}
          className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
        >
          {copied === "preview" ? "Copied preview link" : "Copy Preview Link"}
        </button>
        <a
          href={siteUrl}
          target="_blank"
          rel="noreferrer"
          className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
        >
          Open Tablr
        </a>
        <button
          type="button"
          onClick={() => copy(siteUrl, "site")}
          className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent"
        >
          {copied === "site" ? "Copied Tablr link" : "Copy Tablr Link"}
        </button>
        {previewStatus === "active" ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => setStatus("archive")}
            className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
          >
            Archive Preview
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => setStatus("restore")}
            className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
          >
            Restore Preview
          </button>
        )}
      </div>
      {message ? <p className="text-sm text-muted">{message}</p> : null}
    </div>
  );
}
