/** Recommend a launch domain when the source URL is a listing, not the restaurant. */

const LISTING_SUFFIXES = [
  "allmenus.com",
  "hubbiz.com",
  "hub.biz",
  "menupix.com",
  "restaurantji.com",
  "menupages.com",
  "menuism.com",
  "zmenu.com",
  "menucollectors.com",
  "yellowpages.com",
  "superpages.com",
  "manta.com",
  "yelp.com",
  "tripadvisor.com",
];

const REGISTRAR = {
  id: "cloudflare",
  label: "Cloudflare Registrar",
  registerUrl: "https://www.cloudflare.com/products/registrar/",
  helpUrl:
    "https://developers.cloudflare.com/registrar/get-started/register-domain/",
  why: "At-cost domains with fast DNS — pairs cleanly with Tablr hosting.",
  alternate: {
    id: "porkbun",
    label: "Porkbun",
    registerUrl: "https://porkbun.com/",
    helpUrl: "https://kb.porkbun.com/article/22-how-to-edit-dns-records",
  },
};

function extractHost(raw?: string | null): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    return new URL(withScheme).hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

export function isListingHost(host: string): boolean {
  const h = (host || "").replace(/^www\./i, "").toLowerCase();
  return LISTING_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

export function sourceNeedsOwnDomain(sourceUrl?: string | null): boolean {
  const host = extractHost(sourceUrl);
  return Boolean(host && isListingHost(host));
}

function slugFused(name: string): string {
  return name
    .toLowerCase()
    .replace(/[''`]/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 32);
}

function slugHyphen(name: string): string {
  return name
    .toLowerCase()
    .replace(/[''`]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function cityFromAddress(address?: string | null): string {
  const m = String(address || "").match(/,\s*([A-Za-z .'-]+),\s*[A-Z]{2}\b/);
  return m ? m[1].toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) : "";
}

export function recommendLaunchDomain(opts: {
  restaurantName?: string | null;
  address?: string | null;
}): string | null {
  const name = String(opts.restaurantName || "").trim();
  if (!name) return null;
  const fused = slugFused(name);
  const hyphen = slugHyphen(name);
  const city = cityFromAddress(opts.address);
  if (fused.length >= 4) return `${fused}.com`;
  if (hyphen.length >= 4) return `${hyphen}.com`;
  if (fused && city) return `${fused}${city}.com`;
  return null;
}

export function domainRecommendation(opts: {
  sourceUrl?: string | null;
  restaurantName?: string | null;
  address?: string | null;
}) {
  const needsRegistration = sourceNeedsOwnDomain(opts.sourceUrl);
  const recommendedDomain = needsRegistration
    ? recommendLaunchDomain(opts)
    : null;
  return {
    needsRegistration,
    recommendedDomain,
    registrar: needsRegistration ? REGISTRAR : null,
    rationale: needsRegistration
      ? "This source is a directory or menu listing. Register a standalone domain for the modernized site."
      : null,
  };
}
