import { randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptSecret, encryptSecret } from "@/lib/crypto/secrets";
import { adapterFor } from "@/lib/domains/adapters/cloudflare";
import { detectProviders } from "@/lib/domains/detect";
import {
  hostingTargets,
  provisionHostHostname,
  requiredRecords,
  type DnsInstruction,
  type HostingTargets,
} from "@/lib/domains/hosting";
import { liveDnsLookup, probeSsl } from "@/lib/domains/lookup";
import { parseCustomerDomain, wwwHost } from "@/lib/domains/parse";
import { providerById, type ProviderId } from "@/lib/domains/providers";
import { verifyDomainDns, type DnsLookup } from "@/lib/domains/verify";
import { PROJECT_STATUS } from "@/lib/projects/status";

export type VerificationStatus =
  | "not_started"
  | "awaiting_dns"
  | "verifying"
  | "verified"
  | "live"
  | "error";

export type SslStatus = "pending" | "provisioning" | "active" | "error";

export type DomainRow = {
  id: string;
  project_id: string;
  owner_id: string;
  domain: string;
  www_domain: string;
  registrar: string | null;
  dns_provider: string | null;
  connection_method: string;
  verification_status: VerificationStatus;
  ssl_status: SslStatus;
  target_status: string;
  is_current: boolean;
  verification_token: string;
  last_verification_at: string | null;
  last_verification_error: string | null;
  verified_at: string | null;
  live_at: string | null;
  apex_observed: string[] | null;
  www_observed: string[] | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
};

export type DomainPublic = {
  domain: string | null;
  wwwDomain: string | null;
  registrar: string | null;
  dnsProvider: string | null;
  dnsProviderLabel: string | null;
  registrarLabel: string | null;
  connectionMethod: string | null;
  verificationStatus: VerificationStatus | "not_started";
  sslStatus: SslStatus | "pending";
  targetStatus: string | null;
  message: string;
  records: DnsInstruction[];
  verificationToken: string | null;
  lastVerificationAt: string | null;
  lastVerificationError: string | null;
  verifiedAt: string | null;
  canAutoConnect: boolean;
  hostingReady: boolean;
  canonical: "apex" | "www" | null;
  nameservers: string[];
  dnsProviderHelpUrl: string | null;
};

function newToken() {
  return `tablr-verify-${randomBytes(24).toString("base64url")}`;
}

function admin() {
  return createAdminClient();
}

export function publicMessage(row: DomainRow | null, targets: HostingTargets | null): string {
  if (!row) return "We'll look up where this domain's DNS is hosted.";
  if (!targets) return "Tablr hosting targets are not configured yet. Your operator will finish this.";
  switch (row.verification_status) {
    case "verifying":
      return "Checking DNS...";
    case "verified":
      return row.ssl_status === "active"
        ? "Domain connected."
        : "DNS detected. HTTPS is still being issued.";
    case "live":
      return "Domain connected.";
    case "error":
      return row.last_verification_error || "DNS configuration is incomplete.";
    case "awaiting_dns":
      return "Add the records below, then verify. Your current website stays up until DNS changes.";
    default:
      return "Confirm where you edit DNS, add the records, then verify.";
  }
}

export function toPublic(row: DomainRow | null): DomainPublic {
  const targets = hostingTargets();
  const records =
    row && targets
      ? requiredRecords(row.domain, row.verification_token, targets)
      : [];
  const dns = row ? providerById(row.dns_provider) : null;
  const registrar = row ? providerById(row.registrar) : null;
  const meta = (row?.metadata || {}) as Record<string, unknown>;
  return {
    domain: row?.domain ?? null,
    wwwDomain: row?.www_domain ?? null,
    registrar: row?.registrar ?? null,
    dnsProvider: row?.dns_provider ?? null,
    dnsProviderLabel: dns && dns.id !== "other" ? dns.label : null,
    registrarLabel:
      registrar && registrar.id !== "other"
        ? registrar.label
        : typeof meta.registrar_name === "string"
          ? meta.registrar_name
          : null,
    connectionMethod: row?.connection_method ?? null,
    verificationStatus: row?.verification_status ?? "not_started",
    sslStatus: row?.ssl_status ?? "pending",
    targetStatus: row?.target_status ?? null,
    message: publicMessage(row, targets),
    records,
    verificationToken: row?.verification_token ?? null,
    lastVerificationAt: row?.last_verification_at ?? null,
    lastVerificationError: row?.last_verification_error ?? null,
    verifiedAt: row?.verified_at ?? null,
    canAutoConnect: Boolean(dns?.hasDnsApi),
    dnsProviderHelpUrl: dns && dns.id !== "other" ? dns.helpUrl : null,
    hostingReady: Boolean(targets),
    canonical: targets?.canonical ?? null,
    nameservers: Array.isArray(meta.nameservers) ? (meta.nameservers as string[]) : [],
  };
}

export async function getCurrentDomain(projectId: string): Promise<DomainRow | null> {
  const { data } = await admin()
    .from("project_domains")
    .select("*")
    .eq("project_id", projectId)
    .eq("is_current", true)
    .maybeSingle();
  return (data as DomainRow | null) ?? null;
}

export async function listDomainHistory(projectId: string): Promise<DomainRow[]> {
  const { data } = await admin()
    .from("project_domains")
    .select("*")
    .eq("project_id", projectId)
    .order("created_at", { ascending: false });
  return (data as DomainRow[]) || [];
}

async function assertDomainFree(domain: string, projectId: string) {
  const { data } = await admin()
    .from("project_domains")
    .select("id, project_id")
    .eq("domain", domain)
    .eq("is_current", true)
    .maybeSingle();
  if (data && data.project_id !== projectId) {
    throw new Error("That domain is already connected to another Tablr restaurant.");
  }
}

export async function saveProjectDomain(opts: {
  projectId: string;
  ownerId: string;
  input: string;
  dnsProvider?: string;
  lookup?: DnsLookup;
}): Promise<DomainPublic> {
  const domain = parseCustomerDomain(opts.input);
  await assertDomainFree(domain, opts.projectId);

  const current = await getCurrentDomain(opts.projectId);
  const lookup = opts.lookup || liveDnsLookup;
  const detection = await detectProviders(domain, lookup);
  const dnsProvider =
    opts.dnsProvider || detection.dnsProvider?.id || null;
  const registrar = detection.registrar?.id || null;

  if (current && current.domain === domain) {
    const { data, error } = await admin()
      .from("project_domains")
      .update({
        registrar,
        dns_provider: dnsProvider,
        metadata: {
          ...(current.metadata || {}),
          nameservers: detection.nameservers,
          registrar_name: detection.registrarName,
        },
      })
      .eq("id", current.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return toPublic(data as DomainRow);
  }

  if (current) {
    await admin()
      .from("project_domains")
      .update({ is_current: false })
      .eq("id", current.id);
  }

  const token = newToken();
  const { data, error } = await admin()
    .from("project_domains")
    .insert({
      project_id: opts.projectId,
      owner_id: opts.ownerId,
      domain,
      www_domain: wwwHost(domain),
      registrar,
      dns_provider: dnsProvider,
      connection_method: "manual",
      verification_status: "awaiting_dns",
      ssl_status: "pending",
      target_status: "awaiting_dns",
      is_current: true,
      verification_token: token,
      metadata: {
        nameservers: detection.nameservers,
        registrar_name: detection.registrarName,
      },
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  await provisionHostHostname(domain);
  await provisionHostHostname(wwwHost(domain));

  return toPublic(data as DomainRow);
}

export async function verifyProjectDomain(
  projectId: string,
  lookup: DnsLookup = liveDnsLookup,
): Promise<DomainPublic> {
  const row = await getCurrentDomain(projectId);
  if (!row) throw new Error("Add a domain first.");
  const targets = hostingTargets();
  if (!targets) {
    throw new Error("Tablr hosting DNS targets are not configured.");
  }

  await admin()
    .from("project_domains")
    .update({
      verification_status: "verifying",
      last_verification_at: new Date().toISOString(),
    })
    .eq("id", row.id);

  const result = await verifyDomainDns({
    domain: row.domain,
    token: row.verification_token,
    targets,
    lookup,
  });

  let sslStatus: SslStatus = row.ssl_status;
  let sslError: string | undefined;
  if (result.ok) {
    const ssl = await probeSsl(row.domain);
    sslStatus = ssl.status;
    sslError = ssl.error;
    if (sslStatus !== "active") {
      const www = await probeSsl(row.www_domain);
      if (www.status === "active") sslStatus = "active";
      else sslError = sslError || www.error;
    }
  }

  const patch = {
    verification_status: result.ok
      ? ("verified" as const)
      : ("awaiting_dns" as const),
    ssl_status: result.ok ? sslStatus : row.ssl_status,
    target_status: result.ok ? "dns_verified" : "awaiting_dns",
    last_verification_at: new Date().toISOString(),
    last_verification_error: result.ok
      ? sslError || null
      : result.conflicts.join(" "),
    verified_at: result.ok ? new Date().toISOString() : row.verified_at,
    apex_observed: result.apexAddresses,
    www_observed: result.wwwTargets,
  };

  const { data, error } = await admin()
    .from("project_domains")
    .update(patch)
    .eq("id", row.id)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return toPublic(data as DomainRow);
}

export async function launchProjectDomain(projectId: string): Promise<DomainPublic> {
  const row = await getCurrentDomain(projectId);
  if (!row) throw new Error("Add a domain first.");
  if (row.verification_status !== "verified" && row.verification_status !== "live") {
    throw new Error("Verify DNS before going live.");
  }

  await admin()
    .from("project_domains")
    .update({
      verification_status: "live",
      target_status: "live",
      live_at: new Date().toISOString(),
    })
    .eq("id", row.id);

  await admin()
    .from("projects")
    .update({ status: PROJECT_STATUS.LIVE })
    .eq("id", projectId);

  const next = await getCurrentDomain(projectId);
  return toPublic(next);
}

export async function applyProviderDns(opts: {
  projectId: string;
  ownerId: string;
  providerId: ProviderId;
  apiToken: string;
}): Promise<DomainPublic> {
  const row = await getCurrentDomain(opts.projectId);
  if (!row) throw new Error("Add a domain first.");
  const targets = hostingTargets();
  if (!targets) throw new Error("Tablr hosting DNS targets are not configured.");
  const adapter = adapterFor(opts.providerId);
  if (!adapter) {
    throw new Error("This provider is connected manually. Use the DNS records below.");
  }

  const records = requiredRecords(row.domain, row.verification_token, targets);
  const result = await adapter.applyRecords({
    domain: row.domain,
    token: opts.apiToken,
    records,
  });
  if (!result.applied) throw new Error(result.message);

  const { data: existing } = await admin()
    .from("owner_connections")
    .select("id")
    .eq("owner_id", opts.ownerId)
    .eq("provider", "cloudflare")
    .maybeSingle();

  const conn = {
    owner_id: opts.ownerId,
    provider: "cloudflare" as const,
    status: "connected" as const,
    secret_ref: encryptSecret(opts.apiToken),
    metadata: { project_id: opts.projectId, domain: row.domain },
  };
  if (existing?.id) {
    await admin().from("owner_connections").update(conn).eq("id", existing.id);
  } else {
    await admin().from("owner_connections").insert(conn);
  }

  await admin()
    .from("project_domains")
    .update({
      connection_method: "adapter",
      dns_provider: opts.providerId,
      last_verification_error: null,
    })
    .eq("id", row.id);

  return verifyProjectDomain(opts.projectId);
}

export async function storedCloudflareToken(ownerId: string): Promise<string | null> {
  const { data } = await admin()
    .from("owner_connections")
    .select("status, secret_ref")
    .eq("owner_id", ownerId)
    .eq("provider", "cloudflare")
    .maybeSingle();
  if (!data || data.status !== "connected" || !data.secret_ref) return null;
  return decryptSecret(data.secret_ref);
}

export function isDomainParseError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as Error).name === "DomainParseError");
}
