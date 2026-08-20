const express = require('express');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const cors = require('cors');
const JSZip = require('jszip');
require('dotenv').config();

// Import new autonomous services
const IntakeService = require('./src/services/intake_service');
const FailoverService = require('./src/services/failover_service');
const PipelineService = require('./src/services/pipeline_service');

const app = express();
const PORT = process.env.PORT || 8000;
const ROOT = __dirname;
const JOBS_DIR = path.join(ROOT, 'jobs');

if (!fs.existsSync(JOBS_DIR)) fs.mkdirSync(JOBS_DIR, { recursive: true });

// Initialize autonomous services
const intakeService = new IntakeService();
const failoverService = new FailoverService();
const pipelineService = new PipelineService();

app.use(cors());
app.use(express.json());

// Security: Only serve allowed directories
app.use('/css', express.static(path.join(ROOT, 'css')));
app.use('/js', express.static(path.join(ROOT, 'js')));
app.use('/dist', express.static(path.join(ROOT, 'dist')));
app.use('/jobs', express.static(JOBS_DIR));
app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'index.html')));

/** Helper: Generate UUID (v4) */
function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

let _pythonBin = null;
function resolvePython() {
  if (_pythonBin) return _pythonBin;
  if (process.platform === 'win32') { _pythonBin = 'python'; return _pythonBin; }
  const { execFileSync } = require('child_process');
  for (const c of ['python3', 'python3.11', 'python']) {
    try { execFileSync(c, ['--version'], { stdio: 'ignore' }); _pythonBin = c; return c; } catch { /* next */ }
  }
  _pythonBin = 'python3';
  return _pythonBin;
}

/** Helper for executing scripts with promise */
function runScript(
  cmd,
  args,
  env = process.env,
  cwd = ROOT,
  timeoutMs = 180000,
) {
  let finalCmd = cmd;
  if (cmd === 'python3') {
    finalCmd = resolvePython();
  }

  const childEnv = {
    ...env,
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
  };

  return new Promise((resolve, reject) => {
    execFile(
      finalCmd,
      args,
      {
        env: childEnv,
        cwd,
        maxBuffer: 32 * 1024 * 1024,
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
      },
      (err, stdout, stderr) => {
        if (err) {
          const timedOut = Boolean(err.killed) || /TIMEOUT|timed out/i.test(String(err.message || ''));
          reject({
            err,
            stderr:
              stderr ||
              (timedOut
                ? `Script timed out after ${timeoutMs}ms`
                : err.message),
            stdout,
            message: timedOut
              ? `Script timed out after ${Math.round(timeoutMs / 1000)}s`
              : err.message,
          });
          return;
        }
        resolve({ stdout, stderr });
      },
    );
  });
}

/** Robustly extract JSON from script output */
function extractJson(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        return JSON.parse(line);
      } catch (e) {
        /* continue */
      }
    }
  }
  const fromNewline = text.lastIndexOf('\n{');
  const start =
    fromNewline >= 0 ? fromNewline + 1 : text.startsWith('{') ? 0 : -1;
  if (start >= 0) {
    try {
      return JSON.parse(text.slice(start));
    } catch (e) {
      /* continue */
    }
  }
  return null;
}

/**
 * Centralized Pipeline Controller
 */
app.post('/api/pipeline/stage/:id', async (req, res) => {
  const stageId = parseInt(req.params.id);
  const { url, industry } = req.body;
  let { job_uuid } = req.body;

  if (!url && stageId === 1) {
    return res.status(400).json({ error: 'URL is required for initial stage' });
  }

  try {
    if (stageId === 1 && !job_uuid) {
      job_uuid = generateUUID();
    }

    if (!job_uuid) {
      return res
        .status(400)
        .json({ error: 'job_uuid is required for subsequent stages' });
    }

    const jobPath = path.join(JOBS_DIR, job_uuid);
    if (!fs.existsSync(jobPath)) {
      if (stageId === 1) {
        fs.mkdirSync(jobPath, { recursive: true });
      } else {
        return res
          .status(404)
          .json({ error: 'Job directory not found. Start with Stage 1.' });
      }
    }

    const apiKeys = {
      FIRECRAWL_API_KEY:
        req.body.firecrawl_key || process.env.FIRECRAWL_API_KEY || '',
      GEMINI_API_KEY: req.body.gemini_key || process.env.GEMINI_API_KEY || '',
      TAVILY_API_KEY: req.body.tavily_key || process.env.TAVILY_API_KEY || '',
      GITHUB_TOKEN: req.body.github_token || process.env.GITHUB_TOKEN || '',
      GITHUB_REPO: req.body.github_repo || process.env.GITHUB_REPO || '',
    };

    const env = { ...process.env, ...apiKeys };

    switch (stageId) {
      case 1: {
        // Brand Extraction
        console.log(`[*] Stage 1: Extraction for ${url} (Job: ${job_uuid})`);
        const { stdout } = await runScript(
          'python3',
          [path.join(ROOT, 'scripts/extract_brand.py'), url],
          env,
          jobPath,
          300000,
        );
        const data = extractJson(stdout);
        if (!data)
          throw new Error('Failed to extract brand data from script output.');
        return res.json({ success: true, job_uuid, data: data, logs: stdout });
      }

      case 2: {
        // Competitor Analysis
        console.log(
          `[*] Stage 2: Competitor Analysis for ${url} (Job: ${job_uuid})`,
        );
        const brandPathStage2 = path.join(jobPath, 'brand_colors.json');
        const nicheFromBrand = (() => {
          try {
            const brand = JSON.parse(fs.readFileSync(brandPathStage2, 'utf8'));
            return brand.niche || brand.detected_industry || 'food';
          } catch (_) {
            return 'food';
          }
        })();
        const { stdout } = await runScript(
          'node',
          [
            path.join(ROOT, 'scripts/analyze_competitors.js'),
            url,
            industry && industry !== 'default' ? industry : nicheFromBrand,
          ],
          env,
          jobPath,
        );
        const data = extractJson(stdout);
        if (!data)
          throw new Error(
            'Failed to extract competitor analysis from script output.',
          );
        return res.json({ success: true, job_uuid, data: data, logs: stdout });
      }

      case 3: {
        // Site Generation
        console.log(
          `[*] Stage 3: Site Generation for ${url} (Job: ${job_uuid})`,
        );
        const brandPath = path.join(jobPath, 'brand_colors.json');
        if (!fs.existsSync(brandPath))
          throw new Error('Brand data missing. Run Stage 1 first.');

        const brandData = JSON.parse(fs.readFileSync(brandPath, 'utf8'));
        const businessName =
          brandData.brand_entities?.name ||
          brandData.niche_label ||
          'Your Business';
        const rawEmail = (
          brandData.brand_entities?.contact?.email ||
          req.body.contact_email ||
          ''
        ).trim();
        const fakeEmail =
          !rawEmail ||
          /hello@|example\.com|ordercounter\.com|weebly\.com|allmenus\.com|hubbiz\.com|grubhub\.com|doordash\.com|ubereats\.com/i.test(
            rawEmail,
          );
        const sourceUrl =
          brandData.target_url ||
          brandData.source_url ||
          brandData.requested_url ||
          url ||
          '';
        const genEnv = {
          ...process.env,
          ...apiKeys,
          BUSINESS_NAME: businessName,
          USP: brandData.brand_entities?.usp || '',
          CONTACT_EMAIL: fakeEmail ? '' : rawEmail,
          FORMSPREE_HASH: req.body.formspree_hash || '',
          SOURCE_URL: sourceUrl,
          TARGET_URL: sourceUrl,
        };

        const { stdout: genStdout } = await runScript(
          'node',
          [path.join(ROOT, 'scripts/generate.js')],
          genEnv,
          jobPath,
          300000,
        );

        await runScript(
          'node',
          [path.join(ROOT, 'scripts/build-css.js')],
          genEnv,
          jobPath,
        );

        return res.json({
          success: true,
          job_uuid,
          previewUrl: `/jobs/${job_uuid}/dist/index.html`,
          logs: genStdout,
        });
      }

      case 4: {
        // Visual Polish
        console.log(`[*] Stage 4: Visual Polish (Job: ${job_uuid})`);
        const { stdout } = await runScript(
          'node',
          [path.join(ROOT, 'scripts/polish.js')],
          env,
          jobPath,
        );
        const data = extractJson(stdout);
        return res.json({
          success: true,
          job_uuid,
          data: data || { status: 'polished' },
          logs: stdout,
        });
      }

      case 5: {
        // Self-Fixing Critique + deterministic source-menu reconciliation.
        console.log(
          `[*] Stage 5: Critique + Menu Verification (Job: ${job_uuid})`,
        );
        const { stdout: critiqueStdout } = await runScript(
          'node',
          [path.join(ROOT, 'scripts/critique.js')],
          env,
          jobPath,
        );
        const critiqueData = extractJson(critiqueStdout) || {
          status: 'critique_passed',
        };
        let menuVerification = null;
        let verifierLogs = '';
        try {
          const { stdout } = await runScript(
            'node',
            [path.join(ROOT, 'scripts/menu-verifier.js'), '--json'],
            env,
            jobPath,
          );
          verifierLogs = stdout;
          menuVerification = extractJson(stdout);
        } catch (verifierError) {
          verifierLogs = `${verifierError.stdout || ''}${verifierError.stderr || ''}`;
          menuVerification = extractJson(verifierError.stdout || '') || {
            passed: false,
            critical: [
              {
                message:
                  verifierError.message || 'Menu verification could not run',
              },
            ],
          };
        }
        if (!menuVerification?.passed) {
          const failures = (menuVerification?.critical || [])
            .slice(0, 3)
            .map((issue) => issue.message || String(issue))
            .join('; ');
          return res.status(422).json({
            error:
              'Menu verification failed — source and modernized menus do not match.',
            details:
              failures ||
              'See dist/menu-verification.json for the reconciliation report.',
            job_uuid,
            data: { ...critiqueData, menu_verification: menuVerification },
            logs: `${critiqueStdout}\n${verifierLogs}`,
          });
        }
        return res.json({
          success: true,
          job_uuid,
          data: { ...critiqueData, menu_verification: menuVerification },
          logs: `${critiqueStdout}\n${verifierLogs}`,
        });
      }

      case 6: {
        // Final Validation & Delivery Bundle
        console.log(
          `[*] Stage 6: Packaging Delivery Bundle (Job: ${job_uuid})`,
        );
        const zip = new JSZip();
        const distPath = path.join(jobPath, 'dist');

        if (!fs.existsSync(distPath))
          throw new Error('Build artifacts missing. Run Stage 3 first.');

        // Fail-closed quality gate before shipping. The live server path
        // previously packaged a ZIP without ever running the gate; now a
        // failing gate blocks delivery unless explicitly bypassed.
        let qualityGate = null;
        try {
          const { stdout: gateStdout } = await runScript(
            'node',
            [path.join(ROOT, 'scripts/quality-gate.js'), '--json'],
            env,
            jobPath,
          );
          qualityGate = extractJson(gateStdout);
        } catch (gateErr) {
          qualityGate = extractJson(gateErr.stdout || '') || {
            passed: false,
            error: (
              gateErr.stderr ||
              gateErr.message ||
              'quality-gate failed'
            ).slice(0, 300),
          };
        }
        const gatePassed = !!(qualityGate && qualityGate.passed);
        const bypassGate =
          req.body.skip_quality_gate === true ||
          process.env.ALLOW_UNGATED_DELIVERY === '1';
        if (!gatePassed && !bypassGate) {
          const menuFailures = (qualityGate?.menu_verification?.critical || [])
            .slice(0, 3)
            .map((issue) => issue.message || String(issue))
            .join('; ');
          return res.status(422).json({
            error: 'Quality gate failed — delivery blocked.',
            details:
              menuFailures ||
              (qualityGate?.critical || []).slice(0, 3).join('; ') ||
              'Final validation failed.',
            job_uuid,
            quality_gate: qualityGate,
            hint: 'Fix the critical issues (or set ALLOW_UNGATED_DELIVERY=1 to override).',
          });
        }

        const files = fs.readdirSync(distPath);
        files.forEach((file) => {
          const content = fs.readFileSync(path.join(distPath, file));
          zip.file(file, content);
        });

        const buffer = await zip.generateAsync({ type: 'nodebuffer' });
        const bundlePath = path.join(jobPath, 'delivery_bundle.zip');
        fs.writeFileSync(bundlePath, buffer);

        let githubResult = null;
        if (apiKeys.GITHUB_TOKEN && apiKeys.GITHUB_REPO) {
          console.log(`[*] Live Mode: Pushing to GitHub (Job: ${job_uuid})`);
          try {
            const { stdout: syncStdout } = await runScript(
              'node',
              [path.join(ROOT, 'scripts/github_sync.js')],
              env,
              jobPath,
            );
            githubResult = extractJson(syncStdout);
          } catch (err) {
            console.error('[GitHub Sync Error]', err.message);
          }
        }

        return res.json({
          success: true,
          job_uuid,
          bundleUrl: `/api/download/bundle?job_uuid=${job_uuid}`,
          github: githubResult,
          quality_gate: qualityGate,
          quality_gate_bypassed: !gatePassed && bypassGate,
          message: 'Delivery bundle generated successfully.',
        });
      }

      default:
        return res.json({
          success: true,
          message: `Stage ${stageId} completed (logic-only).`,
        });
    }
  } catch (error) {
    console.error(`[Stage ${stageId} Error]`, error.stderr || error.message);
    res.status(500).json({
      error: `Stage ${stageId} failed`,
      details: error.stderr || error.message,
      logs: error.stdout || '',
    });
  }
});

/** Download Delivery Bundle */
app.get('/api/download/bundle', (req, res) => {
  const { job_uuid } = req.query;
  if (!job_uuid) return res.status(400).send('job_uuid is required');

  const bundlePath = path.join(JOBS_DIR, job_uuid, 'delivery_bundle.zip');
  if (fs.existsSync(bundlePath)) {
    res.download(bundlePath, `autonomous_design_${job_uuid}.zip`);
  } else {
    res.status(404).send('Bundle not found');
  }
});

/** Basic engine status */
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    scripts: {
      extract: fs.existsSync(path.join(ROOT, 'scripts/extract_brand.py')),
      generate: fs.existsSync(path.join(ROOT, 'scripts/generate.js')),
      analyze: fs.existsSync(path.join(ROOT, 'scripts/analyze_competitors.js')),
    },
    services: {
      intake: !!intakeService,
      failover: !!failoverService,
      pipeline: !!pipelineService,
    },
  });
});

/**
 * Autonomous Intake Endpoint
 */
app.post('/api/autonomous/intake', async (req, res) => {
  try {
    const { url, businessDescription, options } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });
    if (!businessDescription)
      return res
        .status(400)
        .json({ error: 'Business description is required' });

    console.log(`[Autonomous Intake] Processing: ${url}`);
    const result = await intakeService.processIntake(
      url,
      businessDescription,
      options,
    );
    res.json({ success: true, data: result.data, metadata: result.metadata });
  } catch (error) {
    console.error('[Autonomous Intake Error]', error.message);
    res.status(error.statusCode || 503).json({
      error: 'Autonomous intake failed',
      details: error.message,
      service: error.service,
    });
  }
});

/**
 * Failover Extraction Endpoint
 */
app.post('/api/failover/extract', async (req, res) => {
  try {
    const { url, options } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });

    console.log(`[Failover Extract] Processing: ${url}`);
    const result = await failoverService.extractWithFailover(url, options);
    res.json({ success: true, data: result.data, metadata: result.metadata });
  } catch (error) {
    console.error('[Failover Extract Error]', error.message);
    res.status(error.statusCode || 503).json({
      error: 'Failover extraction failed',
      details: error.message,
      service: error.service,
    });
  }
});

/**
 * Autonomous Pipeline Endpoint
 */
app.post('/api/autonomous/pipeline', async (req, res) => {
  try {
    const { url, businessDescription, submitter, options } = req.body;
    if (!url) return res.status(400).json({ error: 'URL is required' });
    if (!businessDescription)
      return res
        .status(400)
        .json({ error: 'Business description is required' });

    console.log(`[Autonomous Pipeline] Executing for: ${url}`);
    const result = await pipelineService.executePipeline(
      url,
      businessDescription,
      submitter,
      options,
    );
    res.json({ success: true, data: result.data, metadata: result.metadata });
  } catch (error) {
    console.error('[Autonomous Pipeline Error]', error.message);
    res.status(error.statusCode || 503).json({
      error: 'Autonomous pipeline failed',
      details: error.message,
      service: error.service,
    });
  }
});

/**
 * Service Configuration Validation
 */
app.get('/api/services/validate', async (req, res) => {
  try {
    const intakeValid = await intakeService.validateConfiguration();
    const failoverValid = await failoverService.validateConfiguration();
    const pipelineValid = await pipelineService.validatePipelineConfiguration();
    res.json({
      success: true,
      services: {
        intake: intakeValid,
        failover: failoverValid,
        pipeline: pipelineValid,
      },
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Service Validation Error]', error.message);
    res
      .status(503)
      .json({ error: 'Service validation failed', details: error.message });
  }
});

/**
 * Remote build endpoint — called by the Vercel-deployed platform.
 * Respond immediately, then run on a serialized queue so concurrent extracts
 * do not OOM the Railway box and leave jobs stuck at scraping / 25%.
 */
let remoteBuildChain = Promise.resolve();
const activeProjectBuilds = new Map();

function enqueueRemoteBuild(work) {
  const run = remoteBuildChain.then(work, work);
  remoteBuildChain = run.catch((err) => {
    console.error('[remote-build] queue error:', err?.message || err);
  });
  return run;
}

app.post('/api/remote-build', async (req, res) => {
  const { url, job_id, project_id, supabase_url, supabase_service_key } =
    req.body;
  if (!url || !job_id || !project_id) {
    return res
      .status(400)
      .json({ error: 'url, job_id, and project_id are required' });
  }

  if (!supabase_url || !supabase_service_key) {
    console.error(
      '[remote-build] Missing supabase_url/supabase_service_key — progress will not sync',
    );
  }

  const jobPath = path.join(JOBS_DIR, job_id);
  fs.mkdirSync(jobPath, { recursive: true });
  fs.writeFileSync(
    path.join(jobPath, 'status.json'),
    JSON.stringify(
      {
        status: 'queued',
        stage: 'Accepted — waiting for engine slot',
        pct: 8,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );

  // Respond immediately — the build runs in the background queue
  res.json({ accepted: true, job_id, queued: true });

  const updateSupabase = async (table, match, data) => {
    if (!supabase_url || !supabase_service_key) return false;
    try {
      const qs = Object.entries(match)
        .map(([k, v]) => `${k}=eq.${encodeURIComponent(v)}`)
        .join('&');
      const response = await fetch(`${supabase_url}/rest/v1/${table}?${qs}`, {
        method: 'PATCH',
        headers: {
          apikey: supabase_service_key,
          Authorization: `Bearer ${supabase_service_key}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(data),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        console.error(
          `[remote-build] Supabase ${table} PATCH ${response.status}:`,
          text.slice(0, 300),
        );
        return false;
      }
      return true;
    } catch (err) {
      console.error(
        `[remote-build] Supabase update failed (${table}):`,
        err.message,
      );
      return false;
    }
  };

  const uploadToStorage = async (filePath, storagePath) => {
    if (!supabase_url || !supabase_service_key) return;
    try {
      const body = fs.readFileSync(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const types = {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.webp': 'image/webp',
        '.ico': 'image/x-icon',
      };
      await fetch(
        `${supabase_url}/storage/v1/object/site-artifacts/${storagePath}`,
        {
          method: 'POST',
          headers: {
            apikey: supabase_service_key,
            Authorization: `Bearer ${supabase_service_key}`,
            'Content-Type': types[ext] || 'application/octet-stream',
            'x-upsert': 'true',
          },
          body,
        },
      );
    } catch (err) {
      console.error(
        `[remote-build] Storage upload failed (${storagePath}):`,
        err.message,
      );
    }
  };

  const writeLocalStatus = (payload) => {
    fs.writeFileSync(
      path.join(jobPath, 'status.json'),
      JSON.stringify(
        { ...payload, updatedAt: new Date().toISOString() },
        null,
        2,
      ),
    );
  };

  const withHeartbeat = async (status, stageBase, pct, work) => {
    let tick = 0;
    const beat = async () => {
      tick += 1;
      const stage =
        tick === 1
          ? stageBase
          : `${stageBase} (still working… ${tick * 25}s)`;
      writeLocalStatus({ status, stage, pct: Math.min(pct + tick, pct + 15) });
      await updateSupabase(
        'jobs',
        { id: job_id },
        { status, stage, updated_at: new Date().toISOString() },
      );
    };
    await beat();
    const timer = setInterval(() => {
      beat().catch((err) =>
        console.error('[remote-build] heartbeat failed:', err?.message || err),
      );
    }, 25000);
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  };

  setImmediate(() => {
    enqueueRemoteBuild(async () => {
      const priorJob = activeProjectBuilds.get(project_id);
      if (priorJob && priorJob !== job_id) {
        console.warn(
          `[remote-build] Replacing in-flight job ${priorJob} for ${project_id}`,
        );
        await updateSupabase(
          'jobs',
          { id: priorJob },
          {
            status: 'failed',
            stage: 'Superseded',
            error: 'Replaced by a newer generate run.',
            finished_at: new Date().toISOString(),
          },
        );
      }
      activeProjectBuilds.set(project_id, job_id);

      try {
    // Stage 1: Extract (brochure / Order.com sites can take several minutes)
    const env = { ...process.env };
    if (!String(env.TAVILY_API_KEY || '').trim()) {
      console.warn('[remote-build] TAVILY_API_KEY is not set — menu research will skip Tavily');
    }
    if (!String(env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '').trim()) {
      console.warn('[remote-build] GEMINI_API_KEY is not set — Gemini research will be skipped');
    }
    const { stdout: extractOut } = await withHeartbeat(
      'scraping',
      'Reading your current site',
      25,
      () =>
        runScript(
          'python3',
          [path.join(ROOT, 'scripts/extract_brand.py'), url],
          env,
          jobPath,
          480000,
        ),
    );
    const brandData = extractJson(extractOut);
    if (!brandData) throw new Error('Brand extraction produced no data');
    fs.writeFileSync(
      path.join(jobPath, 'brand_colors.json'),
      JSON.stringify(brandData, null, 2),
    );

    // Stage 2: Generate
    const businessName =
      brandData.brand_entities?.name ||
      brandData.niche_label ||
      'Your Business';
    const sourceUrl =
      brandData.target_url ||
      brandData.source_url ||
      brandData.requested_url ||
      url ||
      '';
    const genEnv = {
      ...env,
      BUSINESS_NAME: businessName,
      USP: brandData.brand_entities?.usp || '',
      SOURCE_URL: sourceUrl,
      TARGET_URL: sourceUrl,
    };
    await withHeartbeat(
      'generating',
      'Designing your new site',
      55,
      () =>
        runScript(
          'node',
          [path.join(ROOT, 'scripts/generate.js')],
          genEnv,
          jobPath,
          300000,
        ),
    );

    // Stage 3: Build CSS
    const buildCss = path.join(ROOT, 'scripts/build-css.js');
    if (fs.existsSync(buildCss)) {
      try {
        await runScript('node', [buildCss], genEnv, jobPath);
      } catch {
        /* best-effort */
      }
    }

    // Upload dist to Supabase storage
    const distPath = path.join(jobPath, 'dist');
    if (!fs.existsSync(distPath)) {
      throw new Error('Generate finished but dist/ was not created');
    }
    const files = fs.readdirSync(distPath);
    for (const file of files) {
      await uploadToStorage(
        path.join(distPath, file),
        `${project_id}/preview/${file}`,
      );
    }

    // Update restaurant name from brand data
    if (businessName && businessName !== 'Your Business') {
      await updateSupabase(
        'projects',
        { id: project_id },
        { restaurant_name: businessName },
      );
    }

    // Mark done
    await updateSupabase(
      'jobs',
      { id: job_id },
      {
        status: 'done',
        stage: 'Ready',
        finished_at: new Date().toISOString(),
      },
    );
    await updateSupabase(
      'projects',
      { id: project_id },
      {
        status: 'generated',
        preview_generated_at: new Date().toISOString(),
        preview_status: 'active',
      },
    );

    fs.writeFileSync(
      path.join(jobPath, 'status.json'),
      JSON.stringify({ status: 'done', stage: 'Ready', pct: 100 }, null, 2),
    );
    console.log(`[remote-build] ${project_id} complete`);
  } catch (err) {
    const message = err?.message || String(err);
    const stderr = err?.stderr || '';
    console.error(`[remote-build] ${project_id} failed:`, message);
    if (stderr) console.error(`[remote-build] stderr:`, typeof stderr === 'string' ? stderr.slice(0, 2000) : stderr);
    await updateSupabase(
      'jobs',
      { id: job_id },
      {
        status: 'failed',
        stage: 'Build failed',
        error: message.slice(0, 500),
        finished_at: new Date().toISOString(),
      },
    );
    await updateSupabase('projects', { id: project_id }, { status: 'draft' });
    fs.writeFileSync(
      path.join(jobPath, 'status.json'),
      JSON.stringify(
        { status: 'failed', stage: 'Build failed', error: message },
        null,
        2,
      ),
    );
      } finally {
        if (activeProjectBuilds.get(project_id) === job_id) {
          activeProjectBuilds.delete(project_id);
        }
      }
    });
  });
});

app.get('/api/health', async (_req, res) => {
  const pyBin = resolvePython();
  try {
    const { stdout } = await new Promise((resolve, reject) => {
      execFile(pyBin, ['--version'], { timeout: 5000 }, (err, stdout, stderr) => {
        if (err) reject(err); else resolve({ stdout: (stdout || stderr).trim() });
      });
    });
    res.json({ ok: true, python: pyBin, version: stdout, node: process.version });
  } catch (err) {
    res.status(500).json({ ok: false, python: pyBin, error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`[🚀] Tablr Engine (Phase 1) live at http://localhost:${PORT}`);
});
