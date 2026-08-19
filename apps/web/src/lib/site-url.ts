/**
 * Canonical public origin for the Tablr product site and outreach preview links.
 *
 * Set NEXT_PUBLIC_APP_URL (or NEXT_PUBLIC_SITE_URL) to the deployed HTTPS
 * origin. Local development falls back to http://localhost:3000.
 * Do not hard-code a production hostname in application code.
 */
function stripSlash(value: string): string {
  return value.replace(/\/$/, "");
}

function hostFromUrlOrHost(value: string): string {
  const raw = value.trim();
  try {
    return new URL(raw.includes("://") ? raw : `https://${raw}`).hostname;
  } catch {
    return raw.replace(/^https?:\/\//, "").split("/")[0] || "";
  }
}

function isLocalHost(value: string): boolean {
  const host = hostFromUrlOrHost(value).toLowerCase();
  return host === "localhost" || host === "127.0.0.1";
}

function vercelHttpsOrigin(): string | null {
  const prod = (process.env.VERCEL_PROJECT_PRODUCTION_URL || "").trim();
  if (prod) {
    return `https://${hostFromUrlOrHost(prod)}`;
  }
  const deploy = (process.env.VERCEL_URL || "").trim();
  if (deploy) {
    return `https://${hostFromUrlOrHost(deploy)}`;
  }
  return null;
}

export function publicOrigin(): string {
  const configured = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    ""
  ).trim();
  if (configured && !isLocalHost(configured)) return stripSlash(configured);

  const vercel = vercelHttpsOrigin();
  if (vercel) return vercel;

  if (configured) return stripSlash(configured);
  return "http://localhost:3000";
}

/** Production Vercel hostname for this Tablr app, e.g. tablr-web-rouge.vercel.app. */
export function vercelSiteHost(): string | null {
  const named = (
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL ||
    ""
  ).trim();
  if (named) {
    const host = hostFromUrlOrHost(named);
    if (host && !isLocalHost(host)) return host;
  }
  try {
    const host = new URL(publicOrigin()).hostname;
    if (host && !isLocalHost(host)) return host;
  } catch {
    // fall through
  }
  return null;
}

/** Vercel project name shown in the dashboard (host without .vercel.app). */
export function vercelSiteName(): string | null {
  const explicit = (
    process.env.VERCEL_PROJECT_NAME ||
    process.env.NEXT_PUBLIC_VERCEL_PROJECT_NAME ||
    ""
  ).trim();
  if (explicit) return explicit;
  const host = vercelSiteHost();
  if (!host) return null;
  return host.replace(/\.vercel\.app$/i, "");
}

/** Origin for auth emails. Prefer the live request host over a localhost env value. */
export function originFromRequest(req: Request): string {
  const proto = (req.headers.get("x-forwarded-proto") || "https")
    .split(",")[0]
    .trim();
  const host = (
    req.headers.get("x-forwarded-host") ||
    req.headers.get("host") ||
    ""
  )
    .split(",")[0]
    .trim();
  if (host && !isLocalHost(host)) {
    const scheme = proto === "http" ? "http" : "https";
    return `${scheme}://${host}`;
  }
  return publicOrigin();
}

export function publicSiteUrl(): string {
  return `${publicOrigin()}/`;
}

export function isLocalPublicOrigin(): boolean {
  try {
    const host = new URL(publicOrigin()).hostname;
    return host === "localhost" || host === "127.0.0.1";
  } catch {
    return true;
  }
}

export function canonicalPreviewPath(projectId: string): string {
  return `/projects/${projectId}/preview`;
}

export function canonicalPreviewUrl(projectId: string): string {
  return `${publicOrigin()}${canonicalPreviewPath(projectId)}`;
}
