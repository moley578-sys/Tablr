// ============================================================
// TABLR — Unified State & UI Orchestrator (Phase 1 Engine)
// ============================================================

const AppState = {
  clientUrl: '',
  themePrimary: '#c19a5b',
  themeSecondary: '#1a1a1a',
  themeAccent: '#c19a5b',
  themeBg: '#060606',
  borderRadius: 0,
  fontFamily: 'JetBrains Mono',
  activeSections: []
};

document.addEventListener('DOMContentLoaded', () => {
  initEngineUI();
  PipelineUI.init();
});

/** Initialize the Tablr engine control center */
function initEngineUI() {

  // 1. Target URL Input
  const urlInput = document.getElementById('target-url');
  if (urlInput) {
    urlInput.addEventListener('input', (e) => {
      AppState.clientUrl = e.target.value.trim();
    });
  }

  // 2. Execute Pipeline
  const executeBtn = document.getElementById('execute-pipeline');
  if (executeBtn) {
    executeBtn.addEventListener('click', () => {
      if (!AppState.clientUrl) {
        PipelineUI.log('ERROR: TARGET_URL_MISSING');
        return;
      }
      Pipeline.run(AppState.clientUrl);
    });
  }

  // 3. Reset Seed
  const resetBtn = document.getElementById('reset-seed');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      window.location.reload();
    });
  }

  // 4. Recheck Credentials & Backend
  const recheckBtn = document.querySelector('.recheck-btn');
  if (recheckBtn) {
    recheckBtn.addEventListener('click', async () => {
      PipelineUI.log('SYSTEM_AUTH_RECHECK: INITIATING...');
      try {
        const res = await fetch('/api/health');
        if (res.ok) {
          const data = await res.json();
          PipelineUI.log(`SYSTEM_BACKEND: ${data.status.toUpperCase()}`);
          PipelineUI.log(`SYSTEM_SCRIPTS: ${data.scripts ? 'READY' : 'MISSING'}`);

          const statusMsg = document.querySelector('.status-msg');
          if (statusMsg) statusMsg.textContent = 'ENGINE_BACKEND_CONNECTED • EXECUTION UNLOCKED';
        } else {
          throw new Error('BACKEND_OFFLINE');
        }
      } catch (err) {
        PipelineUI.log('SYSTEM_AUTH_RECHECK: FAILED_TO_CONNECT_BACKEND');
        const statusMsg = document.querySelector('.status-msg');
        if (statusMsg) {
          statusMsg.textContent = 'ENGINE_OFFLINE • START_SERVER_TO_ENABLE';
          statusMsg.style.color = '#ff0000';
        }
      }
    });
  }
}

/** Helper: Update Iframe styles (Brutalist style) */
function updateIframeStyles() {
  const iframe = document.getElementById('preview-iframe');
  if (!iframe) return;
  const iframeDoc = iframe.contentDocument || iframe.contentWindow.document;
  if (!iframeDoc || !iframeDoc.documentElement) return;

  const root = iframeDoc.documentElement;
  root.style.setProperty('--color-primary', AppState.themePrimary);
  root.style.setProperty('--color-bg', AppState.themeBg);
  root.style.setProperty('--font-family', `'${AppState.fontFamily}', monospace`);

  const body = iframeDoc.body;
  if (body) body.style.backgroundColor = AppState.themeBg;
}

/** Helper: Download text file */
function downloadTextFile(content, filename) {
  const element = document.createElement('a');
  const file = new Blob([content], {type: 'text/plain'});
  element.href = URL.createObjectURL(file);
  element.download = filename;
  document.body.appendChild(element);
  element.click();
  document.body.removeChild(element);
}

/** Helper: Generate UUID (v4) */
function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
