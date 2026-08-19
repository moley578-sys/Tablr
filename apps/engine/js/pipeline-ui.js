// ============================================================
// TABLR — Pipeline UI Controller (Phase 1 Engine)
// ============================================================

const PipelineUI = {
  _terminal: null,
  _logBuffer: '',

  /** Initialize the UI hooks */
  init() {
    this._terminal = document.getElementById('pipeline-output');
  },

  /** Open/Focus the pipeline view (scrolling to control center) */
  open() {
    const pipelineSection = document.getElementById('section-pipeline-control');
    if (pipelineSection) {
      pipelineSection.scrollIntoView({ behavior: 'smooth' });
    }
    this._resetDisplay();
  },

  /** Reset all stage indicators and terminal */
  _resetDisplay() {
    [1, 2, 3, 4, 5, 6].forEach(n => {
      this.setStageStatus(n, 'pending');
    });
    if (this._terminal) {
      this._terminal.textContent = '// awaiting execution...';
      this._logBuffer = '';
    }

    // Reset placeholders
    const vercelPlaceholder = document.querySelector('#section-vercel .placeholder-area p');
    if (vercelPlaceholder) vercelPlaceholder.textContent = '// Vercel deployment artifact will mount after Stage 1 completes';

    const framerPlaceholder = document.querySelector('#section-framer .placeholder-area p');
    if (framerPlaceholder) framerPlaceholder.textContent = '// Premium Brutalist package will mount after Stage 2 finishes';

    const flowAStatus = document.querySelector('.delivery-col .flow-status');
    if (flowAStatus) {
      flowAStatus.textContent = '// PREVIEW AVAILABLE AFTER STAGE 3 COMPLETES';
      flowAStatus.style.color = 'var(--text-muted)';
    }

    const previewNote = document.querySelector('.delivery-note');
    if (previewNote) {
      previewNote.textContent = '// RUN THE PIPELINE WITH A RESTAURANT URL TO GENERATE THE SITE';
      previewNote.style.color = 'var(--text-muted)';
    }

    const previewMount = document.getElementById('live-preview-mount');
    if (previewMount) {
      previewMount.style.display = 'block';
      previewMount.textContent = '// PREVIEW RENDERS AFTER STAGE 1 (SCRAPE) COMPLETES';
    }
    const iframe = document.getElementById('preview-iframe');
    if (iframe) iframe.style.display = 'none';

    // Remove existing download button if any
    const existingDl = document.getElementById('btn-download-bundle');
    if (existingDl) existingDl.remove();
  },

  /** Update Stage Status Indicator */
  setStageStatus(stageId, status) {
    const el = document.getElementById(`stage-${stageId}`);
    if (!el) return;
    el.setAttribute('data-status', status);
  },

  /** Log message to terminal stream */
  log(message, isSubLog = false) {
    if (!this._terminal) return;
    const timestamp = new Date().toLocaleTimeString('en-US', { hour12: false });
    const prefix = isSubLog ? '  >> ' : `[${timestamp}] `;
    const line = `${prefix}${message}\n`;

    // Clear placeholder on first real log
    if (this._terminal.textContent.includes('awaiting execution')) {
      this._terminal.textContent = '';
      this._logBuffer = '';
    }

    this._logBuffer += line;
    this._terminal.textContent = this._logBuffer;
    this._terminal.scrollTop = this._terminal.scrollHeight;
  },

  /** Enable Download Button */
  enableDownload(url) {
    const deliveryActions = document.querySelector('.delivery-links');
    if (!deliveryActions) return;

    let dlBtn = document.getElementById('btn-download-bundle');
    if (!dlBtn) {
      dlBtn = document.createElement('button');
      dlBtn.id = 'btn-download-bundle';
      dlBtn.className = 'btn-execute';
      dlBtn.style.marginTop = '20px';
      dlBtn.style.width = '100%';
      dlBtn.textContent = '📥 DOWNLOAD DELIVERY BUNDLE (.ZIP)';
      dlBtn.onclick = () => window.location.href = url;
      deliveryActions.appendChild(dlBtn);
    }
  },

  /** Update Vercel/Framer mount points */
  updateMounts(stageId, previewUrl) {
    if (stageId === 3) {
      const preview = previewUrl || '/dist/index.html';
      const v = document.querySelector('#section-vercel .placeholder-area p');
      if (v) v.innerHTML = '<span style="color:#00ff00">✓ SITE GENERATED</span><br>ARTIFACT: ' + preview;

      const pm = document.getElementById('live-preview-mount');
      if (pm) pm.style.display = 'none';
      const iframe = document.getElementById('preview-iframe');
      if (iframe) {
        iframe.style.display = 'block';
        iframe.src = preview;
      }

      const linkUrl = document.querySelector('.link-url');
      if (linkUrl) linkUrl.textContent = preview;
    }
    if (stageId === 4) {
      const f = document.querySelector('#section-framer .placeholder-area p');
      if (f) f.innerHTML = '<span style="color:#00ff00">✓ FRAMER_VISUAL_CANVAS_SYNCED</span><br>WSS: CONNECTED // SESSION_ID: ' + Math.random().toString(36).substring(7);

      const wssStatus = document.querySelector('#section-framer .status-right');
      if (wssStatus) {
        wssStatus.textContent = '● WSS CONNECTED';
        wssStatus.style.color = '#00ff00';
      }
    }

    // Tablr delivery summary when stage 6 completes
    if (stageId === 6) {
      const upfront = '350';
      BrandManifest.patch('delivery_artifacts', {
        upfront_price: upfront,
        site_ready: true,
      });
      this.renderDelivery(upfront);
    }
  },

  /** Update delivery links and site-ready UI */
  renderDelivery(upfront) {
    const links = document.querySelectorAll('.link-url');
    if (links[0]) links[0].textContent = window.location.origin + '/dist/index.html';

    const flowAStatus = document.querySelector('.delivery-col .flow-status');
    if (flowAStatus) {
      flowAStatus.textContent = `// SITE GENERATED — EST. $${upfront} (PHASE 4 PRICING)`;
      flowAStatus.style.color = '#00ff00';
    }

    const previewNote = document.querySelector('.delivery-note');
    if (previewNote) {
      previewNote.textContent = '// Restaurant site ready for preview and revision (Sous — Phase 3)';
      previewNote.style.color = 'var(--accent-color)';
    }
  }
};

// ============================================================
// Toast Notification System
// ============================================================
const Toast = {
  show(message, type = 'info') {
    PipelineUI.log(`SYSTEM_${type.toUpperCase()}: ${message}`);
  }
};
