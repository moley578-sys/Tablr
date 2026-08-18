import {
  matchProviderFromNameservers,
  matchRegistrar,
  type ProviderInfo,
} from "@/lib/domains/providers";
import type { DnsLookup } from "@/lib/domains/verify";

export type Detection = {
  dnsProvider: ProviderInfo | null;
  registrar: ProviderInfo | null;
  nameservers: string[];
  registrarName: string | null;
  confidence: "high" | "low" | "unknown";
};

async function rdapRegistrar(domain: string): Promise<string | null> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000);
  try {
    const res = await fetch(`https://rdap.org/domain/${encodeURIComponent(domain)}`, {
      signal: ac.signal,
      headers: { Accept: "application/rdap+json, application/json" },
    });
    if (!res.ok) return null;
    const body = await res.json();
    const entities = Array.isArray(body?.entities) ? body.entities : [];
    for (const ent of entities) {
      const roles = (ent.roles || []).map((r: string) => String(r).toLowerCase());
      if (!roles.includes("registrar")) continue;
      const vcard = ent.vcardArray?.[1];
      if (Array.isArray(vcard)) {
        const fn = vcard.find((row: unknown[]) => row?.[0] === "fn");
        if (fn?.[3]) return String(fn[3]);
      }
      if (ent.fn) return String(ent.fn);
      if (ent.handle) return String(ent.handle);
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function detectProviders(
  domain: string,
  lookup: DnsLookup,
): Promise<Detection> {
  let nameservers: string[] = [];
  try {
    nameservers = (await lookup.resolveNs(domain)).map((n) =>
      n.toLowerCase().replace(/\.$/, ""),
    );
  } catch {
    nameservers = [];
  }

  const dnsProvider = matchProviderFromNameservers(nameservers);
  const registrarName = await rdapRegistrar(domain);
  const registrar = matchRegistrar(registrarName);

  let confidence: Detection["confidence"] = "unknown";
  if (dnsProvider && registrar) confidence = "high";
  else if (dnsProvider || registrar) confidence = "low";

  return {
    dnsProvider,
    registrar,
    nameservers,
    registrarName,
    confidence,
  };
}
