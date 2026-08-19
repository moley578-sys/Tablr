"use client";

import { useEffect, useRef, useState } from "react";
import { PROVIDERS, OTHER_PROVIDER, providerById } from "@/lib/domains/providers";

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
  dnsProviderHelpUrl: string | null;
  verificationStatus: string;
  sslStatus: string;
  message: string;
  records: RecordRow[];
  canAutoConnect: boolean;
  hostingReady: boolean;
  lastVerificationError: string | null;
  nameservers: string[];
  suggestedDomain: string | null;
  recommendedDomain: string | null;
  needsRegistration: boolean;
  registrar: {
    id: string;
    label: string;
    registerUrl: string;
    why?: string;
    alternate?: { id: string; label: string; registerUrl: string };
  } | null;
  recommendationRationale: string | null;
  sourceUrl: string | null;
  restaurantName: string | null;
  vercelSiteHost: string | null;
  vercelSiteName: string | null;
};

export type DomainStepStatus = {
  verificationStatus: string;
  domain: string | null;
};

function sourceHost(raw: string | null | undefined) {
  if (!raw) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.replace(/^www\./i, "") || null;
  } catch {
    return null;
  }
}

export default function DomainPanel({
  projectId,
  onStatus,
}: {
  projectId: string;
  onStatus?: (status: DomainStepStatus) => void;
}) {
  const [state, setState] = useState<DomainState | null>(null);
  const [domain, setDomain] = useState("");
  const [provider, setProvider] = useState("");
  const [cfToken, setCfToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingDomain, setEditingDomain] = useState(false);
  const autoSaveStarted = useRef(false);
  const onStatusRef = useRef(onStatus);
  onStatusRef.current = onStatus;

  function applyState(data: Partial<DomainState> & { verificationStatus?: string }) {
    setState((prev) => {
      const next = { ...(prev || {}), ...data } as DomainState;
      onStatusRef.current?.({
        verificationStatus: next.verificationStatus || "not_started",
        domain: next.domain || null,
      });
      return next;
    });
    if (data.domain) setDomain(data.domain);
    if (data.dnsProvider) setProvider(data.dnsProvider);
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await fetch(`/api/projects/${projectId}/domain`);
      const data = await res.json();
      if (cancelled || data.error) return;
      applyState(data);
      if (data.domain) setEditingDomain(false);

      const toSave = data.domain || data.suggestedDomain;
      if (!data.domain && data.suggestedDomain && !autoSaveStarted.current) {
        autoSaveStarted.current = true;
        setLookingUp(true);
        setError(null);
        try {
          const saveRes = await fetch(`/api/projects/${projectId}/domain`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ domain: toSave }),
          });
          const saved = await saveRes.json();
          if (cancelled) return;
          if (!saveRes.ok) {
            setError(saved.error || "Could not look up DNS for this domain");
            setEditingDomain(true);
          } else {
            applyState(saved);
            setEditingDomain(false);
          }
        } catch (err) {
          if (!cancelled) {
            setError(
              err instanceof Error ? err.message : "Could not look up DNS for this domain",
            );
          }
        } finally {
          if (!cancelled) setLookingUp(false);
        }
      }
    })();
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
      applyState(data);
      setEditingDomain(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save domain");
    } finally {
      setBusy(false);
    }
  }

  async function saveProvider(nextProvider: string) {
    setProvider(nextProvider);
    const current = state?.domain || domain;
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: current,
          dnsProvider: nextProvider || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save DNS provider");
      applyState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save DNS provider");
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
      applyState(data);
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
      applyState(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update DNS");
    } finally {
      setBusy(false);
    }
  }

  const knownDomain = state?.domain || state?.suggestedDomain || null;
  const needsDomainEntry = !knownDomain || editingDomain;
  const previewHost = sourceHost(state?.sourceUrl);
  const helpUrl =
    state?.dnsProviderHelpUrl ||
    (provider ? providerById(provider).helpUrl : "") ||
    null;
  const showRecords = Boolean(state?.domain) && !editingDomain;

  return (
    <div>
      <p className="text-xs text-muted">Step 3</p>
      <p className="mt-1 font-medium">Swap onto the new site</p>
      <p className="mt-1 text-sm text-muted">
        Keep the domain where it is registered. We look up DNS, then you point
        it at the new Tablr site. Guests keep typing the same address. The
        current website stays up until that DNS change.
      </p>
      {state?.vercelSiteHost || state?.vercelSiteName ? (
        <p className="mt-3 rounded-xl border border-line px-4 py-3 text-sm">
          <span className="text-muted">Vercel site</span>{" "}
          <span className="break-all font-medium">
            {state.vercelSiteName || state.vercelSiteHost}
          </span>
          {state.vercelSiteHost && state.vercelSiteName !== state.vercelSiteHost ? (
            <span className="mt-1 block break-all text-xs text-muted">
              {state.vercelSiteHost}
            </span>
          ) : null}
        </p>
      ) : null}

      {state?.needsRegistration && state.recommendedDomain ? (
        <div className="mt-4 rounded-xl border border-accent/40 bg-panel px-4 py-3">
          <p className="text-sm text-muted">Recommended domain</p>
          <p className="mt-1 font-medium">{state.recommendedDomain}</p>
          {state.recommendationRationale ? (
            <p className="mt-1 text-sm text-muted">{state.recommendationRationale}</p>
          ) : null}
          {state.registrar ? (
            <p className="mt-2 text-sm text-muted">
              Register at{" "}
              <a
                href={state.registrar.registerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline"
              >
                {state.registrar.label}
              </a>
              {state.registrar.alternate ? (
                <>
                  {" "}
                  or{" "}
                  <a
                    href={state.registrar.alternate.registerUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-accent underline"
                  >
                    {state.registrar.alternate.label}
                  </a>
                </>
              ) : null}
              , then enter it below to point DNS at Tablr.
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setEditingDomain(true);
              setDomain(state.recommendedDomain || "");
            }}
            className="mt-2 text-sm text-accent underline"
          >
            Use {state.recommendedDomain}
          </button>
        </div>
      ) : null}

      {knownDomain && !editingDomain ? (
        <div className="mt-4 rounded-xl border border-line px-4 py-3">
          <p className="text-sm text-muted">Domain to swap</p>
          <p className="mt-1 font-medium">{knownDomain}</p>
          {state?.restaurantName ? (
            <p className="mt-1 text-sm text-muted">{state.restaurantName}</p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setEditingDomain(true);
              setDomain(knownDomain);
            }}
            className="mt-2 text-sm text-accent underline"
          >
            Use a different domain
          </button>
        </div>
      ) : null}

      {needsDomainEntry ? (
        <form onSubmit={save} className="mt-4 space-y-3">
          <label className="block text-sm" htmlFor="restaurant-domain">
            {state?.restaurantName
              ? `Which address do guests type today for ${state.restaurantName}?`
              : "Which address do guests type today?"}
          </label>
          {previewHost && !state?.suggestedDomain ? (
            <p className="text-sm text-muted">
              We already have the restaurant
              {state?.restaurantName ? ` (${state.restaurantName})` : ""}.{" "}
              <span className="break-all">{previewHost}</span> is a hosted ordering
              page, not the domain to swap. Enter the public domain so we can find
              DNS and point it at the new site.
            </p>
          ) : (
            <p className="text-sm text-muted">
              That stays the same after the swap. Example: yourrestaurant.com
            </p>
          )}
          <input
            id="restaurant-domain"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="yourrestaurant.com"
            className="w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
            required
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy || !domain.trim()}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              {busy ? "Looking up DNS…" : "Look up DNS to swap"}
            </button>
            {knownDomain ? (
              <button
                type="button"
                onClick={() => {
                  setEditingDomain(false);
                  setDomain(knownDomain);
                  setError(null);
                }}
                className="rounded-full border border-line px-5 py-2.5 text-sm hover:border-accent"
              >
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      ) : null}

      {lookingUp ? (
        <p className="mt-4 text-sm text-muted">Looking up where DNS is hosted…</p>
      ) : null}

      {showRecords ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-emerald-300">{state?.message}</p>
          {(state?.dnsProviderLabel || state?.registrarLabel) && (
            <p className="text-sm text-muted">
              {state.dnsProviderLabel
                ? `DNS looks like ${state.dnsProviderLabel}`
                : "We could not tell where DNS is hosted"}
              {state.registrarLabel
                ? ` · registered with ${state.registrarLabel}`
                : ""}
              . Confirm or choose a different provider if that is wrong.
            </p>
          )}
          {state?.nameservers?.length ? (
            <p className="break-all text-xs text-muted">
              Nameservers: {state.nameservers.join(", ")}
            </p>
          ) : null}

          <label className="block text-sm">
            Where do you edit DNS for this domain?
            <select
              value={provider}
              onChange={(e) => saveProvider(e.target.value)}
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
          {helpUrl ? (
            <a
              href={helpUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-block text-sm text-accent underline"
            >
              Open {providerById(provider || state?.dnsProvider).label} DNS help
            </a>
          ) : null}

          {state?.canAutoConnect &&
          (provider === "cloudflare" || state?.dnsProvider === "cloudflare") ? (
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
              Add the records below at your DNS provider, then verify. That
              swaps the old site onto the Vercel host
              {state?.vercelSiteHost ? ` (${state.vercelSiteHost})` : ""}.
            </p>
          )}

          {!state?.hostingReady ? (
            <p className="text-sm text-amber-200">
              Tablr hosting targets are not configured yet. You can still save
              the domain; your operator will finish the DNS values.
            </p>
          ) : (
            <div>
              <p className="text-sm font-medium">DNS records to add</p>
              <ul className="mt-2 space-y-2">
                {(state?.records || []).map((record, i) => (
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

          <button
            type="button"
            disabled={busy || !state?.hostingReady}
            onClick={verify}
            className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
          >
            {busy ? "Checking DNS…" : "Verify domain"}
          </button>
          {state?.sslStatus &&
          (state.verificationStatus === "verified" ||
            state.verificationStatus === "live") ? (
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
