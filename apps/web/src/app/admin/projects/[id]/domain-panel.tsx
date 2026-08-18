"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function AdminDomainPanel({
  projectId,
  domain,
  registrar,
  dnsProvider,
  verificationStatus,
  sslStatus,
  targetStatus,
  lastVerificationAt,
  lastVerificationError,
  records,
}: {
  projectId: string;
  domain: string | null;
  registrar: string | null;
  dnsProvider: string | null;
  verificationStatus: string;
  sslStatus: string;
  targetStatus: string | null;
  lastVerificationAt: string | null;
  lastVerificationError: string | null;
  records: { type: string; name: string; value: string }[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function verify() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/projects/${projectId}/domain`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      setMessage(data.message || "Verification finished.");
      router.refresh();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {domain ? (
        <>
          <p className="text-sm">
            <span className="text-muted">Domain</span> {domain}
          </p>
          <p className="text-sm">
            <span className="text-muted">Registrar</span> {registrar || "Unknown"}
          </p>
          <p className="text-sm">
            <span className="text-muted">DNS</span> {dnsProvider || "Unknown"}
          </p>
          <p className="text-sm">
            <span className="text-muted">Verification</span> {verificationStatus}
          </p>
          <p className="text-sm">
            <span className="text-muted">HTTPS</span> {sslStatus}
          </p>
          <p className="text-sm">
            <span className="text-muted">Target</span> {targetStatus || "—"}
          </p>
          {lastVerificationAt ? (
            <p className="text-xs text-muted">
              Last check {new Date(lastVerificationAt).toLocaleString()}
            </p>
          ) : null}
          {lastVerificationError ? (
            <p className="text-sm text-red-300">{lastVerificationError}</p>
          ) : null}
          {records.length ? (
            <ul className="space-y-1 text-xs text-muted">
              {records.map((r, i) => (
                <li key={i} className="break-all">
                  {r.type} {r.name} → {r.value}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted">
          No domain yet. The restaurant adds it in finish setup after you
          approve the site.
        </p>
      )}
      {domain ? (
        <button
          type="button"
          disabled={busy}
          onClick={verify}
          className="rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
        >
          {busy ? "Checking DNS…" : "Verify domain"}
        </button>
      ) : null}
      {message ? <p className="text-sm text-muted">{message}</p> : null}
    </div>
  );
}
