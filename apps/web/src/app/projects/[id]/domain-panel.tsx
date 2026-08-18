"use client";

import { useEffect, useState } from "react";
import { PROVIDERS, OTHER_PROVIDER } from "@/lib/domains/providers";

type RecordRow = {
  type: string;
  name: string;
  value: string;
  purpose: string;
};

type DomainState = {
  domain: string | null;
  wwwDomain: string | null;
  registrarLabel: string | null;
  dnsProvider: string | null;
  dnsProviderLabel: string | null;
  verificationStatus: string;
  sslStatus: string;
  message: string;
  records: RecordRow[];
  canAutoConnect: boolean;
  hostingReady: boolean;
  lastVerificationError: string | null;
  nameservers: string[];
};

export default function DomainPanel({ projectId }: { projectId: string }) {
  const [state, setState] = useState<DomainState | null>(null);
  const [domain, setDomain] = useState("");
  const [provider, setProvider] = useState("");
  const [cfToken, setCfToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/projects/${projectId}/domain`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || data.error) return;
        setState(data);
        if (data.domain) setDomain(data.domain);
        if (data.dnsProvider) setProvider(data.dnsProvider);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain,
          dnsProvider: provider || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save domain");
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save domain");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain/verify`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Verification failed");
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setBusy(false);
    }
  }

  async function autoConnect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain/auto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiToken: cfToken }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update DNS");
      setCfToken("");
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update DNS");
    } finally {
      setBusy(false);
    }
  }

  async function goLive() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain/launch`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not go live");
      setState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not go live");
    } finally {
      setBusy(false);
    }
  }

  const connected =
    state?.verificationStatus === "verified" ||
    state?.verificationStatus === "live";

  return (
    <div>
      <p className="text-xs text-muted">Step 3</p>
      <p className="mt-1 font-medium">Connect your domain</p>
      <p className="mt-1 text-sm text-muted">
        Keep the domain where it is registered. Point DNS at Tablr — we never
        take ownership of it. Your current website stays up until you make that
        DNS change.
      </p>

      <form onSubmit={save} className="mt-4 space-y-3">
        <label className="block text-sm" htmlFor="restaurant-domain">
          What domain do you want to use for your restaurant?
        </label>
        <input
          id="restaurant-domain"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
          placeholder="yourrestaurant.com"
          className="w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
          required
        />
        <button
          type="submit"
          disabled={busy || !domain.trim()}
          className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
        >
          {busy ? "Saving…" : state?.domain ? "Update domain" : "Continue"}
        </button>
      </form>

      {state?.domain ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-emerald-300">{state.message}</p>
          {(state.dnsProviderLabel || state.registrarLabel) && (
            <p className="text-sm text-muted">
              {state.dnsProviderLabel
                ? `DNS looks like ${state.dnsProviderLabel}`
                : "We could not tell where DNS is hosted"}
              {state.registrarLabel
                ? ` · registered with ${state.registrarLabel}`
                : ""}
              . You can choose a different provider if that is wrong.
            </p>
          )}

          <label className="block text-sm">
            Where do you edit DNS for this domain?
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="mt-2 w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
            >
              <option value="">{OTHER_PROVIDER.label}</option>
              {PROVIDERS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          {state.canAutoConnect && (provider === "cloudflare" || state.dnsProvider === "cloudflare") ? (
            <form
              onSubmit={autoConnect}
              className="rounded-xl border border-line p-4"
            >
              <p className="text-sm font-medium">Connect automatically</p>
              <p className="mt-1 text-sm text-muted">
                Optional. A Cloudflare API token with Zone.DNS Edit can add the
                records for you. Leave this blank and use manual setup instead.
              </p>
              <input
                type="password"
                autoComplete="off"
                value={cfToken}
                onChange={(e) => setCfToken(e.target.value)}
                placeholder="Cloudflare API token"
                className="mt-3 w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
              />
              <button
                type="submit"
                disabled={busy || !cfToken.trim()}
                className="mt-3 rounded-full border border-line px-4 py-2 text-sm hover:border-accent disabled:opacity-60"
              >
                Connect automatically
              </button>
            </form>
          ) : (
            <p className="text-sm text-muted">
              Connect manually — add the records below at your DNS provider,
              then verify.
            </p>
          )}

          {!state.hostingReady ? (
            <p className="text-sm text-amber-200">
              Tablr hosting targets are not configured yet. You can still save
              the domain; your operator will finish the DNS values.
            </p>
          ) : (
            <div>
              <p className="text-sm font-medium">DNS records to add</p>
              <ul className="mt-2 space-y-2">
                {state.records.map((record, i) => (
                  <li
                    key={`${record.type}-${record.name}-${record.value}-${i}`}
                    className="rounded-xl border border-line px-4 py-3 text-sm"
                  >
                    <p>
                      <span className="text-muted">Type</span> {record.type}
                    </p>
                    <p>
                      <span className="text-muted">Name</span> {record.name}
                    </p>
                    <p className="break-all">
                      <span className="text-muted">Value</span> {record.value}
                    </p>
                    <p className="mt-1 text-xs text-muted">{record.purpose}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !state.hostingReady}
              onClick={verify}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              {busy ? "Checking DNS…" : "Verify domain"}
            </button>
            {connected ? (
              <button
                type="button"
                disabled={busy || state.verificationStatus === "live"}
                onClick={goLive}
                className="rounded-full border border-line px-5 py-2.5 text-sm hover:border-accent disabled:opacity-60"
              >
                {state.verificationStatus === "live"
                  ? "Live"
                  : "Go live"}
              </button>
            ) : null}
          </div>
          {state.sslStatus && connected ? (
            <p className="text-xs text-muted">
              HTTPS: {state.sslStatus}
              {state.sslStatus !== "active"
                ? " — the domain is connected in DNS; secure browsing finishes when the certificate is ready."
                : ""}
            </p>
          ) : null}
        </div>
      ) : null}

      {error || state?.lastVerificationError ? (
        <p className="mt-3 text-sm text-red-300">
          {error || state?.lastVerificationError}
        </p>
      ) : null}
    </div>
  );
}
