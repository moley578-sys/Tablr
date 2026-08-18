import dns from "node:dns/promises";
import type { DnsLookup } from "@/lib/domains/verify";

export const liveDnsLookup: DnsLookup = {
  resolve4: (host) => dns.resolve4(host),
  resolveCname: (host) => dns.resolveCname(host),
  resolveTxt: (host) => dns.resolveTxt(host),
  resolveNs: (host) => dns.resolveNs(host),
};

export type SslStatus = "pending" | "provisioning" | "active" | "error";

export async function probeSsl(
  domain: string,
): Promise<{ status: SslStatus; error?: string }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 8000);
  try {
    const res = await fetch(`https://${domain}/`, {
      method: "HEAD",
      redirect: "manual",
      signal: ac.signal,
    });
    if (res.status > 0) return { status: "active" };
    return { status: "provisioning" };
  } catch (err) {
    const message = err instanceof Error ? err.message : "https probe failed";
    if (/cert|ssl|unauthorized|unable to verify/i.test(message)) {
      return { status: "provisioning", error: "HTTPS is still being issued." };
    }
    return { status: "pending", error: message.slice(0, 180) };
  } finally {
    clearTimeout(timer);
  }
}
