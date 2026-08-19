/**
 * Hosting targets the restaurant's DNS must point at.
 * Values come from environment — never invent production IPs in code.
 */

export type HostingTargets = {
  apexA: string[];
  wwwCname: string;
  canonical: "apex" | "www";
  source: "env" | "vercel";
};

function splitList(raw: string | undefined) {
  return (raw || "")
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** True when this Tablr app is the Vercel deployment customers should point DNS at. */
function vercelHosted(): boolean {
  const mode = (process.env.TABLR_HOSTING || "").trim().toLowerCase();
  if (mode === "vercel") return true;
  if (mode) return false;
  return Boolean(
    process.env.VERCEL ||
      process.env.VERCEL_PROJECT_PRODUCTION_URL ||
      process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL,
  );
}

export function hostingTargets(): HostingTargets | null {
  const apexA = splitList(process.env.TABLR_APEX_A);
  const wwwCname = (process.env.TABLR_WWW_CNAME || "").trim().replace(/\.$/, "");
  const canonical =
    process.env.TABLR_CANONICAL === "apex" ? "apex" : "www";

  if (apexA.length && wwwCname) {
    return { apexA, wwwCname, canonical, source: "env" };
  }

  if (vercelHosted()) {
    return {
      apexA: apexA.length ? apexA : ["76.76.21.21"],
      wwwCname: wwwCname || "cname.vercel-dns.com",
      canonical,
      source: "vercel",
    };
  }

  return null;
}

export function hostingConfigured(): boolean {
  return hostingTargets() !== null;
}

export type DnsInstruction = {
  type: "A" | "CNAME" | "TXT";
  name: string;
  value: string;
  purpose: string;
};

export function requiredRecords(
  domain: string,
  verificationToken: string,
  targets: HostingTargets,
): DnsInstruction[] {
  return [
    {
      type: "TXT",
      name: `_tablr-verification`,
      value: verificationToken,
      purpose: "Proves this project controls the domain.",
    },
    {
      type: "A",
      name: "@",
      value: targets.apexA[0],
      purpose: `Sends ${domain} to the new Tablr site.`,
    },
    ...targets.apexA.slice(1).map((ip) => ({
      type: "A" as const,
      name: "@",
      value: ip,
      purpose: `Additional address for ${domain}.`,
    })),
    {
      type: "CNAME",
      name: "www",
      value: targets.wwwCname,
      purpose: `Sends www.${domain} to the new Tablr site.`,
    },
  ];
}

/** Optional: tell Vercel (or similar) about the hostname so it can issue HTTPS. */
export async function provisionHostHostname(domain: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  const token = (process.env.VERCEL_TOKEN || "").trim();
  const projectId = (process.env.VERCEL_PROJECT_ID || "").trim();
  if (!token || !projectId) return { ok: true };

  const team = (process.env.VERCEL_TEAM_ID || "").trim();
  const url = new URL(
    `https://api.vercel.com/v10/projects/${encodeURIComponent(projectId)}/domains`,
  );
  if (team) url.searchParams.set("teamId", team);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ name: domain }),
    });
    if (res.ok || res.status === 409) return { ok: true };
    const body = await res.text();
    return { ok: false, error: body.slice(0, 200) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "host provision failed",
    };
  }
}
