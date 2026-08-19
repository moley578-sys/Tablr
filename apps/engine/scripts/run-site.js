#!/usr/bin/env node
"use strict";

/**
 * Standalone engine run — same extract + generate Tablr uses, no Next/Supabase.
 *
 *   npm run site -- https://www.mittenbrewing.com
 *
 * Writes jobs/<id>/dist and copies it to ./dist for http://localhost:8000/dist/
 */

const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const url = String(process.argv[2] || "").trim();
if (!url) {
  console.error("usage: npm run site -- https://restaurant-site.com");
  process.exit(1);
}

const host = (() => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname
      .replace(/^www\./, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .slice(0, 40);
  } catch {
    return "restaurant";
  }
})();
const jobId = `${host}-${crypto.randomBytes(3).toString("hex")}`;
const jobDir = path.join(ROOT, "jobs", jobId);
const PYTHON = process.platform === "win32" ? "python" : "python3";

fs.mkdirSync(jobDir, { recursive: true });
const log = fs.createWriteStream(path.join(jobDir, "build.log"), { flags: "a" });

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    log.write(`\n$ ${cmd} ${args.join(" ")}\n`);
    const child = spawn(cmd, args, {
      cwd: jobDir,
      env: {
        ...process.env,
        STRIPE_PAYMENT_LINK: "",
        TABLR_CHECKOUT_URL: "",
        BUSINESS_NAME: "",
        USP: "",
        CONTACT_EMAIL: "",
        FORMSPREE_HASH: "",
      },
      windowsHide: true,
    });
    child.stdout.on("data", (d) => {
      log.write(d);
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      log.write(d);
      process.stderr.write(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(cmd)} exited with code ${code}`));
    });
  });
}

(async () => {
  console.log(`[engine] job ${jobId}`);
  console.log(`[engine] source ${url}`);
  await run(PYTHON, [path.join(ROOT, "scripts", "extract_brand.py"), url]);
  await run("node", [path.join(ROOT, "scripts", "generate.js")]);
  const buildCss = path.join(ROOT, "scripts", "build-css.js");
  if (fs.existsSync(buildCss)) {
    await run("node", [buildCss]).catch((err) => {
      console.warn(`[engine] build-css skipped: ${err.message}`);
    });
  }
  const indexPath = path.join(jobDir, "dist", "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error("Generation did not produce dist/index.html");
  }
  const distRoot = path.join(ROOT, "dist");
  fs.rmSync(distRoot, { recursive: true, force: true });
  fs.cpSync(path.join(jobDir, "dist"), distRoot, { recursive: true });
  console.log(`[engine] preview file://${indexPath}`);
  console.log(`[engine] if the control center is running:`);
  console.log(`         http://localhost:8000/jobs/${jobId}/dist/index.html`);
  console.log(`         http://localhost:8000/dist/index.html`);
})().catch((err) => {
  console.error(`[engine] ${err.message || err}`);
  process.exit(1);
});
