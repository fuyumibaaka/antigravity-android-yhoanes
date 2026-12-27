/*
 * custom_models.js — Custom OpenAI-compatible Base URL + API Key + Auto-Scan
 * Models overlay for Antigravity for Android (web/src.manifest IIFE bundle).
 *
 * Fixes:
 * - Prevents MutationObserver infinite loop (freeze) when Model menu opens by
 *   using a debounced scheduler, `isMutating` guard, and signature check.
 * - Lets users pick any scanned model + Thinking effort directly inside the
 *   Providers modal (with search filter) OR from the Model picker dropdown.
 */
'use strict';

const STORE_KEY = 'agy_custom_providers_v1';
const STATE_KEY = 'agy_custom_model_state_v1';
const PROXY_FALLBACK = 'http://127.0.0.1:8046';
const EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'];

const DEFAULT_PROVIDERS = [
  {
    id: 'agy-manager-local',
    name: 'Antigravity-Manager (Local)',
    baseUrl: 'http://127.0.0.1:8045/v1',
    apiKey: '',
    enabled: false,
    models: []
  }
];

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

function saveJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (_) {}
}

let providers = loadJson(STORE_KEY, DEFAULT_PROVIDERS);
let state = loadJson(STATE_KEY, {
  active: null, // { providerId, modelId, effort }
  effortByModel: {},
  lastScanAt: 0
});

let isMutating = false;
let enhanceTimer = null;
let modelFilter = '';

function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function candidateModelUrls(baseUrl) {
  const b = normalizeBaseUrl(baseUrl);
  if (!b) return [];
  if (/\/v1$/i.test(b)) return [b + '/models'];
  return [b + '/v1/models', b + '/models'];
}

function providerMeta(modelId) {
  const s = String(modelId || '').toLowerCase();
  if (s.includes('deepseek')) return { tag: 'DS', color: '#38bdf8' };
  if (s.includes('gpt') || s.includes('o1') || s.includes('o3')) return { tag: 'GP', color: '#cbd5e1' };
  if (s.includes('claude')) return { tag: 'CL', color: '#fb923c' };
  if (s.includes('gemini')) return { tag: 'GM', color: '#60a5fa' };
  if (s.includes('glm')) return { tag: 'GL', color: '#818cf8' };
  if (s.includes('minimax')) return { tag: 'MM', color: '#f43f5e' };
  if (s.includes('muse')) return { tag: 'MS', color: '#e2e8f0' };
  return { tag: 'AI', color: '#94a3b8' };
}

function escapeAttr(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function parseModelsPayload(data) {
  const arr = Array.isArray(data) ? data : (data && (data.data || data.models)) || [];
  const seen = new Set();
  const out = [];
  for (const item of arr) {
    const id = typeof item === 'string' ? item : (item && (item.id || item.name));
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id: String(id), label: String(id) });
  }
  return out;
}

function listEnabledModels() {
  const list = [];
  for (const p of providers) {
    if (!p.enabled) continue;
    for (const m of p.models || []) list.push({ p, m });
  }
  return list;
}

function currentSignature() {
  const act = state.active ? `${state.active.providerId}:${state.active.modelId}:${state.active.effort}` : 'none';
  const count = listEnabledModels().length;
  return `${act}|${count}|${state.lastScanAt}`;
}

async function fetchModelsForProvider(p) {
  const headers = {};
  if (p.apiKey) headers['Authorization'] = 'Bearer ' + p.apiKey.trim();

  for (const url of candidateModelUrls(p.baseUrl)) {
    try {
      const res = await fetch(url, { method: 'GET', headers });
      if (!res.ok) continue;
      const json = await res.json();
      const models = parseModelsPayload(json);
      if (models.length) return { ok: true, models, via: url };
    } catch (_) {}
  }

  try {
    const res = await fetch(PROXY_FALLBACK + '/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl: p.baseUrl, apiKey: p.apiKey || '' })
    });
    if (res.ok) {
      const json = await res.json();
      const models = parseModelsPayload(json);
      if (models.length) return { ok: true, models, via: 'local-proxy' };
    }
  } catch (_) {}

  return { ok: false, models: [], error: 'scan_failed' };
}

async function scanAllProviders(notify) {
  const active = providers.filter((p) => p.enabled && normalizeBaseUrl(p.baseUrl));
  let total = 0;
  let errors = 0;
  for (const p of active) {
    const r = await fetchModelsForProvider(p);
    if (r.ok) {
      p.models = r.models;
      p.lastError = '';
      total += r.models.length;
    } else {
      p.lastError = r.error || 'failed';
      errors += 1;
    }
  }
  state.lastScanAt = Date.now();
  saveJson(STORE_KEY, providers);
  saveJson(STATE_KEY, state);
  enhanceAllMenus(true);
  if (notify) notify(total, errors);
  return { total, errors };
}

function getEffort(modelId) {
  return state.effortByModel[modelId] || 'Medium';
}

function setActiveCustomModel(providerId, modelId, effort) {
  const eff = effort || getEffort(modelId);
  state.effortByModel[modelId] = eff;
  state.active = { providerId, modelId, effort: eff };
  saveJson(STATE_KEY, state);
  updateComposerChip();
  enhanceAllMenus(true);
  const modal = document.getElementById('agy-cm-modal');
  if (modal && modal.classList.contains('open')) {
    renderModelPickerList(modal.querySelector('#agy-cm-models'));
  }
  window.dispatchEvent(
    new CustomEvent('agy:custom-model-selected', { detail: getActiveConfig() })
  );
}

function getActiveConfig() {
  if (!state.active) return null;
  const p = providers.find((x) => x.id === state.active.providerId);
  if (!p) return null;
  return {
    providerId: p.id,
    providerName: p.name,
    baseUrl: p.baseUrl,
    apiKey: p.apiKey,
    modelId: state.active.modelId,
    effort: state.active.effort || 'Medium'
  };
}

function injectStyles() {
  if (document.getElementById('agy-cm-style')) return;
  const st = document.createElement('style');
  st.id = 'agy-cm-style';
  st.textContent = `
    .agy-cm-sep { height: 1px; background: rgba(255,255,255,0.08); margin: 6px 8px; }
    .agy-cm-row {
      display: flex; align-items: center; gap: 8px; padding: 7px 10px;
      border-radius: 6px; cursor: pointer; font-size: 13px; color: #e5e7eb;
      user-select: none; position: relative;
    }
    .agy-cm-row:hover { background: rgba(255,255,255,0.08); }
    .agy-cm-row.active { background: rgba(56,189,248,0.14); }
    .agy-cm-dot {
      width: 18px; height: 18px; border-radius: 4px; font-size: 9px; font-weight: 700;
      display: inline-flex; align-items: center; justify-content: center;
      color: #0b0e17; flex-shrink: 0;
    }
    .agy-cm-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .agy-cm-eff { color: #9ca3af; font-size: 12px; }
    .agy-cm-check { color: #38bdf8; font-size: 12px; margin-left: 2px; }
    .agy-cm-refresh {
      margin-left: auto; background: transparent; border: 0; color: #9ca3af;
      cursor: pointer; font-size: 14px; padding: 2px 6px; border-radius: 4px;
    }
    .agy-cm-refresh:hover { color: #fff; background: rgba(255,255,255,0.1); }
    .agy-cm-refresh.spin { animation: agy-cm-spin 0.8s linear infinite; }
    @keyframes agy-cm-spin { to { transform: rotate(360deg); } }
    #agy-cm-effort-pop {
      position: fixed; z-index: 2147483647; min-width: 140px;
      background: #1f2228; border: 1px solid rgba(255,255,255,0.12);
      border-radius: 10px; padding: 6px; box-shadow: 0 12px 32px rgba(0,0,0,0.45);
      color: #e5e7eb; font-size: 13px;
    }
    #agy-cm-effort-pop .agy-cm-ep-title {
      font-size: 11px; color: #9ca3af; padding: 4px 8px 6px;
    }
    #agy-cm-fab {
      position: fixed; right: 12px; bottom: 84px; z-index: 2147483600;
      background: rgba(24,27,34,0.92); border: 1px solid rgba(255,255,255,0.14);
      color: #e5e7eb; border-radius: 999px; padding: 6px 10px; font-size: 11px;
      cursor: pointer; backdrop-filter: blur(8px); max-width: 65vw;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    #agy-cm-modal {
      position: fixed; inset: 0; z-index: 2147483646; display: none;
      background: rgba(0,0,0,0.68); align-items: center; justify-content: center; padding: 12px;
    }
    #agy-cm-modal.open { display: flex; }
    .agy-cm-card {
      width: 100%; max-width: 440px; max-height: 86vh; overflow: auto;
      background: #16181d; border: 1px solid rgba(255,255,255,0.12);
      border-radius: 12px; padding: 14px; color: #e5e7eb; font-size: 13px;
    }
    .agy-cm-card input {
      width: 100%; background: #0d0f13; border: 1px solid rgba(255,255,255,0.12);
      color: #f3f4f6; border-radius: 6px; padding: 7px 9px; margin: 4px 0 8px; font-size: 12px;
    }
    .agy-cm-btn {
      background: #2563eb; color: #fff; border: 0; border-radius: 6px;
      padding: 6px 10px; font-size: 12px; cursor: pointer; margin-right: 6px;
    }
    .agy-cm-btn.ghost { background: rgba(255,255,255,0.08); color: #e5e7eb; }
    .agy-cm-btn.danger { background: rgba(239,68,68,0.2); color: #fca5a5; }
    .agy-cm-pbox {
      border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;
      padding: 10px; margin-bottom: 10px; background: rgba(255,255,255,0.02);
    }
    #agy-cm-models {
      max-height: 240px; overflow: auto; border: 1px solid rgba(255,255,255,0.08);
      border-radius: 8px; padding: 4px; background: rgba(0,0,0,0.2);
    }
    .agy-cm-eff-bar {
      display: flex; gap: 4px; flex-wrap: wrap; margin: 6px 0 8px;
    }
    .agy-cm-eff-pill {
      padding: 4px 8px; border-radius: 6px; font-size: 11px; cursor: pointer;
      background: rgba(255,255,255,0.07); color: #cbd5e1; border: 1px solid transparent;
    }
    .agy-cm-eff-pill.active {
      background: rgba(56,189,248,0.2); color: #38bdf8; border-color: rgba(56,189,248,0.45);
    }
  `;
  document.head.appendChild(st);
}

let effortPop = null;
function closeEffortPop() {
  if (effortPop) {
    effortPop.remove();
    effortPop = null;
  }
}

function openEffortPop(anchorEl, providerId, modelId) {
  closeEffortPop();
  const rect = anchorEl.getBoundingClientRect();
  const pop = document.createElement('div');
  pop.id = 'agy-cm-effort-pop';
  const cur = getEffort(modelId);
  pop.innerHTML = '<div class="agy-cm-ep-title">Thinking effort</div>';
  for (const eff of EFFORTS) {
    const r = document.createElement('div');
    r.className = 'agy-cm-row';
    r.innerHTML = `<span class="agy-cm-name">${eff}</span>` + (eff === cur ? '<span class="agy-cm-check">✓</span>' : '');
    r.onclick = (e) => {
      e.stopPropagation();
      setActiveCustomModel(providerId, modelId, eff);
      closeEffortPop();
    };
    pop.appendChild(r);
  }
  document.body.appendChild(pop);
  const left = Math.min(window.innerWidth - 156, Math.max(8, rect.right + 6));
  const top = Math.min(window.innerHeight - 230, Math.max(8, rect.top));
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  effortPop = pop;
}

function findModelMenuContainers() {
  const candidates = [];
  const viewUsageEls = [];
  const nodes = document.querySelectorAll('div, span, button');
  for (const el of nodes) {
    if (el.closest('#agy-cm-modal') || el.closest('#agy-cm-effort-pop')) continue;
    if (el.children.length === 0 && el.textContent && el.textContent.trim() === 'View Usage') {
      viewUsageEls.push(el);
    }
  }
  for (const vu of viewUsageEls) {
    let p = vu.parentElement;
    for (let depth = 0; depth < 7 && p && p !== document.body; depth++) {
      const txt = p.textContent || '';
      if (txt.includes('Model') && p.offsetWidth >= 180 && p.offsetWidth <= 540 && p.offsetHeight >= 120 && p.offsetHeight <= 860) {
        if (!candidates.includes(p)) candidates.push(p);
        break;
      }
      p = p.parentElement;
    }
  }
  return candidates;
}

function renderCustomSection(container, force) {
  const sig = currentSignature();
  if (!force && container.dataset.agyCmSig === sig && container.querySelector('.agy-cm-section')) {
    return;
  }

  isMutating = true;
  try {
    const old = container.querySelector('.agy-cm-section');
    if (old) old.remove();

    const headerCandidates = container.querySelectorAll('div, span, h2, h3');
    for (const h of headerCandidates) {
      if (h.children.length === 0 && h.textContent.trim() === 'Model') {
        const row = h.parentElement;
        if (row && !row.querySelector('.agy-cm-refresh')) {
          row.style.display = 'flex';
          row.style.alignItems = 'center';
          const btn = document.createElement('button');
          btn.className = 'agy-cm-refresh';
          btn.title = 'Scan custom models (/v1/models)';
          btn.textContent = '↻';
          btn.onclick = async (e) => {
            e.stopPropagation();
            btn.classList.add('spin');
            await scanAllProviders();
            btn.classList.remove('spin');
          };
          row.appendChild(btn);
        }
        break;
      }
    }

    const list = listEnabledModels();
    const sec = document.createElement('div');
    sec.className = 'agy-cm-section';

    const sep = document.createElement('div');
    sep.className = 'agy-cm-sep';
    sec.appendChild(sep);

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'agy-cm-row';
      empty.style.color = '#9ca3af';
      empty.textContent = '+ Configure custom Base URL / API Key';
      empty.onclick = (e) => {
        e.stopPropagation();
        openModal();
      };
      sec.appendChild(empty);
    } else {
      for (const { p, m } of list) {
        const meta = providerMeta(m.id);
        const eff = getEffort(m.id);
        const isAct = state.active && state.active.providerId === p.id && state.active.modelId === m.id;
        const row = document.createElement('div');
        row.className = 'agy-cm-row' + (isAct ? ' active' : '');
        row.innerHTML =
          `<span class="agy-cm-dot" style="background:${meta.color}">${meta.tag}</span>` +
          `<span class="agy-cm-name">${escapeAttr(m.label)}</span>` +
          `<span class="agy-cm-eff">${eff}</span>` +
          (isAct ? '<span class="agy-cm-check">✓</span>' : '') +
          '<span class="agy-cm-eff">›</span>';
        row.onclick = (e) => {
          e.stopPropagation();
          setActiveCustomModel(p.id, m.id, eff);
          openEffortPop(row, p.id, m.id);
        };
        sec.appendChild(row);
      }
      const manage = document.createElement('div');
      manage.className = 'agy-cm-row';
      manage.style.color = '#9ca3af';
      manage.style.fontSize = '12px';
      manage.textContent = '⚙ Manage Providers / Scan';
      manage.onclick = (e) => {
        e.stopPropagation();
        openModal();
      };
      sec.appendChild(manage);
    }

    const usageEl = Array.from(container.querySelectorAll('div, button, span')).find(
      (x) => x.children.length === 0 && x.textContent.trim() === 'View Usage'
    );
    if (usageEl && usageEl.parentElement && usageEl.parentElement.parentElement === container) {
      container.insertBefore(sec, usageEl.parentElement);
    } else {
      container.appendChild(sec);
    }
    container.dataset.agyCmSig = sig;
  } finally {
    isMutating = false;
  }
}

function enhanceAllMenus(force) {
  if (isMutating) return;
  for (const c of findModelMenuContainers()) {
    renderCustomSection(c, !!force);
  }
}

function scheduleEnhance() {
  if (isMutating || enhanceTimer) return;
  enhanceTimer = setTimeout(() => {
    enhanceTimer = null;
    enhanceAllMenus(false);
  }, 120);
}

function updateComposerChip() {
  const fab = document.getElementById('agy-cm-fab');
  if (!fab) return;
  if (state.active) {
    fab.textContent = `${state.active.modelId} · ${state.active.effort}`;
  } else {
    fab.textContent = '⚙ Providers';
  }
}

function renderModelPickerList(box) {
  if (!box) return;
  const all = listEnabledModels();
  const q = modelFilter.trim().toLowerCase();
  const filtered = q ? all.filter(({ m, p }) => m.id.toLowerCase().includes(q) || (p.name || '').toLowerCase().includes(q)) : all;
  box.innerHTML = '';
  if (!filtered.length) {
    box.innerHTML = '<div style="padding:8px;color:#9ca3af;font-size:12px">No models yet. Enable a provider and tap Scan All Models.</div>';
    return;
  }
  for (const { p, m } of filtered) {
    const meta = providerMeta(m.id);
    const eff = getEffort(m.id);
    const isAct = state.active && state.active.providerId === p.id && state.active.modelId === m.id;
    const row = document.createElement('div');
    row.className = 'agy-cm-row' + (isAct ? ' active' : '');
    row.innerHTML =
      `<span class="agy-cm-dot" style="background:${meta.color}">${meta.tag}</span>` +
      `<span class="agy-cm-name">${escapeAttr(m.label)}</span>` +
      `<span class="agy-cm-eff">${eff}</span>` +
      (isAct ? '<span class="agy-cm-check">✓</span>' : '');
    row.onclick = () => {
      setActiveCustomModel(p.id, m.id, eff);
    };
    box.appendChild(row);
  }
}

function renderEffortBar(bar) {
  if (!bar) return;
  const curModel = state.active ? state.active.modelId : null;
  const curEff = curModel ? getEffort(curModel) : 'Medium';
  bar.innerHTML = '';
  for (const eff of EFFORTS) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'agy-cm-eff-pill' + (eff === curEff ? ' active' : '');
    pill.textContent = eff;
    pill.onclick = () => {
      if (state.active) {
        setActiveCustomModel(state.active.providerId, state.active.modelId, eff);
        renderEffortBar(bar);
      }
    };
    bar.appendChild(pill);
  }
}

function renderModalBody(body, statusEl) {
  body.innerHTML = '';
  providers.forEach((p, idx) => {
    const box = document.createElement('div');
    box.className = 'agy-cm-pbox';
    box.innerHTML = `
      <label><input type="checkbox" data-f="enabled" ${p.enabled ? 'checked' : ''} style="width:auto;margin-right:6px">Enabled</label>
      <input placeholder="Provider name (e.g. DeepSeek / OpenAI / OneAPI)" data-f="name" value="${escapeAttr(p.name)}">
      <input placeholder="Base URL (e.g. https://api.openai.com/v1)" data-f="baseUrl" value="${escapeAttr(p.baseUrl)}">
      <input type="password" placeholder="API Key (Bearer token)" data-f="apiKey" value="${escapeAttr(p.apiKey)}">
      <div style="font-size:11px;color:#9ca3af;margin-bottom:6px">Models cached: ${(p.models || []).length}${p.lastError ? ' · error: ' + p.lastError : ''}</div>
      <button class="agy-cm-btn danger" data-act="del">Remove</button>
    `;
    box.querySelectorAll('input').forEach((inp) => {
      inp.oninput = () => {
        const f = inp.dataset.f;
        providers[idx][f] = f === 'enabled' ? inp.checked : inp.value;
        saveJson(STORE_KEY, providers);
        const modal = document.getElementById('agy-cm-modal');
        if (modal && f === 'enabled') renderModelPickerList(modal.querySelector('#agy-cm-models'));
      };
    });
    box.querySelector('[data-act="del"]').onclick = () => {
      providers.splice(idx, 1);
      saveJson(STORE_KEY, providers);
      renderModalBody(body, statusEl);
      const modal = document.getElementById('agy-cm-modal');
      if (modal) renderModelPickerList(modal.querySelector('#agy-cm-models'));
    };
    body.appendChild(box);
  });
}

function ensureModalAndFab() {
  if (!document.getElementById('agy-cm-fab')) {
    const fab = document.createElement('button');
    fab.id = 'agy-cm-fab';
    fab.onclick = () => openModal();
    document.body.appendChild(fab);
    updateComposerChip();
  }
  if (!document.getElementById('agy-cm-modal')) {
    const modal = document.createElement('div');
    modal.id = 'agy-cm-modal';
    modal.innerHTML = `
      <div class="agy-cm-card">
        <div style="display:flex;align-items:center;margin-bottom:10px">
          <strong style="font-size:14px">Custom API Providers</strong>
          <button class="agy-cm-btn ghost" id="agy-cm-close" style="margin-left:auto;margin-right:0">Close</button>
        </div>
        <div id="agy-cm-list"></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
          <button class="agy-cm-btn ghost" id="agy-cm-add">+ Add Provider</button>
          <button class="agy-cm-btn" id="agy-cm-scan">↻ Scan All Models</button>
        </div>
        <div id="agy-cm-status" style="font-size:11px;color:#9ca3af;margin:8px 0"></div>
        <div class="agy-cm-sep" style="margin:10px 0"></div>
        <strong style="font-size:13px">Select Scanned Model</strong>
        <div class="agy-cm-eff-bar" id="agy-cm-eff-bar"></div>
        <input id="agy-cm-search" placeholder="Search model (e.g. deepseek, gpt, glm, claude)..." />
        <div id="agy-cm-models"></div>
      </div>
    `;
    modal.onclick = (e) => {
      if (e.target === modal) modal.classList.remove('open');
    };
    document.body.appendChild(modal);
    modal.querySelector('#agy-cm-close').onclick = () => modal.classList.remove('open');
    modal.querySelector('#agy-cm-add').onclick = () => {
      providers.push({
        id: 'prov-' + Date.now(),
        name: '',
        baseUrl: '',
        apiKey: '',
        enabled: true,
        models: []
      });
      saveJson(STORE_KEY, providers);
      renderModalBody(modal.querySelector('#agy-cm-list'), modal.querySelector('#agy-cm-status'));
    };
    modal.querySelector('#agy-cm-scan').onclick = async () => {
      const st = modal.querySelector('#agy-cm-status');
      st.textContent = 'Scanning /v1/models...';
      const r = await scanAllProviders();
      st.textContent = `Done: ${r.total} model(s) found, ${r.errors} provider error(s).`;
      renderModalBody(modal.querySelector('#agy-cm-list'), st);
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
      renderEffortBar(modal.querySelector('#agy-cm-eff-bar'));
    };
    modal.querySelector('#agy-cm-search').oninput = (e) => {
      modelFilter = e.target.value || '';
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
    };
  }
}

function openModal() {
  ensureModalAndFab();
  const modal = document.getElementById('agy-cm-modal');
  renderModalBody(modal.querySelector('#agy-cm-list'), modal.querySelector('#agy-cm-status'));
  renderModelPickerList(modal.querySelector('#agy-cm-models'));
  renderEffortBar(modal.querySelector('#agy-cm-eff-bar'));
  modal.classList.add('open');
}

function init() {
  injectStyles();
  ensureModalAndFab();
  const mo = new MutationObserver(() => scheduleEnhance());
  mo.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('click', (e) => {
    if (effortPop && !effortPop.contains(e.target)) closeEffortPop();
  });
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) openModal();
  });
}

window.__AGY_CUSTOM_MODELS__ = {
  getProviders: () => providers,
  getActiveConfig,
  scanAllProviders,
  openSettings: openModal,
  proxyUrl: PROXY_FALLBACK
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
