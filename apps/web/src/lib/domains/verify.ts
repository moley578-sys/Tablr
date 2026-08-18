import { txtHost, wwwHost } from "@/lib/domains/parse";
import type { HostingTargets } from "@/lib/domains/hosting";

export type DnsLookup = {
  resolve4(host: string): Promise<string[]>;
  resolveCname(host: string): Promise<string[]>;
  resolveTxt(host: string): Promise<string[][]>;
  resolveNs(host: string): Promise<string[]>;
};

export type VerifyResult = {
  ok: boolean;
  message: string;
  apexAddresses: string[];
  wwwTargets: string[];
  txtFound: boolean;
  conflicts: string[];
  apexOk: boolean;
  wwwOk: boolean;
};

function empty(): string[] {
  return [];
}

function flattenTxt(rows: string[][]): string[] {
  return rows.map((parts) => parts.join(""));
}

function normHost(value: string) {
  return value.toLowerCase().replace(/\.$/, "");
}

export async function verifyDomainDns(opts: {
  domain: string;
  token: string;
  targets: HostingTargets;
  lookup: DnsLookup;
}): Promise<VerifyResult> {
  const { domain, token, targets, lookup } = opts;
  const conflicts: string[] = [];

  let apexAddresses: string[] = [];
  let apexCname: string[] = [];
  try {
    apexAddresses = await lookup.resolve4(domain);
  } catch {
    apexAddresses = empty();
  }
  try {
    apexCname = (await lookup.resolveCname(domain)).map(normHost);
  } catch {
    apexCname = empty();
  }

  let wwwTargets: string[] = [];
  try {
    wwwTargets = (await lookup.resolveCname(wwwHost(domain))).map(normHost);
  } catch {
    wwwTargets = empty();
  }

  let txtValues: string[] = [];
  try {
    txtValues = flattenTxt(await lookup.resolveTxt(txtHost(domain)));
  } catch {
    txtValues = empty();
  }

  const expectedA = new Set(targets.apexA);
  const extraA = apexAddresses.filter((ip) => !expectedA.has(ip));
  const missingA = targets.apexA.filter((ip) => !apexAddresses.includes(ip));
  const apexViaCname =
    apexCname.includes(normHost(targets.wwwCname)) && apexAddresses.length === 0;
  const apexOk =
    (missingA.length === 0 && extraA.length === 0 && apexAddresses.length > 0) ||
    apexViaCname;

  if (extraA.length) {
    conflicts.push(
      `Extra A records still point ${domain} at ${extraA.join(", ")}. Remove records that are not Tablr's.`,
    );
  }

  const wwwOk = wwwTargets.includes(normHost(targets.wwwCname));
  const txtFound = txtValues.includes(token);

  const problems: string[] = [];
  if (!txtFound) problems.push("Add the Tablr verification TXT record.");
  if (!apexOk) {
    problems.push(
      apexAddresses.length
        ? `${domain} is not pointing only at Tablr yet.`
        : `${domain} does not resolve to Tablr yet.`,
    );
  }
  if (!wwwOk) {
    problems.push(
      wwwTargets.length
        ? `www.${domain} is not pointing at Tablr yet.`
        : `www.${domain} does not have the Tablr CNAME yet.`,
    );
  }
  problems.push(...conflicts);

  if (!problems.length) {
    return {
      ok: true,
      message: "DNS detected.",
      apexAddresses,
      wwwTargets,
      txtFound,
      conflicts,
      apexOk,
      wwwOk,
    };
  }

  return {
    ok: false,
    message: "DNS configuration is incomplete.",
    apexAddresses,
    wwwTargets,
    txtFound,
    conflicts: problems,
    apexOk,
    wwwOk,
  };
}
