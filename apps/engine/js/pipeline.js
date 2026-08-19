// ============================================================
// AUTONOMOUS WEB DESIGNER ENGINE — 6-Stage Pipeline
// v2.1 — Hardened Backend Integration & Delivery Actions
// ============================================================

const Pipeline = {
  _running: false,
  _aborted: false,
  _jobUuid: null,
  _previewUrl: null,

  /** Run Full Pipeline (Real Backend Mode) */
  async run(clientUrl) {
    if (this._running) return;
    this._running = true;
    this._aborted = false;
    this._jobUuid = null;
    this._previewUrl = null;

    PipelineUI.open();
    PipelineUI.log('INITIATING_TABLR_PIPELINE...');
    PipelineUI.log('CONNECTING_TO_ENGINE_BACKEND...');

    BrandManifest.init();
    BrandManifest.patch('client', { url: clientUrl, domain: this._extractDomain(clientUrl) });

    try {
      for (let n = 1; n <= 6; n++) {
        if (this._aborted) return;
        await this.runStage(n);
      }

      PipelineUI.log('PIPELINE_SUCCESS: ALL_STAGES_COMPLETE');
    } catch (err) {
      PipelineUI.log(`PIPELINE_ERROR: ${err.message.toUpperCase()}`);
    } finally {
      this._running = false;
    }
  },

  /** Run Individual Stage */
  async runStage(n) {
    const stageNames = {
      1: 'BRAND_BIBLE_EXTRACTION',
      2: 'NICHE_COMPETITOR_ANALYSIS',
      3: 'INDUSTRY_STACK_CODEGEN',
      4: 'PREMIUM_BRUTALIST_POLISH',
      5: 'SELF_FIXING_CRITIQUE',
      6: 'DELIVERY_BUNDLE_GEN'
    };

    PipelineUI.setStageStatus(n, 'running');
    PipelineUI.log(`STAGE_${n}_START: ${stageNames[n]}`);
    if (n === 1) {
      PipelineUI.log('STAGE_1_NOTE: ANALYSIS MAY TAKE 1-2 MINUTES FOR LIVE SITES', true);
    }

    try {
      const manifest = BrandManifest.get();
      const secrets = {
        firecrawl_key: document.getElementById('firecrawl-key')?.value || '',
        gemini_key: document.getElementById('gemini-key')?.value || '',
        github_token: document.getElementById('github-token')?.value || '',
      };

      const response = await fetch(`/api/pipeline/stage/${n}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: manifest.client.url,
          industry: (manifest.client && manifest.client.industry) || 'food',
          job_uuid: this._jobUuid,
          ...secrets,
        }),
      });

      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(result.details || result.error || `Stage ${n} failed`);
      }

      if (result.job_uuid) {
        this._jobUuid = result.job_uuid;
        BrandManifest.patch('job', { uuid: result.job_uuid });
      }

      // Update manifest/UI based on backend data
      if (n === 1) {
        const bible = result.data || {};
        if (bible.palette) BrandManifest.patch('colors', bible.palette);
        BrandManifest.patch('client', {
          name: (bible.brand_entities && bible.brand_entities.name) || '',
          industry: bible.niche || bible.detected_industry || 'food',
        });
        const niche = bible.niche || bible.detected_industry || 'food';
        PipelineUI.log(`NICHE_DETECTED: ${String(niche).toUpperCase()}`);
        PipelineUI.log(`JOB_ID: ${this._jobUuid}`, true);
      } else if (n === 2) {
        const a = result.data || {};
        BrandManifest.patch('competitor_matrix', a.competitor_matrix || []);
        BrandManifest.patch('value_propositions', a.value_propositions || []);
        BrandManifest.patch('ownable_angle', a.ownable_angle || '');
        if (a.ownable_angle) PipelineUI.log(`OWNABLE_ANGLE: ${a.ownable_angle.toUpperCase()}`);
      } else if (n === 3) {
        this._previewUrl = result.previewUrl || null;
        if (this._previewUrl) {
          BrandManifest.patch('preview', { url: this._previewUrl });
        }
        PipelineUI.log('SITE_GENERATED: HOME + MENU + ABOUT + CONTACT');
      } else if (n === 4) {
        PipelineUI.log('MOTION_SIGNATURE_CALIBRATED');
      } else if (n === 5) {
        const verification = result.data && result.data.menu_verification;
        if (verification && verification.summary) {
          const summary = verification.summary;
          PipelineUI.log(
            `MENU_VERIFIED: ${summary.matched_items}/${summary.expected_items} ITEMS · ${summary.source_add_ons} ADD-ONS · ${summary.modifier_groups} MODIFIER GROUPS`,
          );
          BrandManifest.patch('menu_verification', verification);
        }
        if (result.data && result.data.audit_score) {
          PipelineUI.log(`AUDIT_SCORE: ${result.data.audit_score}/100`);
        } else {
          PipelineUI.log('AUDIT_COMPLETE');
        }
      } else if (n === 6) {
        PipelineUI.log('DELIVERY_BUNDLE_READY_FOR_HANDOFF');
        PipelineUI.enableDownload(result.bundleUrl);
      }

      // Output backend logs to terminal
      if (result.logs) {
        result.logs.split('\n').forEach(line => {
          if (line.trim()) PipelineUI.log(line.trim(), true); // true = sub-log
        });
      }

      PipelineUI.setStageStatus(n, 'complete');
      PipelineUI.log(`STAGE_${n}_SUCCESS: ${stageNames[n]}`);
      PipelineUI.updateMounts(n, Pipeline._previewUrl);
    } catch (err) {
      PipelineUI.setStageStatus(n, 'error');
      PipelineUI.log(`STAGE_${n}_FAIL: ${err.message.toUpperCase()}`);
      throw err;
    }
  },

  _extractDomain(url) {
    if (!url) return '';
    try {
      const parsed = new URL(url.includes('://') ? url : 'https://' + url);
      return parsed.hostname.replace('www.', '');
    } catch (e) { return url; }
  }
};
