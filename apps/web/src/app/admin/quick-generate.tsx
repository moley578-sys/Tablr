"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function QuickGenerate() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    previewUrl?: string;
    adminUrl?: string;
    error?: string;
  } | null>(null);

  const generate = async () => {
    if (!url.trim()) return;
    setBusy(true);
    setResult(null);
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
      setResult({
        previewUrl: data.previewUrl,
        adminUrl: data.adminUrl,
      });
      router.refresh();
    } catch (e) {
      setResult({ error: e instanceof Error ? e.message : "Failed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-accent/40 bg-accent/5 p-5">
      <h3 className="text-sm font-medium uppercase tracking-wide">
        Quick generate
      </h3>
      <p className="mt-1 text-xs text-muted">
        Paste a restaurant URL → get a modernized preview link to send them.
        No customer account needed.
      </p>
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <input
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.allmenus.com/mi/..."
          className="flex-1 rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent"
        />
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Restaurant name (optional)"
          className="rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent sm:w-56"
        />
        <button
          type="button"
          disabled={busy || !url.trim()}
          onClick={generate}
          className="whitespace-nowrap rounded-full bg-accent px-5 py-2 text-sm font-medium text-[#1a1208] disabled:opacity-60"
        >
          {busy ? "Generating…" : "Generate site"}
        </button>
      </div>
      {result?.error && (
        <p className="mt-2 text-sm text-red-300">{result.error}</p>
      )}
      {result?.previewUrl && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-emerald-300">Build started →</span>
          <a
            href={result.previewUrl}
            target="_blank"
            rel="noreferrer"
            className="text-accent underline"
          >
            Preview link
          </a>
          <a
            href={result.adminUrl}
            className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent"
          >
            Manage
          </a>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(result.previewUrl!);
            }}
            className="rounded-full border border-line px-3 py-1 text-xs hover:border-accent"
          >
            Copy link
          </button>
        </div>
      )}
    </div>
  );
}
