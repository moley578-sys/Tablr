import type { DomainAdapter, AdapterResult } from "@/lib/domains/adapters/types";
import type { DnsInstruction } from "@/lib/domains/hosting";

/**
 * Cloudflare DNS API — used only when the customer pastes a token with Zone.DNS Edit.
 * Docs: https://developers.cloudflare.com/api/resources/dns/subresources/records/
 */
async function cf(
  token: string,
  path: string,
  init?: RequestInit,
) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, body };
}

async function zoneId(token: string, domain: string): Promise<string | null> {
  const res = await cf(token, `/zones?name=${encodeURIComponent(domain)}`);
  return res.body?.result?.[0]?.id || null;
}

function cfType(record: DnsInstruction) {
  return record.type;
}

export const cloudflareAdapter: DomainAdapter = {
  id: "cloudflare",
  async applyRecords(opts): Promise<AdapterResult> {
    const token = opts.token.trim();
    if (!token) {
      return { applied: false, message: "A Cloudflare API token is required." };
    }
    const zone = await zoneId(token, opts.domain);
    if (!zone) {
      return {
        applied: false,
        message:
          "Cloudflare did not find that domain on this token. Use a token with Zone.DNS Edit for this zone.",
      };
    }

    for (const record of opts.records) {
      const payload = {
        type: cfType(record),
        name:
          record.name === "@"
            ? opts.domain
            : `${record.name}.${opts.domain}`,
        content: record.value,
        ttl: 3600,
        proxied: false,
      };
      const created = await cf(token, `/zones/${zone}/dns_records`, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      if (!created.ok && created.body?.errors?.[0]?.code !== 81057) {
        const message =
          created.body?.errors?.[0]?.message ||
          "Cloudflare could not save a DNS record.";
        return { applied: false, message };
      }
    }

    return {
      applied: true,
      message: "Cloudflare DNS records were saved. They can take a few minutes to appear.",
    };
  },
};

export function adapterFor(providerId: string | null | undefined): DomainAdapter | null {
  if (providerId === "cloudflare") return cloudflareAdapter;
  return null;
}
