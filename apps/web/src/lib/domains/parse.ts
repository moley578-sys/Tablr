/** Parse and normalize a customer-entered restaurant domain. */

const RESERVED = new Set(["localhost"]);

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
