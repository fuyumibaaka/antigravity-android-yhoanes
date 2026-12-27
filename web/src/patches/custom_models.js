/*
 * custom_models.js — Custom OpenAI-compatible Base URL + API Key + Auto-Scan
 * Models + Direct Custom Chat + Local Wallpaper Dimmer for Antigravity Android.
 *
 * Fixes:
 * - Never overwrites built-in Google/Claude model rows inside the Model menu.
 * - Inserts pinned custom models strictly above "View Usage" (keeps Google
 *   models like Gemini Neon / Carbon / Helium / Hydrogen intact).
 * - Adds Direct Custom Chat drawer calling POST {baseUrl}/chat/completions
 *   (with CORS fallback via http://127.0.0.1:8046) so selected custom models
 *   genuinely answer instead of falling back to language_server (Gemini Neon).
 * - Adds local Wallpaper picker + dark scrim slider (stored on-device only).
 * - Moves floating pill out of the way of menu rows.
 */
'use strict';

const STORE_KEY = 'agy_custom_providers_v1';
const STATE_KEY = 'agy_custom_model_state_v1';
const WALL_KEY = 'agy_custom_wallpaper_v1';
const PROXY_FALLBACK = 'http://127.0.0.1:8046';
const EFFORTS = ['Low', 'Medium', 'High', 'Extra', 'Max'];
const EFFORT_MAP = { Low: 'low', Medium: 'medium', High: 'high', Extra: 'high', Max: 'high' };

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
  pinnedKeys: [],
  lastScanAt: 0
});
if (!Array.isArray(state.pinnedKeys)) state.pinnedKeys = [];
if (!state.effortByModel) state.effortByModel = {};

let wallpaper = loadJson(WALL_KEY, { dataUrl: '', dim: 0.72, enabled: false });
let chatMessages = [];
let chatBusy = false;
let isMutating = false;
let enhanceTimer = null;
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
  enhanceAllMenus(true);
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
  if (s.includes('muse')) {
    return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#e2e8f0" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="6.5"/><path d="M7 17L17 7"/></svg>';
  }
  return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><circle cx="12" cy="12" r="6" stroke="#94a3b8" stroke-width="1.8"/><circle cx="12" cy="12" r="2" fill="#38bdf8"/></svg>';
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

function listMenuModels() {
  return listEnabledModels().filter(({ p, m }) => isPinned(p.id, m.id));
}

function currentSignature() {
  const act = state.active ? `${state.active.providerId}:${state.active.modelId}:${state.active.effort}` : 'none';
  return `${act}|${state.pinnedKeys.join(',')}|${state.lastScanAt}`;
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

function setActiveCustomModel(providerId, modelId, effort) {
  const eff = effort || getEffort(modelId);
  state.effortByModel[modelId] = eff;
  state.active = { providerId, modelId, effort: eff };
  if (!isPinned(providerId, modelId)) {
    state.pinnedKeys.push(modelKey(providerId, modelId));
  }
  saveJson(STATE_KEY, state);
  syncComposerButton();
  updateChatHeader();
  enhanceAllMenus(true);
  const modal = document.getElementById('agy-cm-modal');
  if (modal && modal.classList.contains('open')) {
    renderModelPickerList(modal.querySelector('#agy-cm-models'));
  }
  window.dispatchEvent(
    new CustomEvent('agy:custom-model-selected', { detail: getActiveConfig() })
  );
}

function clearActiveCustomModel() {
  state.active = null;
  saveJson(STATE_KEY, state);
  // Restore hidden native composer button contents
  document.querySelectorAll('[data-agy-cm-btn-sig]').forEach((b) => {
    const ov = b.querySelector('.agy-cm-composer-overlay');
    if (ov) ov.remove();
    Array.from(b.children).forEach((ch) => {
      if (ch.dataset && ch.dataset.agyCmHidden === '1') {
        ch.style.display = '';
        delete ch.dataset.agyCmHidden;
      }
    });
    delete b.dataset.agyCmBtnSig;
  });
  updateChatHeader();
  enhanceAllMenus(true);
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
    .agy-cm-sep { height: 1px; background: rgba(255,255,255,0.08); margin: 6px 8px; }
    .agy-cm-row {
      display: flex; align-items: center; gap: 8px; padding: 8px 12px;
      border-radius: 6px; cursor: pointer; font-size: 13px; color: #e5e7eb;
      user-select: none; position: relative;
    }
    .agy-cm-row:hover { background: rgba(255,255,255,0.08); }
    .agy-cm-row.active { background: rgba(56,189,248,0.14); }
    .agy-cm-ico {
      width: 18px; height: 18px; display: inline-flex;
      align-items: center; justify-content: center; flex-shrink: 0;
    }
    .agy-cm-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .agy-cm-eff { color: #9ca3af; font-size: 12px; flex-shrink: 0; }
    .agy-cm-check { color: #38bdf8; font-size: 12px; margin-left: 2px; flex-shrink: 0; }
    .agy-cm-pin { width: 15px; height: 15px; accent-color: #38bdf8; cursor: pointer; flex-shrink: 0; }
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
    #agy-cm-dock {
      position: fixed; right: 10px; top: 8px; z-index: 2147483590;
      display: flex; gap: 6px; align-items: center;
    }
    .agy-cm-pill {
      background: rgba(18,21,28,0.88); border: 1px solid rgba(255,255,255,0.14);
      color: #e5e7eb; border-radius: 999px; padding: 5px 9px; font-size: 11px;
      cursor: pointer; backdrop-filter: blur(8px);
    }
    #agy-cm-modal, #agy-cm-chat {
      position: fixed; inset: 0; z-index: 2147483646; display: none;
      background: rgba(0,0,0,0.72); align-items: center; justify-content: center; padding: 10px;
    }
    #agy-cm-modal.open, #agy-cm-chat.open { display: flex; }
    .agy-cm-card {
      width: 100%; max-width: 460px; max-height: 88vh; overflow: auto;
      background: #14171d; border: 1px solid rgba(255,255,255,0.12);
      border-radius: 12px; padding: 14px; color: #e5e7eb; font-size: 13px;
    }
    .agy-cm-chat-card {
      display: flex; flex-direction: column; width: 100%; max-width: 520px; height: 86vh;
      background: rgba(16,19,25,0.94); border: 1px solid rgba(255,255,255,0.14);
      border-radius: 14px; padding: 12px; color: #e5e7eb; backdrop-filter: blur(10px);
    }
    #agy-cm-chat-log {
      flex: 1; overflow: auto; padding: 8px 4px; display: flex; flex-direction: column; gap: 8px;
    }
    .agy-cm-msg {
      padding: 8px 11px; border-radius: 10px; font-size: 13px; line-height: 1.45;
      white-space: pre-wrap; word-break: break-word; max-width: 90%;
    }
    .agy-cm-msg.user { align-self: flex-end; background: #2563eb; color: #fff; }
    .agy-cm-msg.assistant { align-self: flex-start; background: rgba(255,255,255,0.08); color: #f3f4f6; }
    .agy-cm-msg.err { align-self: flex-start; background: rgba(239,68,68,0.2); color: #fca5a5; }
    .agy-cm-card input[type="text"],
    .agy-cm-card input[type="password"],
    .agy-cm-card input:not([type]),
    #agy-cm-chat-in {
      width: 100%; background: #0d0f13; border: 1px solid rgba(255,255,255,0.14);
      color: #f3f4f6; border-radius: 6px; padding: 7px 9px; margin: 4px 0 8px; font-size: 12px;
    }
    .agy-cm-btn {
      background: #2563eb; color: #fff; border: 0; border-radius: 6px;
      padding: 6px 10px; font-size: 12px; cursor: pointer; margin-right: 6px;
    }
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
    .agy-cm-eff-bar { display: flex; gap: 4px; flex-wrap: wrap; margin: 6px 0 8px; }
    .agy-cm-eff-pill {
      padding: 4px 8px; border-radius: 6px; font-size: 11px; cursor: pointer;
      background: rgba(255,255,255,0.07); color: #cbd5e1; border: 1px solid transparent;
    }
    .agy-cm-eff-pill.active {
      background: rgba(56,189,248,0.2); color: #38bdf8; border-color: rgba(56,189,248,0.45);
    }
    .agy-cm-composer-overlay {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 12px; color: #f3f4f6; max-width: 175px;
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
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
  const preferRight = rect.right + 150 < window.innerWidth;
  const left = preferRight ? rect.right + 6 : Math.max(8, Math.min(window.innerWidth - 156, rect.right - 150));
  const top = Math.min(window.innerHeight - 230, Math.max(8, rect.top));
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
  effortPop = pop;
}

function findModelMenuInfo() {
  const results = [];
  const viewUsageEls = [];
  const nodes = document.querySelectorAll('div, span, button');
  for (const el of nodes) {
    if (el.closest('#agy-cm-modal') || el.closest('#agy-cm-chat') || el.closest('#agy-cm-effort-pop')) continue;
    if (el.children.length === 0 && el.textContent && el.textContent.trim() === 'View Usage') {
      viewUsageEls.push(el);
    }
  }
  for (const vu of viewUsageEls) {
    let row = vu;
    let menu = null;
    let p = vu.parentElement;
    for (let depth = 0; depth < 8 && p && p !== document.body; depth++) {
      const txt = p.textContent || '';
      if (txt.includes('Model') && p.offsetWidth >= 180 && p.offsetWidth <= 560 && p.offsetHeight >= 120 && p.offsetHeight <= 920) {
        menu = p;
        break;
      }
      row = p;
      p = p.parentElement;
    }
    if (menu && row && row.parentElement) {
      results.push({ menu, viewUsageRow: row });
    }
  }
  return results;
}

function renderCustomSection(info, force) {
  const { menu, viewUsageRow } = info;
  const sig = currentSignature();
  if (!force && menu.dataset.agyCmSig === sig && menu.querySelector('.agy-cm-section')) {
    return;
  }

  isMutating = true;
  try {
    menu.querySelectorAll('.agy-cm-section').forEach((n) => n.remove());

    const headerCandidates = menu.querySelectorAll('div, span, h2, h3');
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

    const list = listMenuModels();
    const sec = document.createElement('div');
    sec.className = 'agy-cm-section';

    if (list.length) {
      const sep = document.createElement('div');
      sep.className = 'agy-cm-sep';
      sec.appendChild(sep);

      for (const { p, m } of list) {
        const eff = getEffort(m.id);
        const isAct = state.active && state.active.providerId === p.id && state.active.modelId === m.id;
        const row = document.createElement('div');
        row.className = 'agy-cm-row' + (isAct ? ' active' : '');
        row.innerHTML =
          `<span class="agy-cm-ico">${providerSvg(m.id)}</span>` +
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

      const openChatRow = document.createElement('div');
      openChatRow.className = 'agy-cm-row';
      openChatRow.style.color = '#38bdf8';
      openChatRow.style.fontSize = '12px';
      openChatRow.textContent = '💬 Chat with selected custom model';
      openChatRow.onclick = (e) => {
        e.stopPropagation();
        openChat();
      };
      sec.appendChild(openChatRow);
    }

    const manage = document.createElement('div');
    manage.className = 'agy-cm-row';
    manage.style.color = '#9ca3af';
    manage.style.fontSize = '12px';
    manage.textContent = list.length ? '⚙ Pick / Scan Custom Models' : '+ Pick Custom Models (Scan / Base URL)';
    manage.onclick = (e) => {
      e.stopPropagation();
      openModal();
    };
    sec.appendChild(manage);

    // Strictly insert ABOVE the "View Usage" row (below built-in Google models)
    viewUsageRow.parentElement.insertBefore(sec, viewUsageRow);
    menu.dataset.agyCmSig = sig;
  } finally {
    isMutating = false;
  }
}

function isInsideMenuOrDialog(el) {
  let p = el;
  while (p && p !== document.body) {
    const role = p.getAttribute && p.getAttribute('role');
    if (role === 'dialog' || role === 'menu' || role === 'listbox') return true;
    const txt = p.textContent || '';
    if (txt.includes('View Usage') && p.offsetHeight > 120) return true;
    p = p.parentElement;
  }
  return false;
}

function syncComposerButton() {
  if (!state.active) return;
  const sig = `${state.active.modelId}|${state.active.effort}`;
  const btns = document.querySelectorAll('button');
  for (const b of btns) {
    if (b.closest('#agy-cm-modal') || b.closest('#agy-cm-chat') || b.closest('#agy-cm-effort-pop') || b.closest('#agy-cm-dock')) continue;
    // CRITICAL: never touch buttons inside the Model menu / bottom sheet!
    if (isInsideMenuOrDialog(b)) continue;
    const rect = b.getBoundingClientRect();
    if (rect.height === 0 || rect.height > 48 || rect.width > 290) continue;
    if (rect.bottom < window.innerHeight - 280) continue;
    const t = (b.textContent || '').trim();
    if (!/(Gemini|Claude|Orchestrator|DeepSeek|GPT|GLM|MiniMax|Muse)/i.test(t)) continue;
    if (!/(Low|Medium|High|Extra|Max)/i.test(t)) continue;
    if (b.dataset.agyCmBtnSig === sig) continue;
    isMutating = true;
    try {
      let ov = b.querySelector('.agy-cm-composer-overlay');
      if (!ov) {
        Array.from(b.children).forEach((ch) => {
          if (ch.style.display !== 'none') {
            ch.style.display = 'none';
            ch.dataset.agyCmHidden = '1';
          }
        });
        ov = document.createElement('span');
        ov.className = 'agy-cm-composer-overlay';
        b.appendChild(ov);
      }
      ov.innerHTML = `${providerSvg(state.active.modelId)}<span style="overflow:hidden;text-overflow:ellipsis">${escapeAttr(state.active.modelId)}</span><span class="agy-cm-eff">${escapeAttr(state.active.effort)}</span>`;
      b.dataset.agyCmBtnSig = sig;
    } finally {
      isMutating = false;
    }
  }
}

function enhanceAllMenus(force) {
  if (isMutating) return;
  for (const info of findModelMenuInfo()) {
    renderCustomSection(info, !!force);
  }
  syncComposerButton();
}

function scheduleEnhance() {
  if (isMutating || enhanceTimer) return;
  enhanceTimer = setTimeout(() => {
    enhanceTimer = null;
    enhanceAllMenus(false);
  }, 120);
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
    const eff = getEffort(m.id);
    const pinned = isPinned(p.id, m.id);
    const isAct = state.active && state.active.providerId === p.id && state.active.modelId === m.id;
    const row = document.createElement('div');
    row.className = 'agy-cm-row' + (isAct ? ' active' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'agy-cm-pin';
    cb.checked = pinned;
    cb.onclick = (e) => {
      e.stopPropagation();
      togglePin(p.id, m.id, cb.checked);
    };

    const ico = document.createElement('span');
    ico.className = 'agy-cm-ico';
    ico.innerHTML = providerSvg(m.id);

    const nm = document.createElement('span');
    nm.className = 'agy-cm-name';
    nm.textContent = m.label;

    const ef = document.createElement('span');
    ef.className = 'agy-cm-eff';
    ef.textContent = eff;

    row.appendChild(cb);
    row.appendChild(ico);
    row.appendChild(nm);
    row.appendChild(ef);
    if (isAct) {
      const ck = document.createElement('span');
      ck.className = 'agy-cm-check';
      ck.textContent = '✓';
      row.appendChild(ck);
    }

    row.onclick = () => setActiveCustomModel(p.id, m.id, eff);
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
      <input type="text" placeholder="Provider name (e.g. DeepSeek / OpenAI / OneAPI)" data-f="name" value="${escapeAttr(p.name)}">
      <input type="text" placeholder="Base URL (e.g. https://api.openai.com/v1)" data-f="baseUrl" value="${escapeAttr(p.baseUrl)}">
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

function updateChatHeader() {
  const el = document.getElementById('agy-cm-chat-title');
  if (!el) return;
  const cfg = getActiveConfig();
  el.textContent = cfg ? `${cfg.modelId} · ${cfg.effort}` : 'No custom model selected';
}

function renderChatLog() {
  const log = document.getElementById('agy-cm-chat-log');
  if (!log) return;
  log.innerHTML = '';
  for (const m of chatMessages) {
    const div = document.createElement('div');
    div.className = 'agy-cm-msg ' + m.role;
    div.textContent = m.content;
    log.appendChild(div);
  }
  log.scrollTop = log.scrollHeight;
}

async function sendDirectChat() {
  if (chatBusy) return;
  const cfg = getActiveConfig();
  const inp = document.getElementById('agy-cm-chat-in');
  const prompt = (inp && inp.value || '').trim();
  if (!prompt) return;
  if (!cfg) {
    chatMessages.push({ role: 'err', content: 'Select a custom model first in ⚙ Providers.' });
    renderChatLog();
    return;
  }

  inp.value = '';
  chatMessages.push({ role: 'user', content: prompt });
  const reply = { role: 'assistant', content: '...' };
  chatMessages.push(reply);
  renderChatLog();
  chatBusy = true;

  const payload = {
    model: cfg.modelId,
    messages: chatMessages
      .filter((x) => x.role === 'user' || x.role === 'assistant')
      .slice(0, -1)
      .map((x) => ({ role: x.role, content: x.content })),
    stream: false
  };
  if (EFFORT_MAP[cfg.effort]) payload.reasoning_effort = EFFORT_MAP[cfg.effort];

  const headers = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers['Authorization'] = 'Bearer ' + cfg.apiKey.trim();

  let done = false;
  for (const url of candidateUrls(cfg.baseUrl, '/chat/completions')) {
    try {
      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error((data && data.error && (data.error.message || data.error)) || ('HTTP ' + res.status));
      reply.content = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || JSON.stringify(data);
      done = true;
      break;
    } catch (_) {}
  }

  if (!done) {
    try {
      const pHeaders = { 'Content-Type': 'application/json', 'X-Target-Base-Url': cfg.baseUrl };
      if (cfg.apiKey) pHeaders['Authorization'] = 'Bearer ' + cfg.apiKey.trim();
      const res = await fetch(PROXY_FALLBACK + '/v1/chat/completions', {
        method: 'POST',
        headers: pHeaders,
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error((data && data.error && (data.error.message || data.error)) || ('HTTP ' + res.status));
      reply.content = (data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || JSON.stringify(data);
      done = true;
    } catch (err) {
      reply.role = 'err';
      reply.content = 'Request failed: ' + err.message + ' (check Base URL/Key or run env/custom_model_proxy.py)';
    }
  }

  chatBusy = false;
  renderChatLog();
}

function ensureDockAndModals() {
  if (!document.getElementById('agy-cm-dock')) {
    const dock = document.createElement('div');
    dock.id = 'agy-cm-dock';
    const bChat = document.createElement('button');
    bChat.className = 'agy-cm-pill';
    bChat.textContent = '💬 Custom';
    bChat.onclick = () => openChat();
    const bProv = document.createElement('button');
    bProv.className = 'agy-cm-pill';
    bProv.textContent = '⚙ Providers';
    bProv.onclick = () => openModal();
    dock.appendChild(bChat);
    dock.appendChild(bProv);
    document.body.appendChild(dock);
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
          <button class="agy-cm-btn ghost" id="agy-cm-reset-google">Use Google Model</button>
        </div>
        <div id="agy-cm-status" style="font-size:11px;color:#9ca3af;margin:8px 0"></div>
        <div class="agy-cm-sep" style="margin:10px 0"></div>
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
          <strong style="font-size:13px">Check models to show in Model menu</strong>
          <button class="agy-cm-btn ghost" id="agy-cm-clear" style="margin-left:auto;margin-right:0;padding:3px 7px;font-size:11px">Clear</button>
        </div>
        <div class="agy-cm-eff-bar" id="agy-cm-eff-bar"></div>
        <input id="agy-cm-search" type="text" placeholder="Search model (e.g. deepseek, gpt, glm, claude)..." />
        <div id="agy-cm-models"></div>
        <div class="agy-cm-sep" style="margin:12px 0"></div>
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
    modal.querySelector('#agy-cm-reset-google').onclick = () => {
      clearActiveCustomModel();
      modal.querySelector('#agy-cm-status').textContent = 'Switched back to Google built-in model.';
    };
    modal.querySelector('#agy-cm-clear').onclick = () => {
      state.pinnedKeys = [];
      saveJson(STATE_KEY, state);
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
      enhanceAllMenus(true);
    };
    modal.querySelector('#agy-cm-add').onclick = () => {
      providers.push({ id: 'prov-' + Date.now(), name: '', baseUrl: '', apiKey: '', enabled: true, models: [] });
      saveJson(STORE_KEY, providers);
      renderModalBody(modal.querySelector('#agy-cm-list'), modal.querySelector('#agy-cm-status'));
    };
    modal.querySelector('#agy-cm-scan').onclick = async () => {
      const st = modal.querySelector('#agy-cm-status');
      st.textContent = 'Scanning /v1/models...';
      const r = await scanAllProviders();
      st.textContent = `Done: ${r.total} model(s) found, ${r.errors} error(s). Check models below.`;
      renderModalBody(modal.querySelector('#agy-cm-list'), st);
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
      renderEffortBar(modal.querySelector('#agy-cm-eff-bar'));
    };
    modal.querySelector('#agy-cm-search').oninput = (e) => {
      modelFilter = e.target.value || '';
      renderModelPickerList(modal.querySelector('#agy-cm-models'));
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

  if (!document.getElementById('agy-cm-chat')) {
    const chat = document.createElement('div');
    chat.id = 'agy-cm-chat';
    chat.innerHTML = `
      <div class="agy-cm-chat-card">
        <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px">
          <strong id="agy-cm-chat-title" style="font-size:13px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">Custom Chat</strong>
          <button class="agy-cm-btn ghost" id="agy-cm-chat-new" style="padding:4px 8px;font-size:11px">New</button>
          <button class="agy-cm-btn ghost" id="agy-cm-chat-close" style="padding:4px 8px;font-size:11px;margin-right:0">Close</button>
        </div>
        <div id="agy-cm-chat-log"></div>
        <div style="display:flex;gap:6px;align-items:center;margin-top:6px">
          <input id="agy-cm-chat-in" type="text" placeholder="Ask selected custom model..." style="margin:0;flex:1">
          <button class="agy-cm-btn" id="agy-cm-chat-send" style="margin:0">Send</button>
        </div>
      </div>
    `;
    chat.onclick = (e) => {
      if (e.target === chat) chat.classList.remove('open');
    };
    document.body.appendChild(chat);
    chat.querySelector('#agy-cm-chat-close').onclick = () => chat.classList.remove('open');
    chat.querySelector('#agy-cm-chat-new').onclick = () => {
      chatMessages = [];
      renderChatLog();
    };
    chat.querySelector('#agy-cm-chat-send').onclick = () => sendDirectChat();
    chat.querySelector('#agy-cm-chat-in').onkeydown = (e) => {
      if (e.key === 'Enter') sendDirectChat();
    };
  }
}

function openModal() {
  ensureDockAndModals();
  const modal = document.getElementById('agy-cm-modal');
  renderModalBody(modal.querySelector('#agy-cm-list'), modal.querySelector('#agy-cm-status'));
  renderModelPickerList(modal.querySelector('#agy-cm-models'));
  renderEffortBar(modal.querySelector('#agy-cm-eff-bar'));
  modal.classList.add('open');
}

function openChat() {
  ensureDockAndModals();
  updateChatHeader();
  renderChatLog();
  document.getElementById('agy-cm-chat').classList.add('open');
}

function init() {
  injectStyles();
  applyWallpaper();
  ensureDockAndModals();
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
  clearActiveCustomModel,
  scanAllProviders,
  openSettings: openModal,
  openChat,
  proxyUrl: PROXY_FALLBACK
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
