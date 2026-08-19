/** Parse and normalize a restaurant domain. */

const RESERVED = new Set(["localhost"]);

/** Hosted platforms — not a domain guests should type in a browser. */
const PLATFORM_SUFFIXES = [
  "ordercounter.com",
  "toasttab.com",
  "toast.com",
  "squarespace.com",
  "wixsite.com",
  "wix.com",
  "weebly.com",
  "chownow.com",
  "spoton.com",
  "olo.com",
  "myshopify.com",
  "square.site",
  "godaddysites.com",
  "wordpress.com",
  "blogspot.com",
  "github.io",
  "netlify.app",
  "vercel.app",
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
  "grubhub.com",
  "doordash.com",
  "ubereats.com",
];

export class DomainParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainParseError";
  }
}

function hasScheme(raw: string) {
  return /^[a-z][a-z0-9+.-]*:/i.test(raw);
}

export function normalizeDomain(input: string): string {
  const trimmed = String(input || "").trim().toLowerCase();
  if (!trimmed) {
    throw new DomainParseError("Enter the domain you want guests to use.");
  }
  if (/\s/.test(trimmed)) {
    throw new DomainParseError("A domain cannot contain spaces.");
  }
  if (hasScheme(trimmed) || trimmed.startsWith("//")) {
    throw new DomainParseError(
      "Enter the domain only, like yourrestaurant.com — not a full web address.",
    );
  }
  if (/[/?#@]/.test(trimmed)) {
    throw new DomainParseError(
      "Enter a domain only — no paths, search, or extra pages. Example: yourrestaurant.com",
    );
  }

  const host = trimmed.replace(/\.$/, "").replace(/^www\./, "");
  if (!host || host.includes(":") || host.includes("/")) {
    throw new DomainParseError("Enter a domain only. Example: yourrestaurant.com");
  }
  if (host.endsWith(".localhost") || host === "localhost") {
    throw new DomainParseError("Use a public domain, not localhost.");
  }
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(host)) {
    throw new DomainParseError(
      "That is not a valid domain. Example: yourrestaurant.com",
    );
  }
  if (RESERVED.has(host)) {
    throw new DomainParseError("Use the restaurant's real domain.");
  }
  return host;
}

export function wwwHost(domain: string): string {
  return `www.${domain}`;
}

export function txtHost(domain: string): string {
  return `_tablr-verification.${domain}`;
}

export function isPlatformHost(host: string): boolean {
  const h = host.replace(/^www\./i, "").toLowerCase();
  return PLATFORM_SUFFIXES.some((suffix) => h === suffix || h.endsWith(`.${suffix}`));
}

function extractHost(raw: string): string | null {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return null;
  try {
    const withScheme =
      hasScheme(trimmed) || trimmed.startsWith("//")
        ? trimmed.startsWith("//")
          ? `https:${trimmed}`
          : trimmed
        : `https://${trimmed}`;
    const url = new URL(withScheme);
    return url.hostname.replace(/^www\./i, "").toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Domain guests should use, taken from the current-site URL they already gave us.
 * Ordering-platform hosts are skipped — those are not the restaurant's domain.
 */
export function domainFromSourceUrl(raw?: string | null): string | null {
  const host = extractHost(String(raw || ""));
  if (!host || isPlatformHost(host)) return null;
  try {
    return normalizeDomain(host);
  } catch {
    return null;
  }
}

/** Accept a bare domain or a full URL; reject ordering-platform hosts. */
export function parseCustomerDomain(input: string): string {
  const trimmed = String(input || "").trim();
  if (!trimmed) {
    throw new DomainParseError("Enter the domain you want guests to use.");
  }
  const host = extractHost(trimmed);
  if (host && isPlatformHost(host)) {
    throw new DomainParseError(
      "That's a listing or ordering page, not the restaurant's domain. Enter the address guests type, like yourrestaurant.com.",
    );
  }
  if (host) return normalizeDomain(host);
  return normalizeDomain(trimmed);
}
