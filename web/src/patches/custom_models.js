/*
 * custom_models.js — Native Antigravity LLM Gateway (AGY_LLM_GATEWAY_*)
 * configurer & scanner.
 *
 * Uses Google Antigravity's built-in OpenAI-compatible gateway support inside
 * language_server (AGY_LLM_GATEWAY_URL, AGY_LLM_GATEWAY_API_KEY,
 * AGY_LLM_GATEWAY_MODELS, AGY_LLM_GATEWAY_WIRE_PROTOCOL=openai).
 *
 * - NO separate popup chat drawer: everything runs inside Antigravity's real
 *   main chat, workspace, file editing, terminal, diffs, and history!
 * - Scan models via GET {baseUrl}/models (with CORS fallback to 127.0.0.1:8046)
 * - Check which models to expose to language_server
 * - Tap "Apply to Native Engine (Relaunch)" to write gateway.json via Android
 *   bridge and relaunch language_server on the custom provider.
 * - Tap "Use Google Default (Relaunch)" to switch cleanly back to Gemini/Claude.
 * - Includes local-only Background Theme picker + Darkness slider.
 */
'use strict';

const STORE_KEY = 'agy_custom_providers_v1';
const STATE_KEY = 'agy_custom_model_state_v1';
const WALL_KEY = 'agy_custom_wallpaper_v1';
const PROXY_FALLBACK = 'http://127.0.0.1:8046';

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
let state = loadJson(STATE_KEY, { pinnedKeys: [], lastScanAt: 0 });
if (!Array.isArray(state.pinnedKeys)) state.pinnedKeys = [];

let wallpaper = loadJson(WALL_KEY, { dataUrl: '', dim: 0.72, enabled: false });
let modelFilter = '';

function modelKey(providerId, modelId) {
  return `${providerId}::${modelId}`;
}

function isPinned(providerId, modelId) {
  return state.pinnedKeys.includes(modelKey(providerId, modelId));
}

function togglePin(providerId, modelId, forceState) {
  const k = modelKey(providerId, modelId);
  const idx = state.pinnedKeys.indexOf(k);
  const want = typeof forceState === 'boolean' ? forceState : idx === -1;
  if (want && idx === -1) state.pinnedKeys.push(k);
  if (!want && idx !== -1) state.pinnedKeys.splice(idx, 1);
  saveJson(STATE_KEY, state);
}

function normalizeBaseUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function candidateUrls(baseUrl, suffix) {
  const b = normalizeBaseUrl(baseUrl);
  if (!b) return [];
  if (/\/v1$/i.test(b)) return [b + suffix];
  return [b + '/v1' + suffix, b + suffix];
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

function providerSvg(modelId) {
  const s = String(modelId || '').toLowerCase();
  if (s.includes('deepseek')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M4 14.5c2.2-5 7.5-7.5 13-5.8 1.2.4 2.2 1.2 3 2.3-1.4 0-2.6.5-3.5 1.3-.8 3.2-3.4 5.7-7.2 6.2-2.6.3-4.6-.7-5.3-4Z" fill="#38bdf8"/><circle cx="13.5" cy="11.5" r="1.1" fill="#0b0e17"/></svg>';
  }
  if (s.includes('gpt') || s.includes('o1') || s.includes('o3')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#e2e8f0" stroke-width="1.6"><circle cx="12" cy="12" r="7.5"/><path d="M12 4.5v15M4.5 12h15M6.7 6.7l10.6 10.6M17.3 6.7L6.7 17.3" stroke-opacity="0.7"/></svg>';
  }
  if (s.includes('claude')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fb923c" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/></svg>';
  }
  if (s.includes('gemini')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M12 2.5C13 8.2 15.8 11 21.5 12 15.8 13 13 15.8 12 21.5 11 15.8 8.2 13 2.5 12 8.2 11 11 8.2 12 2.5Z" fill="#60a5fa"/></svg>';
  }
  if (s.includes('glm')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><circle cx="12" cy="5.5" r="2" fill="#818cf8"/><circle cx="18" cy="12" r="2" fill="#60a5fa"/><circle cx="12" cy="18.5" r="2" fill="#818cf8"/><circle cx="6" cy="12" r="2" fill="#38bdf8"/><circle cx="12" cy="12" r="2.2" fill="#e2e8f0"/></svg>';
  }
  if (s.includes('minimax')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#f43f5e" stroke-width="2.2" stroke-linecap="round"><path d="M5 15V9M9.5 18V6M14.5 16V8M19 14v-4"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><circle cx="12" cy="12" r="6" stroke="#94a3b8" stroke-width="1.8"/><circle cx="12" cy="12" r="2" fill="#38bdf8"/></svg>';
}

function listEnabledModels() {
  const list = [];
  for (const p of providers) {
    if (!p.enabled) continue;
    for (const m of p.models || []) list.push({ p, m });
  }
  return list;
}

function readNativeGatewayStatus() {
  try {
    if (window.Android && typeof window.Android.getLlmGatewayJson === 'function') {
      return JSON.parse(window.Android.getLlmGatewayJson() || '{"enabled":false}');
    }
  } catch (_) {}
  return { enabled: false };
}

function applyNativeGateway(enabled, statusEl) {
  let payload = { enabled: false };
  if (enabled) {
    const activeProvider = providers.find((p) => p.enabled && normalizeBaseUrl(p.baseUrl));
    if (!activeProvider) {
      if (statusEl) statusEl.textContent = 'Enable a provider and enter Base URL first.';
      return;
    }
    const pinnedForProvider = (activeProvider.models || [])
      .filter((m) => isPinned(activeProvider.id, m.id))
      .map((m) => m.id);
    if (!pinnedForProvider.length) {
      if (statusEl) statusEl.textContent = 'Scan models and check at least 1 model first.';
      return;
    }
    payload = {
      enabled: true,
      baseUrl: normalizeBaseUrl(activeProvider.baseUrl),
      apiKey: String(activeProvider.apiKey || '').trim(),
      wireProtocol: 'openai',
      models: pinnedForProvider
    };
  }

  if (window.Android && typeof window.Android.setLlmGateway === 'function') {
    const ok = window.Android.setLlmGateway(JSON.stringify(payload));
    if (!ok) {
      if (statusEl) statusEl.textContent = 'Failed to save gateway.json via Android bridge.';
      return;
    }
    if (statusEl) {
      statusEl.textContent = enabled
        ? 'Saved! Relaunching native engine on custom gateway...'
        : 'Restored Google default! Relaunching native engine...';
    }
    setTimeout(() => {
      try {
        if (window.Android && typeof window.Android.relaunchApp === 'function') {
          window.Android.relaunchApp();
        }
      } catch (_) {}
    }, 450);
  } else if (statusEl) {
    statusEl.textContent = 'Android.setLlmGateway bridge unavailable (rebuild APK with latest apply_custom_models.py).';
  }
}

function applyWallpaper() {
  let bg = document.getElementById('agy-cm-wall');
  if (!bg) {
    bg = document.createElement('div');
    bg.id = 'agy-cm-wall';
    document.body.insertBefore(bg, document.body.firstChild);
  }
  if (wallpaper.enabled && wallpaper.dataUrl) {
    const d = Math.max(0.25, Math.min(0.95, Number(wallpaper.dim) || 0.72));
    bg.style.display = 'block';
    bg.style.backgroundImage = `linear-gradient(rgba(6,8,14,${d}), rgba(6,8,14,${d})), url("${wallpaper.dataUrl}")`;
    document.documentElement.classList.add('agy-cm-has-wall');
  } else {
    bg.style.display = 'none';
    bg.style.backgroundImage = 'none';
    document.documentElement.classList.remove('agy-cm-has-wall');
  }
}

async function fetchModelsForProvider(p) {
  const headers = {};
  if (p.apiKey) headers['Authorization'] = 'Bearer ' + p.apiKey.trim();

  for (const url of candidateUrls(p.baseUrl, '/models')) {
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

async function scanAllProviders() {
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
  return { total, errors };
}

function injectStyles() {
  if (document.getElementById('agy-cm-style')) return;
  const st = document.createElement('style');
  st.id = 'agy-cm-style';
  st.textContent = `
    #agy-cm-wall {
      position: fixed; inset: 0; z-index: 0; pointer-events: none;
      background-size: cover; background-position: center; background-repeat: no-repeat;
      display: none;
    }
    html.agy-cm-has-wall, html.agy-cm-has-wall body, html.agy-cm-has-wall #root {
      background: transparent !important;
    }
    #root { position: relative; z-index: 1; }
    .agy-cm-sep { height: 1px; background: rgba(255,255,255,0.08); margin: 8px 0; }
    .agy-cm-row {
      display: flex; align-items: center; gap: 8px; padding: 7px 10px;
      border-radius: 6px; cursor: pointer; font-size: 13px; color: #e5e7eb;
    }
    .agy-cm-row:hover { background: rgba(255,255,255,0.07); }
    .agy-cm-ico { width: 18px; height: 18px; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .agy-cm-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .agy-cm-pin { width: 15px; height: 15px; accent-color: #38bdf8; cursor: pointer; flex-shrink: 0; }
    #agy-cm-dock {
      position: fixed; right: 10px; top: 8px; z-index: 2147483590;
      display: flex; gap: 6px; align-items: center;
    }
    .agy-cm-pill {
      background: rgba(18,21,28,0.9); border: 1px solid rgba(255,255,255,0.16);
      color: #e5e7eb; border-radius: 999px; padding: 5px 10px; font-size: 11px;
      cursor: pointer; backdrop-filter: blur(8px);
    }
    .agy-cm-pill.on { border-color: #38bdf8; color: #38bdf8; }
    #agy-cm-modal {
      position: fixed; inset: 0; z-index: 2147483646; display: none;
      background: rgba(0,0,0,0.72); align-items: center; justify-content: center; padding: 10px;
    }
    #agy-cm-modal.open { display: flex; }
    .agy-cm-card {
      width: 100%; max-width: 460px; max-height: 88vh; overflow: auto;
      background: #14171d; border: 1px solid rgba(255,255,255,0.12);
      border-radius: 12px; padding: 14px; color: #e5e7eb; font-size: 13px;
    }
    .agy-cm-card input[type="text"],
    .agy-cm-card input[type="password"],
    .agy-cm-card input:not([type]) {
      width: 100%; background: #0d0f13; border: 1px solid rgba(255,255,255,0.14);
      color: #f3f4f6; border-radius: 6px; padding: 7px 9px; margin: 4px 0 8px; font-size: 12px;
    }
    .agy-cm-btn {
      background: #2563eb; color: #fff; border: 0; border-radius: 6px;
      padding: 6px 10px; font-size: 12px; cursor: pointer;
    }
    .agy-cm-btn.green { background: #059669; }
    .agy-cm-btn.ghost { background: rgba(255,255,255,0.09); color: #e5e7eb; }
    .agy-cm-btn.danger { background: rgba(239,68,68,0.2); color: #fca5a5; }
    .agy-cm-pbox {
      border: 1px solid rgba(255,255,255,0.08); border-radius: 8px;
      padding: 10px; margin-bottom: 10px; background: rgba(255,255,255,0.02);
    }
    #agy-cm-models {
      max-height: 220px; overflow: auto; border: 1px solid rgba(255,255,255,0.08);
      border-radius: 8px; padding: 4px; background: rgba(0,0,0,0.25);
    }
    .agy-cm-banner {
      font-size: 11px; padding: 7px 9px; border-radius: 8px; margin-bottom: 10px;
      background: rgba(56,189,248,0.1); border: 1px solid rgba(56,189,248,0.25); color: #bae6fd;
    }
  `;
  document.head.appendChild(st);
}

function updateDockLabel() {
  const b = document.getElementById('agy-cm-btn-dock');
  if (!b) return;
  const st = readNativeGatewayStatus();
  if (st && st.enabled) {
    b.textContent = '⚙ Gateway: ON';
    b.classList.add('on');
  } else {
    b.textContent = '⚙ Gateway';
    b.classList.remove('on');
  }
}

function renderModelPickerList(box) {
  if (!box) return;
  const all = listEnabledModels();
  const q = modelFilter.trim().toLowerCase();
  const filtered = q ? all.filter(({ m, p }) => m.id.toLowerCase().includes(q) || (p.name || '').toLowerCase().includes(q)) : all;
  box.innerHTML = '';
  if (!filtered.length) {
    box.innerHTML = '<div style="padding:8px;color:#9ca3af;font-size:12px">No models yet. Enable a provider and tap Scan Models.</div>';
    return;
  }
  for (const { p, m } of filtered) {
    const pinned = isPinned(p.id, m.id);
    const row = document.createElement('label');
    row.className = 'agy-cm-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'agy-cm-pin';
    cb.checked = pinned;
    cb.onchange = () => togglePin(p.id, m.id, cb.checked);

    const ico = document.createElement('span');
    ico.className = 'agy-cm-ico';
    ico.innerHTML = providerSvg(m.id);

    const nm = document.createElement('span');
    nm.className = 'agy-cm-name';
    nm.textContent = m.label;

    row.appendChild(cb);
    row.appendChild(ico);
    row.appendChild(nm);
    box.appendChild(row);
  }
}

function renderModalBody(body) {
  body.innerHTML = '';
  providers.forEach((p, idx) => {
    const box = document.createElement('div');
    box.className = 'agy-cm-pbox';
    box.innerHTML = `
      <label><input type="checkbox" data-f="enabled" ${p.enabled ? 'checked' : ''} style="width:auto;margin-right:6px">Enabled</label>
      <input type="text" placeholder="Provider name (e.g. OneAPI / DeepSeek / OpenRouter)" data-f="name" value="${escapeAttr(p.name)}">
      <input type="text" placeholder="Base URL (e.g. https://api.example.com/v1)" data-f="baseUrl" value="${escapeAttr(p.baseUrl)}">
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
      renderModalBody(body);
      const modal = document.getElementById('agy-cm-modal');
      if (modal) renderModelPickerList(modal.querySelector('#agy-cm-models'));
    };
    body.appendChild(box);
  });
}

function ensureDockAndModal() {
  if (!document.getElementById('agy-cm-dock')) {
    const dock = document.createElement('div');
    dock.id = 'agy-cm-dock';
    const bProv = document.createElement('button');
    bProv.id = 'agy-cm-btn-dock';
    bProv.className = 'agy-cm-pill';
    bProv.onclick = () => openModal();
    dock.appendChild(bProv);
    document.body.appendChild(dock);
    updateDockLabel();
  }

  if (!document.getElementById('agy-cm-modal')) {
    const modal = document.createElement('div');
    modal.id = 'agy-cm-modal';
    modal.innerHTML = `
      <div class="agy-cm-card">
        <div style="display:flex;align-items:center;margin-bottom:8px">
          <strong style="font-size:14px">Native LLM Gateway (Custom Models)</strong>
          <button class="agy-cm-btn ghost" id="agy-cm-close" style="margin-left:auto">Close</button>
        </div>
        <div id="agy-cm-native-banner" class="agy-cm-banner"></div>
        <div id="agy-cm-list"></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">
          <button class="agy-cm-btn ghost" id="agy-cm-add">+ Add Provider</button>
          <button class="agy-cm-btn" id="agy-cm-scan">↻ Scan Models</button>
        </div>
        <div class="agy-cm-sep"></div>
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
          <strong style="font-size:13px">Check models for Antigravity engine</strong>
          <button class="agy-cm-btn ghost" id="agy-cm-clear" style="margin-left:auto;padding:3px 7px;font-size:11px">Clear</button>
        </div>
        <input id="agy-cm-search" type="text" placeholder="Search model (e.g. deepseek, gpt, glm, claude)..." />
        <div id="agy-cm-models"></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">
          <button class="agy-cm-btn green" id="agy-cm-apply">Apply to Native Engine (Relaunch)</button>
          <button class="agy-cm-btn ghost" id="agy-cm-reset">Use Google Default (Relaunch)</button>
        </div>
        <div id="agy-cm-status" style="font-size:11px;color:#9ca3af;margin-top:8px"></div>
        <div class="agy-cm-sep"></div>
        <strong style="font-size:13px">Background Theme (Local)</strong>
        <div style="display:flex;gap:6px;align-items:center;margin-top:6px;flex-wrap:wrap">
          <input id="agy-cm-wall-file" type="file" accept="image/*" style="font-size:11px;max-width:210px">
          <button class="agy-cm-btn ghost" id="agy-cm-wall-clear" style="padding:4px 8px;font-size:11px">Remove BG</button>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:11px;color:#9ca3af;margin-top:6px">
          Darkness <input id="agy-cm-wall-dim" type="range" min="0.3" max="0.92" step="0.02" value="${wallpaper.dim}" style="flex:1">
        </label>
      </div>
    `;
    modal.onclick = (e) => {
      if (e.target === modal) modal.classList.remove('open');
    };
    document.body.appendChild(modal);
    modal.querySelector('#agy-cm-close').onclick = () => modal.classList.remove('open');
    modal.querySelector('#agy-cm-add').onclick = () => {
      providers.push({ id: 'prov-' + Date.now(), name: '', baseUrl: '', apiKey: '', enabled: true, models: [] });
      saveJson(STORE_KEY, providers);
      renderModalBody(modal.querySelector('#agy-cm-list'));
    };
    modal.querySelector('#agy-cm-clear').onclick = () => {
      state.pinnedKeys = [];
      saveJson(STATE_KEY, state);
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
    };
    modal.querySelector('#agy-cm-scan').onclick = async () => {
      const st = modal.querySelector('#agy-cm-status');
      st.textContent = 'Scanning /v1/models...';
      const r = await scanAllProviders();
      st.textContent = `Done: ${r.total} model(s) found, ${r.errors} error(s). Check models then tap Apply.`;
      renderModalBody(modal.querySelector('#agy-cm-list'));
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
    };
    modal.querySelector('#agy-cm-search').oninput = (e) => {
      modelFilter = e.target.value || '';
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
    };
    modal.querySelector('#agy-cm-apply').onclick = () => {
      applyNativeGateway(true, modal.querySelector('#agy-cm-status'));
    };
    modal.querySelector('#agy-cm-reset').onclick = () => {
      applyNativeGateway(false, modal.querySelector('#agy-cm-status'));
    };
    modal.querySelector('#agy-cm-wall-file').onchange = (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        wallpaper = { dataUrl: String(reader.result || ''), dim: Number(modal.querySelector('#agy-cm-wall-dim').value) || 0.72, enabled: true };
        saveJson(WALL_KEY, wallpaper);
        applyWallpaper();
      };
      reader.readAsDataURL(file);
    };
    modal.querySelector('#agy-cm-wall-dim').oninput = (e) => {
      wallpaper.dim = Number(e.target.value) || 0.72;
      saveJson(WALL_KEY, wallpaper);
      applyWallpaper();
    };
    modal.querySelector('#agy-cm-wall-clear').onclick = () => {
      wallpaper = { dataUrl: '', dim: 0.72, enabled: false };
      saveJson(WALL_KEY, wallpaper);
      applyWallpaper();
    };
  }
}

function updateBanner() {
  const b = document.getElementById('agy-cm-native-banner');
  if (!b) return;
  const st = readNativeGatewayStatus();
  if (st && st.enabled) {
    const count = Array.isArray(st.models) ? st.models.length : 0;
    b.textContent = `Native engine ACTIVE on custom OpenAI gateway: ${st.baseUrl || ''} (${count} model(s)). All chat, edits, terminal & tools use this gateway.`;
  } else {
    b.textContent = 'Native engine: Google Default (Gemini/Claude). Enable a provider, scan & check models, then tap Apply to Native Engine.';
  }
}

function openModal() {
  ensureDockAndModal();
  const modal = document.getElementById('agy-cm-modal');
  updateBanner();
  updateDockLabel();
  renderModalBody(modal.querySelector('#agy-cm-list'));
  renderModelPickerList(modal.querySelector('#agy-cm-models'));
  modal.classList.add('open');
}

function init() {
  injectStyles();
  applyWallpaper();
  ensureDockAndModal();
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'M' || e.key === 'm')) openModal();
  });
}

window.__AGY_CUSTOM_MODELS__ = {
  getProviders: () => providers,
  scanAllProviders,
  applyNativeGateway,
  readNativeGatewayStatus,
  openSettings: openModal,
  proxyUrl: PROXY_FALLBACK
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
