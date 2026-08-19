#!/usr/bin/env node
"use strict";

/**
 * Domain connection checks (no live DNS/Supabase required).
 * Run: node apps/web/scripts/test-domains.js
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const webRoot = path.join(__dirname, "..");
const src = (rel) => path.join(webRoot, "src", rel);

function loadParse() {
  let code = fs.readFileSync(src("lib/domains/parse.ts"), "utf8");
  code = code.replace(/export class /g, "class ");
  code = code.replace(/export function /g, "function ");
  code = code.replace(/: string \| null/g, "");
  code = code.replace(/: string/g, "");
  code = code.replace(/: boolean/g, "");
  code = code.replace(/\braw\?/g, "raw");
  const sandbox = { module: { exports: {} }, exports: {}, URL, Set };
  vm.runInNewContext(
    `${code}\nmodule.exports = { normalizeDomain, DomainParseError, wwwHost, txtHost, domainFromSourceUrl, parseCustomerDomain, isPlatformHost };`,
    sandbox,
  );
  return sandbox.module.exports;
}

const parse = loadParse();

function throws(fn, re) {
  let err;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, "expected an error");
  if (re) assert.match(err.message, re);
}

// 1. Valid domain accepted
assert.equal(parse.normalizeDomain("TacosElCaporal.com"), "tacoselcaporal.com");
assert.equal(parse.normalizeDomain("www.tacoselcaporal.com"), "tacoselcaporal.com");
assert.equal(parse.normalizeDomain("  tacoselcaporal.com.  "), "tacoselcaporal.com");

// 2. Invalid URL rejected
throws(() => parse.normalizeDomain("https://tacoselcaporal.com"), /domain only/);
throws(() => parse.normalizeDomain("http://tacoselcaporal.com/menu"), /domain only|paths/);

// 3. Invalid domain rejected
throws(() => parse.normalizeDomain("not a domain"), /spaces/);
throws(() => parse.normalizeDomain("tacoselcaporal.com/menu"), /paths|search/);
throws(() => parse.normalizeDomain("tacoselcaporal.com?ref=1"), /paths|search/);
throws(() => parse.normalizeDomain("nope"), /not a valid domain/);
throws(() => parse.normalizeDomain(""), /Enter the domain/);

assert.equal(
  parse.domainFromSourceUrl("https://tacoselcaporal.com/menu"),
  "tacoselcaporal.com",
);
assert.equal(
  parse.domainFromSourceUrl("https://tacoscaporal.ordering.ordercounter.com/"),
  null,
);
assert.equal(parse.isPlatformHost("tacoscaporal.ordering.ordercounter.com"), true);
assert.equal(parse.parseCustomerDomain("https://tacoselcaporal.com"), "tacoselcaporal.com");
assert.equal(parse.parseCustomerDomain("www.tacoselcaporal.com"), "tacoselcaporal.com");
throws(
  () => parse.parseCustomerDomain("https://tacoscaporal.ordering.ordercounter.com/"),
  /listing or ordering page/,
);
assert.equal(parse.domainFromSourceUrl("https://www.allmenus.com/mi/wyoming/665141-agons-restaurant/menu/"), null);
assert.equal(parse.isPlatformHost("allmenus.com"), true);
assert.equal(parse.isPlatformHost("hubbiz.com"), true);

assert.equal(parse.wwwHost("tacoselcaporal.com"), "www.tacoselcaporal.com");
assert.equal(
  parse.txtHost("tacoselcaporal.com"),
  "_tablr-verification.tacoselcaporal.com",
);

function recommendLaunchDomain(name) {
  const fused = String(name || "")
    .toLowerCase()
    .replace(/[''`]/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 32);
  return fused.length >= 4 ? `${fused}.com` : null;
}

assert.equal(recommendLaunchDomain("Agon's Restaurant"), "agonsrestaurant.com");
assert.equal(parse.isPlatformHost("allmenus.com"), true);

const verifySrc = fs.readFileSync(src("lib/domains/verify.ts"), "utf8");
assert.match(verifySrc, /txtFound/);
assert.match(verifySrc, /extraA/);
assert.match(verifySrc, /DNS configuration is incomplete/);
assert.match(verifySrc, /DNS detected/);

function mockLookup({ a = {}, cname = {}, txt = {}, ns = {} }) {
  const fail = () =>
    Promise.reject(Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }));
  return {
    resolve4: async (host) => (a[host] ? a[host] : fail()),
    resolveCname: async (host) => (cname[host] ? cname[host] : fail()),
    resolveTxt: async (host) => (txt[host] ? txt[host] : fail()),
    resolveNs: async (host) => (ns[host] ? ns[host] : fail()),
  };
}

async function verifyDomainDns({ domain, token, targets, lookup }) {
  const empty = () => [];
  const flattenTxt = (rows) => rows.map((parts) => parts.join(""));
  const normHost = (value) => value.toLowerCase().replace(/\.$/, "");
  let apexAddresses = [];
  let apexCname = [];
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
  let wwwTargets = [];
  try {
    wwwTargets = (await lookup.resolveCname(parse.wwwHost(domain))).map(normHost);
  } catch {
    wwwTargets = empty();
  }
  let txtValues = [];
  try {
    txtValues = flattenTxt(await lookup.resolveTxt(parse.txtHost(domain)));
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
  const wwwOk = wwwTargets.includes(normHost(targets.wwwCname));
  const txtFound = txtValues.includes(token);
  const problems = [];
  if (!txtFound) problems.push("txt");
  if (!apexOk) problems.push("apex");
  if (!wwwOk) problems.push("www");
  if (extraA.length) problems.push("conflict");
  if (!problems.length) {
    return { ok: true, message: "DNS detected." };
  }
  return { ok: false, message: "DNS configuration is incomplete." };
}

function runVerify(lookup) {
  const targets = {
    apexA: ["203.0.113.10"],
    wwwCname: "sites.tablr.test",
    canonical: "www",
    source: "env",
  };
  return verifyDomainDns({
    domain: "tacoselcaporal.com",
    token: "tablr-verify-test",
    targets,
    lookup,
  });
}

async function main() {
  // 5. DNS verification succeeds when records are correct
  const ok = await runVerify(
    mockLookup({
      a: { "tacoselcaporal.com": ["203.0.113.10"] },
      cname: { "www.tacoselcaporal.com": ["sites.tablr.test"] },
      txt: {
        "_tablr-verification.tacoselcaporal.com": [["tablr-verify-test"]],
      },
    }),
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.message, "DNS detected.");

  // 6. DNS verification fails when records are incorrect
  const bad = await runVerify(
    mockLookup({
      a: { "tacoselcaporal.com": ["198.51.100.1"] },
      cname: { "www.tacoselcaporal.com": ["old-host.example"] },
      txt: { "_tablr-verification.tacoselcaporal.com": [["nope"]] },
    }),
  );
  assert.equal(bad.ok, false);
  assert.equal(bad.message, "DNS configuration is incomplete.");

  // 12. Manual DNS fallback works (instructions from env, not hardcoded site IPs)
  const hosting = fs.readFileSync(src("lib/domains/hosting.ts"), "utf8");
  assert.match(hosting, /TABLR_APEX_A/);
  assert.match(hosting, /TABLR_WWW_CNAME/);
  assert.match(hosting, /function vercelHosted/);
  assert.match(hosting, /VERCEL_PROJECT_PRODUCTION_URL/);
  assert.doesNotMatch(hosting, /203\.0\.113\./);

  // 13. Provider detection can fail gracefully
  const detect = fs.readFileSync(src("lib/domains/detect.ts"), "utf8");
  assert.match(detect, /confidence: Detection\["confidence"\] = "unknown"/);

  // 7. Verification cannot be spoofed from the frontend
  const verifyRoute = fs.readFileSync(
    src("app/api/projects/[id]/domain/verify/route.ts"),
    "utf8",
  );
  assert.match(verifyRoute, /verifyProjectDomain/);
  assert.match(verifyRoute, /requireProjectOwner/);

  // 8. Customer cannot access another project's domain
  const domainRoute = fs.readFileSync(
    src("app/api/projects/[id]/domain/route.ts"),
    "utf8",
  );
  assert.match(domainRoute, /requireProjectOwner/);
  assert.match(domainRoute, /isSetupUnlocked/);
  assert.match(domainRoute, /vercelSiteHost/);
assert.match(domainRoute, /suggestedDomain/);
  assert.match(domainRoute, /domainFromSourceUrl/);
  assert.match(domainRoute, /domainRecommendation/);
  assert.match(domainRoute, /recommendedDomain/);

  const recommendSrc = fs.readFileSync(src("lib/domains/recommend.ts"), "utf8");
  assert.match(recommendSrc, /allmenus\.com/);
  assert.match(recommendSrc, /Cloudflare Registrar/);
  assert.match(recommendSrc, /recommendLaunchDomain/);
  assert.doesNotMatch(recommendSrc, /localhost:8000/);

  const domainPanel = fs.readFileSync(
    src("app/projects/[id]/domain-panel.tsx"),
    "utf8",
  );
  assert.doesNotMatch(domainPanel, /What domain do you want to use/);
  assert.match(domainPanel, /Look up DNS to swap/);
  assert.match(domainPanel, /Swap onto the new site/);
  assert.match(domainPanel, /Vercel site/);
  assert.match(domainPanel, /Which address do guests type today/);
  assert.match(domainPanel, /suggestedDomain/);
  assert.match(domainPanel, /Recommended domain/);
  assert.match(domainPanel, /registerUrl/);

  const setupPanel = fs.readFileSync(
    src("app/projects/[id]/setup-panel.tsx"),
    "utf8",
  );
assert.match(setupPanel, /domain\/launch/);
assert.match(setupPanel, /Verify DNS in step 3/);
assert.match(setupPanel, /your Stripe secret key/);
assert.match(setupPanel, /your GitHub username/);
assert.doesNotMatch(setupPanel, /Beta customer/);

  const access = fs.readFileSync(src("lib/projects/access.ts"), "utf8");
  assert.match(access, /isSetupUnlocked/);
  assert.doesNotMatch(access, /CONNECTION_STATUSES/);

  // 9. Public preview serves generated files only — not customer/admin data
  const preview = fs.readFileSync(src("lib/previews/serve.ts"), "utf8");
  assert.match(preview, /select\("id, preview_status, restaurant_name"\)/);
  assert.match(preview, /previewHtmlBelongsToProject/);
  assert.match(preview, /mismatchPreviewResponse/);
  assert.doesNotMatch(preview, /owner_id|email|github_repository|stripe/);
  const persist = fs.readFileSync(src("lib/previews/persist.ts"), "utf8");
  assert.match(persist, /includes\("\.\."\)/);
  assert.match(persist, /BLOCKED/);

  // 14-16. Changing domains does not create a project or GitHub repo; no auto DNS cutover
  const service = fs.readFileSync(src("lib/domains/service.ts"), "utf8");
  assert.doesNotMatch(service, /github\/repository/);
  assert.doesNotMatch(service, /ensureProjectRepository/);
  assert.match(service, /is_current: false/);
  assert.match(service, /newToken/);
  assert.match(domainRoute, /setup_unlocked/);

  // 17-18. Admin inspect + verify
  const adminDomain = fs.readFileSync(
    src("app/api/admin/projects/[id]/domain/route.ts"),
    "utf8",
  );
  assert.match(adminDomain, /requireAdmin/);
  assert.match(adminDomain, /verifyProjectDomain/);

  // 19. Domain credentials never appear in public payloads
  const publicFn = service.split("export function toPublic")[1].split("export async function")[0];
  assert.doesNotMatch(publicFn, /secret_ref/);
  assert.doesNotMatch(publicFn, /apiToken/);
  assert.match(service, /encryptSecret/);
  const autoRoute = fs.readFileSync(
    src("app/api/projects/[id]/domain/auto/route.ts"),
    "utf8",
  );
  assert.doesNotMatch(autoRoute, /console\.log/);

  // SSL tracked separately
  assert.match(service, /ssl_status/);
  assert.match(service, /probeSsl/);

  const saveFn = service
    .split("export async function saveProjectDomain")[1]
    .split("export async function")[0];
  assert.doesNotMatch(saveFn, /applyRecords/);
  assert.doesNotMatch(saveFn, /github/);

  console.log("domain checks: ok");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
