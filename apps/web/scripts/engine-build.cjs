"use strict";

/**
 * Tablr build runner.
 *
 * Drives the autonomous engine for a single job:
 *   1. python scripts/extract_brand.py <url>   -> brand_colors.json
 *   2. node   scripts/generate.js              -> dist/
 *   3. node   scripts/build-css.js             -> compiled styles (best effort)
 *
 * Progress is streamed to <jobDir>/status.json while the child runs so the
 * loading bar moves with the generator instead of sitting at 20%.
 *
 * Usage: node engine-build.cjs <jobDir> <sourceUrl>
 */

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const jobDir = process.argv[2];
const sourceUrl = process.argv[3];

if (!jobDir || !sourceUrl) {
  console.error("usage: engine-build.cjs <jobDir> <sourceUrl>");
  process.exit(1);
}

const ENGINE_ROOT = (() => {
  const fromEnv = process.env.TABLR_ENGINE_ROOT;
  if (fromEnv) return path.resolve(fromEnv);
  const beside = path.resolve(__dirname, "..", "..", "engine");
  const named = path.resolve(__dirname, "..", "..", "Web-design-main");
  if (fs.existsSync(path.join(beside, "scripts", "generate.js"))) return beside;
  if (fs.existsSync(path.join(named, "scripts", "generate.js"))) return named;
  return beside;
})();
const PYTHON = process.platform === "win32" ? "python" : "python3";

fs.mkdirSync(jobDir, { recursive: true });
const logStream = fs.createWriteStream(path.join(jobDir, "build.log"), {
  flags: "a",
});

function writeStatus(patch) {
  const file = path.join(jobDir, "status.json");
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    current = {};
  }
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
}

const SCRAPE_RULES = [
  { re: /Fetching target page/i, pct: 24, stage: "Reading your current site" },
  { re: /linked stylesheets/i, pct: 26, stage: "Reading styles" },
  { re: /Jina Reader/i, pct: 32, stage: "Reading your pages" },
  { re: /Firecrawl/i, pct: 38, stage: "Crawling the rest of the site" },
  { re: /Enriching from venue/i, pct: 44, stage: "Collecting hours and contact" },
  { re: /Tavily/i, pct: 48, stage: "Finding your menu" },
  { re: /Gemini/i, pct: 52, stage: "Reading photos and menu" },
  { re: /Food photo/i, pct: 54, stage: "Collecting food photos" },
  { re: /Ordering-app/i, pct: 56, stage: "Reading online ordering" },
  { re: /Writing|Saved|brand_colors/i, pct: 58, stage: "Saving what we found" },
];

const STAGE_TIMEOUT_MS = {
  scraping: 5 * 60 * 1000,
  generating: 3 * 60 * 1000,
  polishing: 2 * 60 * 1000,
};

function run(cmd, args, progress) {
  const fromPct = progress.fromPct;
  const toPct = progress.toPct;
  const timeoutMs = progress.timeoutMs || STAGE_TIMEOUT_MS[progress.status] || 3 * 60 * 1000;
  return new Promise((resolve, reject) => {
    logStream.write(`\n$ ${cmd} ${args.join(" ")} (timeout ${Math.round(timeoutMs / 1000)}s)\n`);
    let pct = fromPct;
    let settled = false;
    writeStatus({
      status: progress.status,
      stage: progress.stage,
      pct,
    });

    const bump = (nextPct, nextStage) => {
      const capped = Math.min(Math.max(pct, nextPct), toPct - 1);
      if (capped <= pct && !nextStage) return;
      pct = capped;
      writeStatus({
        status: progress.status,
        stage: nextStage || progress.stage,
        pct,
      });
    };

    const child = spawn(cmd, args, {
      cwd: jobDir,
      env: process.env,
      windowsHide: true,
    });

    const killTimer = setTimeout(() => {
      if (settled) return;
      logStream.write(`\n[timeout] ${progress.status} exceeded ${Math.round(timeoutMs / 1000)}s — killing\n`);
      try { child.kill("SIGKILL"); } catch {}
    }, timeoutMs);

    const onChunk = (d) => {
      logStream.write(d);
      const text = d.toString();
      const marked = text.match(/\[tablr-progress\]\s+(\d+)\s+(.+)/);
      if (marked) {
        bump(Number(marked[1]), marked[2].trim());
        return;
      }
      for (const rule of progress.rules || []) {
        if (rule.re.test(text)) bump(rule.pct, rule.stage);
      }
    };

    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("error", (err) => {
      settled = true;
      clearTimeout(killTimer);
      clearInterval(heartbeat);
      reject(err);
    });

    const heartbeat = setInterval(() => {
      if (pct < toPct - 2) bump(pct + 1);
    }, 2000);

    child.on("close", (code, signal) => {
      settled = true;
      clearTimeout(killTimer);
      clearInterval(heartbeat);
      if (signal === "SIGKILL" || signal === "SIGTERM") {
        reject(new Error(`${progress.status} timed out after ${Math.round(timeoutMs / 1000)}s`));
      } else if (code === 0) {
        writeStatus({
          status: progress.status,
          stage: progress.doneStage || progress.stage,
          pct: toPct,
        });
        resolve();
      } else {
        reject(new Error(`${path.basename(cmd)} exited with code ${code}`));
      }
    });
  });
}

(async () => {
  try {
    await run(PYTHON, [path.join(ENGINE_ROOT, "scripts", "extract_brand.py"), sourceUrl], {
      status: "scraping",
      stage: "Reading your current site",
      fromPct: 20,
      toPct: 58,
      rules: SCRAPE_RULES,
    });

    await run("node", [path.join(ENGINE_ROOT, "scripts", "generate.js")], {
      status: "generating",
      stage: "Designing your new site",
      fromPct: 60,
      toPct: 86,
    });

    const buildCss = path.join(ENGINE_ROOT, "scripts", "build-css.js");
    if (fs.existsSync(buildCss)) {
      await run("node", [buildCss], {
        status: "polishing",
        stage: "Polishing the details",
        fromPct: 88,
        toPct: 94,
      }).catch((err) => {
        logStream.write(`\n[warn] build-css failed: ${err.message}\n`);
      });
    }

    const indexPath = path.join(jobDir, "dist", "index.html");
    if (!fs.existsSync(indexPath)) {
      throw new Error("Site generation did not produce dist/index.html");
    }

    writeStatus({
      status: "done",
      stage: "Your new site is ready",
      pct: 100,
      preview: "dist/index.html",
      error: undefined,
    });
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    logStream.write(`\n[error] ${message}\n`);
    writeStatus({ status: "failed", stage: "Build failed", error: message });
    process.exitCode = 1;
  } finally {
    logStream.end();
  }
})();
