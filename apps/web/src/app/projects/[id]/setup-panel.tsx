"use client";

import { useEffect, useState } from "react";
import DomainPanel, { type DomainStepStatus } from "./domain-panel";

type StripeStatus = {
  connected: boolean;
  livemode: boolean | null;
  last4: string | null;
};

type GithubStatus = {
  connected: boolean;
  login: string | null;
  repoUrl: string | null;
  transferStatus: string | null;
  oauth: boolean;
};

export default function SetupPanel({
  projectId,
  showGoLive,
}: {
  projectId: string;
  showGoLive: boolean;
}) {
  const [stripe, setStripe] = useState<StripeStatus | null>(null);
  const [github, setGithub] = useState<GithubStatus | null>(null);
  const [stripeKey, setStripeKey] = useState("");
  const [githubLogin, setGithubLogin] = useState("");
  const [stripeBusy, setStripeBusy] = useState(false);
  const [githubBusy, setGithubBusy] = useState(false);
  const [launchBusy, setLaunchBusy] = useState(false);
  const [stripeError, setStripeError] = useState<string | null>(null);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [stripeOk, setStripeOk] = useState(false);
  const [githubOk, setGithubOk] = useState(false);
  const [domainStatus, setDomainStatus] = useState<DomainStepStatus>({
    verificationStatus: "not_started",
    domain: null,
  });

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch(`/api/projects/${projectId}/stripe`).then((r) => r.json()),
      fetch(`/api/projects/${projectId}/github`).then((r) => r.json()),
    ]).then(([s, g]) => {
      if (cancelled) return;
      if (!s.error) setStripe(s);
      if (!g.error) setGithub(g);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function saveStripe(e: React.FormEvent) {
    e.preventDefault();
    setStripeBusy(true);
    setStripeError(null);
    setStripeOk(false);
    try {
      const res = await fetch(`/api/projects/${projectId}/stripe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secretKey: stripeKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save Stripe key");
      setStripeKey("");
      setStripeOk(true);
      setStripe({
        connected: true,
        livemode: Boolean(data.livemode),
        last4: data.last4 || null,
      });
    } catch (err) {
      setStripeError(err instanceof Error ? err.message : "Could not save Stripe key");
    } finally {
      setStripeBusy(false);
    }
  }

  async function saveGithub(e: React.FormEvent) {
    e.preventDefault();
    setGithubBusy(true);
    setGithubError(null);
    setGithubOk(false);
    try {
      const res = await fetch(`/api/projects/${projectId}/github`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ login: githubLogin }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not transfer the repository");
      setGithubOk(true);
      setGithub((prev) => ({
        connected: true,
        login: data.login,
        repoUrl: data.repoUrl,
        transferStatus: data.transferStatus,
        oauth: prev?.oauth ?? false,
      }));
    } catch (err) {
      setGithubError(
        err instanceof Error ? err.message : "Could not transfer the repository",
      );
    } finally {
      setGithubBusy(false);
    }
  }

  async function goLive() {
    setLaunchBusy(true);
    setLaunchError(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/domain/launch`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not go live");
      setDomainStatus({
        verificationStatus: data.verificationStatus || "live",
        domain: data.domain || domainStatus.domain,
      });
    } catch (err) {
      setLaunchError(err instanceof Error ? err.message : "Could not go live");
    } finally {
      setLaunchBusy(false);
    }
  }

  const domainVerified =
    domainStatus.verificationStatus === "verified" ||
    domainStatus.verificationStatus === "live";
  const isLive = domainStatus.verificationStatus === "live";

  return (
    <section>
      <h2 className="font-[family-name:var(--font-display)] text-2xl">
        Finish setup
      </h2>
      <p className="mt-2 text-sm text-muted">
        Connect your Stripe account so orders go to you, then connect GitHub so
        we can transfer the site repository. After that, swap your current
        domain onto the new site.
      </p>

      <ol className="mt-4 space-y-3">
        <li className="rounded-2xl border border-line bg-panel/60 px-5 py-4">
          <p className="text-xs text-muted">Step 1</p>
          <p className="mt-1 font-medium">Connect Stripe</p>
          <p className="mt-1 text-sm text-muted">
            Paste your Stripe secret key from Developers → API keys. We encrypt it
            and never put it in the website or GitHub. Checkout uses it on the
            server so orders land in your Stripe account.
          </p>
          {stripe?.connected ? (
            <p className="mt-3 text-sm text-emerald-300">
              Connected{stripe.livemode === false ? " (test mode)" : ""}
              {stripe.last4 ? ` · …${stripe.last4}` : ""}. You can replace the key
              below if you rotate it.
            </p>
          ) : null}
          <form onSubmit={saveStripe} className="mt-4 space-y-3">
            <p className="text-sm text-muted">
              Paste <code>sk_test_…</code> to run checkout without charging a
              card (Stripe test card 4242…). Live charges need{" "}
              <code>sk_live_…</code>.
            </p>
            <label className="block text-sm" htmlFor="stripe-key">
              Your Stripe secret key
            </label>
            <input
              id="stripe-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={stripeKey}
              onChange={(e) => setStripeKey(e.target.value)}
              placeholder="sk_test_… for test orders, or sk_live_…"
              className="w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
              required
            />
            <button
              type="submit"
              disabled={stripeBusy || !stripeKey.trim()}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              {stripeBusy ? "Saving…" : stripe?.connected ? "Replace key" : "Save Stripe key"}
            </button>
            {stripeOk ? (
              <p className="text-sm text-emerald-300">
                Stripe is connected. Purchasing on the new site now uses your account.
              </p>
            ) : null}
            {stripeError ? (
              <p className="text-sm text-red-300">{stripeError}</p>
            ) : null}
          </form>
        </li>

        <li className="rounded-2xl border border-line bg-panel/60 px-5 py-4">
          <p className="text-xs text-muted">Step 2</p>
          <p className="mt-1 font-medium">Connect GitHub — transfers the site</p>
          <p className="mt-1 text-sm text-muted">
            Connect your GitHub account so we can transfer the modernized-site
            repository to you. You must accept the transfer in GitHub after we
            send it.
          </p>
          {github?.connected ? (
            <p className="mt-3 text-sm text-emerald-300">
              Requested for @{github.login}.
              {github.transferStatus === "pending_acceptance"
                ? " Accept the repository transfer in GitHub."
                : null}{" "}
              {github.repoUrl ? (
                <a
                  href={github.repoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  Open repo
                </a>
              ) : null}
            </p>
          ) : github?.repoUrl ? (
            <p className="mt-3 text-sm text-muted">
              Site repo is ready at{" "}
              <a
                href={github.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="text-accent underline"
              >
                {github.repoUrl}
              </a>
              . Connect your GitHub user to transfer it.
            </p>
          ) : null}
          {github?.oauth ? (
            <a
              href={`/api/projects/${projectId}/github/start`}
              className="mt-4 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208]"
            >
              Connect with GitHub
            </a>
          ) : null}
          <form onSubmit={saveGithub} className="mt-4 space-y-3">
            <label className="block text-sm" htmlFor="github-login">
              {github?.oauth
                ? "Or enter your GitHub username"
                : "Your GitHub username"}
            </label>
            <input
              id="github-login"
              value={githubLogin}
              onChange={(e) => setGithubLogin(e.target.value)}
              placeholder="your-github-username"
              className="w-full rounded-xl border border-line bg-panel px-3 py-2 outline-none focus:border-accent"
              required
            />
            <button
              type="submit"
              disabled={githubBusy || !githubLogin.trim()}
              className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
            >
              {githubBusy ? "Transferring…" : "Connect GitHub and transfer repo"}
            </button>
            {githubOk ? (
              <p className="text-sm text-emerald-300">
                Transfer requested. Accept it from GitHub&apos;s email or
                notifications.
              </p>
            ) : null}
            {githubError ? (
              <p className="text-sm text-red-300">{githubError}</p>
            ) : null}
          </form>
        </li>

        {showGoLive ? (
          <>
            <li className="rounded-2xl border border-line bg-panel/60 px-5 py-4">
              <DomainPanel projectId={projectId} onStatus={setDomainStatus} />
            </li>
            <li className="rounded-2xl border border-line bg-panel/60 px-5 py-4">
              <p className="text-xs text-muted">Step 4</p>
              <p className="mt-1 font-medium">Go live</p>
              <p className="mt-1 text-sm text-muted">
                After the domain verifies, publish so guests use the new site.
                The current website stays until DNS is switched.
              </p>
              {isLive ? (
                <p className="mt-3 text-sm text-emerald-300">
                  Live
                  {domainStatus.domain ? ` at ${domainStatus.domain}` : ""}.
                </p>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={launchBusy || !domainVerified}
                    onClick={goLive}
                    className="mt-4 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-[#1a1208] disabled:opacity-60"
                  >
                    {launchBusy ? "Publishing…" : "Go live"}
                  </button>
                  {!domainVerified ? (
                    <p className="mt-2 text-sm text-muted">
                      {domainStatus.domain
                        ? "Verify DNS in step 3 before going live."
                        : "Add and verify your domain in step 3 first."}
                    </p>
                  ) : null}
                </>
              )}
              {launchError ? (
                <p className="mt-3 text-sm text-red-300">{launchError}</p>
              ) : null}
            </li>
          </>
        ) : null}
      </ol>
    </section>
  );
}
