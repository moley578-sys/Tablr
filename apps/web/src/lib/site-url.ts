/**
 * Canonical public origin for the Tablr product site and outreach preview links.
 *
 * Set NEXT_PUBLIC_APP_URL (or NEXT_PUBLIC_SITE_URL) to the deployed HTTPS
 * origin. Local development falls back to http://localhost:3000.
 * Do not hard-code a production hostname in application code.
 */
export function publicOrigin(): string {
  const configured = (
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    ""
  ).trim();
  if (configured) return configured.replace(/\/$/, "");

  const vercelProd = (process.env.VERCEL_PROJECT_PRODUCTION_URL || "").trim();
  if (vercelProd) {
    const host = vercelProd.replace(/^https?:\/\//, "").replace(/\/$/, "");
    return `https://${host}`;
  }

  return "http://localhost:3000";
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
