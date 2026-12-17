/* 网页阅读 · Web Reader — background service worker */
'use strict';

importScripts('theme.js');

const DEFAULT_SETTINGS = Object.assign({
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  apiKey: '',
  systemPrompt: '你是一个网页伴读助手。用户给你一段从网页中提取的文字，并就此提问。只依据给定文字作答；文字缺失或没有相关内容就直说，不要编造。用简体中文，简洁直接。',
  autoAnswer: false,
  answerLang: 'zh',
  uiLang: 'zh'
}, typeof WR_APPEARANCE_DEFAULTS !== 'undefined' ? WR_APPEARANCE_DEFAULTS : {});
const MAX_CHARS = 20000;

async function getSettings() {
  const { wrSettings } = await chrome.storage.local.get('wrSettings');
  return { ...DEFAULT_SETTINGS, ...(wrSettings || {}) };
}

function languagePrompt(lang) {
  if (lang === 'en') return '【语言要求】无论前文如何要求，请一律用英文（English）回答。';
  if (lang === 'auto') return '【语言要求】无论前文如何要求，请用与所给文字相同的语言回答。';
  return '【语言要求】无论前文如何要求，请一律用简体中文回答。';
}

/* 在页面中执行：提取整页或选中文字 */ function extractInPage(mode) {
  const MAX = 20000;
  const out = { ok: true, mode, title: document.title || '', url: location.href };
  if (mode !== 'selection') {
    let isPdf = false;
    try {
      isPdf = (document.contentType === 'application/pdf') || !!document.querySelector('embed[type="application/pdf"], object[type="application/pdf"]');
    } catch (e) { }
    if (isPdf) return { ok: false, code: 'pdf', title: out.title, url: out.url };
  }
  function clean(s) {
    return (s || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  if (mode === 'selection') {
    let text = '';
    try {
      const sel = window.getSelection();
      if (sel) text = sel.toString();
    } catch (e) { }
    const ae = document.activeElement;
    if (!text && ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && /^(text|search|url|email|tel)$/i.test(ae.type || '')))) {
      try {
        if (typeof ae.selectionStart === 'number' && ae.selectionEnd > ae.selectionStart) {
          text = ae.value.substring(ae.selectionStart, ae.selectionEnd);
        }
      } catch (e) { }
    }
    text = clean(text);
    if (!text) return { ok: false, code: 'no_selection', title: out.title, url: out.url };
    if (text.length > MAX) { out.truncated = true; text = text.slice(0, MAX); }
    out.text = text;
    out.chars = text.length;
    return out;
  }
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'IFRAME', 'NAV', 'FOOTER', 'ASIDE', 'FORM', 'BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'OPTION', 'DIALOG']);
  const BLOCK = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'NAV', 'ASIDE', 'MAIN', 'UL', 'OL', 'TABLE', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'HR', 'DD', 'DT', 'FIGURE', 'FIGCAPTION', 'DETAILS', 'SUMMARY']);
  function walk(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    const tag = node.tagName;
    if (SKIP.has(tag)) return '';
    try {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return '';
      if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) return '';
    } catch (e) { }
    if (tag === 'BR') return '\n';
    let s = '';
    const children = node.childNodes;
    for (let i = 0; i < children.length; i++) s += walk(children[i]);
    if (tag === 'LI') return '\n- ' + s + '\n';
    if (BLOCK.has(tag)) return '\n' + s + '\n';
    if (tag === 'TD' || tag === 'TH') return s + '  ';
    return s;
  }
  function pick(sel, min) {
    const el = document.querySelector(sel);
    if (!el) return null;
    const t = (el.innerText || el.textContent || '').trim();
    return t.length >= min ? el : null;
  }
  let root = pick('article', 200) || pick('[role="main"]', 200) || pick('main', 200) || document.body;
  if (!root) return { ok: false, code: 'no_text', title: out.title, url: out.url };
  let text = clean(walk(root));
  if (!text && document.body) text = clean(document.body.innerText || '');
  if (!text) return { ok: false, code: 'no_text', title: out.title, url: out.url };
  out.root = root === document.body ? 'body' : (root.tagName || '').toLowerCase();
  if (text.length > MAX) { out.truncated = true; text = text.slice(0, MAX); }
  out.text = text;
  out.chars = text.length;
  return out;
}

async function injectFloat(tabId) {
  try {
    const results = await chrome.scripting.executeScript({ target: { tabId }, files: ['i18n.js', 'theme.js', 'content.js'] });
    const r = results && results[0] && results[0].result;
    if (r && r.ok === false) return { ok: false, error: r.error || 'inject_failed' };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/* 在页面中执行：收集可识别的图片地址 */ function collectImagesInPage(maxImages, minSize) {
  const out = [];
  const seen = new Set();
  const MIN = Math.max(24, minSize || 48);
  const MAXLEN = 2000000;
  function add(src, width, height, alt) {
    if (!src || out.length >= maxImages) return;
    src = String(src).trim();
    if (!/^(https?:|data:)/i.test(src)) return;
    if (src.length > MAXLEN) return;
    if (seen.has(src)) return;
    seen.add(src);
    out.push({ src: src, width: width || 0, height: height || 0, alt: alt || '' });
  }
  const imgs = document.images || [];
  for (let i = 0; i < imgs.length; i++) {
    if (out.length >= maxImages) break;
    const img = imgs[i];
    const w = img.naturalWidth || img.width || 0;
    const h = img.naturalHeight || img.height || 0;
    if (w < MIN || h < MIN) continue;
    let src = img.currentSrc || img.src || '';
    if (!src && img.srcset) {
      try { src = img.srcset.split(',')[0].trim().split(/\s+/)[0]; } catch (e) { }
    }
    if (!/^(https?:|data:)/i.test(src || '')) continue;
    try {
      if (img.style && (img.style.display === 'none' || img.style.visibility === 'hidden')) continue;
      const r = img.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
    } catch (e) { }
    add(src, w, h, img.alt);
  }
  if (out.length < maxImages) {
    const lazy = document.querySelectorAll('img[data-src], img[data-original], img[data-lazy-src]');
    for (let i = 0; i < lazy.length && out.length < maxImages; i++) {
      const img = lazy[i];
      const w = img.naturalWidth || img.width || 0;
      const h = img.naturalHeight || img.height || 0;
      if (w < MIN || h < MIN) continue;
      const src = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src') || '';
      add(src, w, h, img.alt);
    }
  }
  if (out.length < maxImages) {
    const canvases = document.querySelectorAll('canvas');
    for (let i = 0; i < canvases.length && out.length < maxImages; i++) {
      const c = canvases[i];
      if (c.width < MIN || c.height < MIN) continue;
      try {
        const url = c.toDataURL('image/png');
        if (url && url.length <= MAXLEN) add(url, c.width, c.height, '');
      } catch (e) { }
    }
  }
  return out;
}

let offscreenCreating = null;

async function ensureOffscreen() {
  if (!chrome.offscreen) throw new Error('offscreen_unsupported');
  try {
    if (chrome.offscreen.hasDocument && await chrome.offscreen.hasDocument()) return;
  } catch (e) { }
  if (offscreenCreating) { await offscreenCreating; return; }
  offscreenCreating = chrome.offscreen.createDocument({
    url: 'ocr.html',
    reasons: ['WORKERS'],
    justification: 'Run local OCR on page images'
  }).catch((e) => {
    const m = String((e && e.message) || e);
    if (!/single offscreen|Only a single/i.test(m)) throw e;
  }).finally(() => { offscreenCreating = null; });
  await offscreenCreating;
}

async function runOcrImages(images, lang) {
  await ensureOffscreen();
  return await chrome.runtime.sendMessage({
    type: 'wrOcrRun',
    images: images,
    lang: lang || 'chi_sim+eng',
    maxChars: 6000
  });
}

async function collectImagesForOcr(tabId, windowId, maxImages) {
  try {
    let tab = null;
    if (tabId != null) {
      try { tab = await chrome.tabs.get(tabId); } catch (e) { tab = null; }
    }
    if (!tab) tab = await queryActiveTab(windowId);
    if (!tab || tab.id == null) return { ok: false, code: 'no_tab' };
    const url = tab.url || '';
    const restricted = restrictedCode(url);
    if (restricted) return { ok: false, code: restricted };
    if (/\.pdf($|[?#])/i.test(url)) return { ok: false, code: 'pdf' };
    let results;
    try {
      results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: collectImagesInPage,
        args: [Math.max(1, Math.min(12, maxImages || 6)), 48]
      });
    } catch (e) {
      const mapped = mapExecError(e, url);
      if (mapped.code === 'cannot_access' && /\.pdf($|[?#])/i.test(url)) return { ok: false, code: 'pdf' };
      return mapped;
    }
    const seen = new Set();
    const images = [];
    const limit = Math.max(1, Math.min(12, maxImages || 6));
    const sorted = (results || []).slice().sort((a, b) => (a.frameId || 0) - (b.frameId || 0));
    for (const r of sorted) {
      const arr = r && r.result;
      if (!Array.isArray(arr)) continue;
      for (const it of arr) {
        if (!it || !it.src || seen.has(it.src)) continue;
        seen.add(it.src);
        images.push(it.src);
        if (images.length >= limit) break;
      }
      if (images.length >= limit) break;
    }
    return { ok: true, images: images, url: url, title: tab.title || '' };
  } catch (e) {
    return { ok: false, code: 'cannot_access', error: String((e && e.message) || e) };
  }
}

function toastPayload(msg) {
  const s = msg.settings || {};
  return {
    type: 'wrToast',
    action: msg.action || 'show',
    text: msg.text == null ? '' : String(msg.text),
    settings: {
      uiLang: s.uiLang || 'zh',
      answerToast: s.answerToast !== false,
      toastPos: s.toastPos || 'br',
      toastSeconds: s.toastSeconds == null ? 8 : s.toastSeconds,
      toastWidth: s.toastWidth || 420,
      toastHeight: s.toastHeight || 280,
      toastOpacity: s.toastOpacity == null ? 92 : s.toastOpacity,
      toastBg: s.toastBg || '#1F2430'
    }
  };
}

async function resolveToastTab(msg, sender) {
  if (msg && msg.tabId != null) {
    try { return await chrome.tabs.get(msg.tabId); } catch (e) { return null; }
  }
  if (sender && sender.tab && sender.tab.id != null) return sender.tab;
  return await queryActiveTab(msg && msg.windowId);
}

async function handleAnswerToast(msg, sender) {
  try {
    const tab = await resolveToastTab(msg, sender);
    if (!tab || tab.id == null) return { ok: false, code: 'no_tab' };
    const url = tab.url || '';
    const restricted = restrictedCode(url);
    if (restricted) return { ok: false, code: restricted };
    const payload = toastPayload(msg);
    try {
      await chrome.tabs.sendMessage(tab.id, payload);
    } catch (e) {
      /* The page may have an orphaned toast script from a previous extension
         instance (after reload/upgrade), whose guard would skip re-injection.
         Reset its flag and remove the stale host before injecting fresh files. */
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: function () {
            try {
              window.__wrToastLoaded = false;
              const h = document.getElementById('wr-web-reader-toast-host');
              if (h) h.remove();
            } catch (err) { }
          }
        });
      } catch (err) { }
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['i18n.js', 'theme.js', 'toast.js'] });
      await chrome.tabs.sendMessage(tab.id, payload);
    }
    return { ok: true, tabId: tab.id };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function captureAndOcrRegion(tab, rect, vw, vh, lang) {
  let image;
  try {
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (e) {
    return { ok: false, code: 'capture_failed', error: String((e && e.message) || e) };
  }
  if (!image) return { ok: false, code: 'capture_failed', error: 'empty screenshot' };
  if (!chrome.offscreen) return { ok: false, code: 'ocr_unsupported' };
  await ensureOffscreen();
  let res;
  try {
    res = await chrome.runtime.sendMessage({
      type: 'wrOcrRegion',
      image: image,
      rect: rect,
      vw: Number(vw) || 0,
      vh: Number(vh) || 0,
      lang: lang || 'chi_sim+eng',
      maxChars: 12000
    });
  } catch (e) {
    return { ok: false, code: 'error', error: String((e && e.message) || e) };
  }
  if (!res) return { ok: false, code: 'error', error: 'empty OCR response' };
  return res;
}

function broadcastRegionResult(target, tabId, payload) {
  const msg = Object.assign({ type: 'wrRegionResult' }, payload || {});
  if (target === 'panel') {
    try {
      const p = chrome.runtime.sendMessage(msg);
      if (p && p.catch) p.catch(() => {});
    } catch (e) { }
    return;
  }
  if (tabId != null) {
    try {
      const p = chrome.tabs.sendMessage(tabId, msg);
      if (p && p.catch) p.catch(() => {});
    } catch (e) { }
  }
}

async function startRegionSelection(opts, sender) {
  try {
    opts = opts || {};
    const target = opts.target === 'float' ? 'float' : 'panel';
    let tab = null;
    if (opts.tabId != null) {
      try { tab = await chrome.tabs.get(opts.tabId); } catch (e) { tab = null; }
    }
    if (!tab && !opts.fromPanel && sender && sender.tab && sender.tab.id != null) tab = sender.tab;
    if (!tab) tab = await queryActiveTab(opts.windowId);
    if (!tab || tab.id == null) return { ok: false, code: 'no_tab' };
    const url = tab.url || '';
    const restricted = restrictedCode(url);
    if (restricted) return { ok: false, code: restricted };
    if (/\.pdf($|[?#])/i.test(url)) return { ok: false, code: 'pdf' };
    let inject;
    try {
      inject = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: false },
        files: ['i18n.js', 'region.js']
      });
    } catch (e) {
      const mapped = mapExecError(e, url);
      if (mapped.code === 'cannot_access' && /\.pdf($|[?#])/i.test(url)) return { ok: false, code: 'pdf' };
      return mapped;
    }
    if (inject && inject[0] && inject[0].result && inject[0].result.ok === false) {
      return { ok: false, code: 'cannot_access', error: inject[0].result.error || 'inject_failed' };
    }
    let r;
    try {
      r = await chrome.tabs.sendMessage(tab.id, {
        type: 'wrRegionStart',
        lang: opts.lang || 'chi_sim+eng',
        uiLang: opts.uiLang === 'en' ? 'en' : 'zh',
        target: target
      });
    } catch (e) {
      return { ok: false, code: 'cannot_access', error: String((e && e.message) || e) };
    }
    if (!r) return { ok: false, code: 'cannot_access', error: 'empty result' };
    if (r.ok) return { ok: true, tabId: tab.id };
    return r;
  } catch (e) {
    return { ok: false, code: 'error', error: String((e && e.message) || e) };
  }
}

async function handleRegionFinish(msg, sender) {
  const tab = sender && sender.tab;
  const target = msg.target === 'float' ? 'float' : 'panel';
  const tabId = tab && tab.id;
  let payload;
  try {
    if (!tab || tabId == null) {
      payload = { ok: false, code: 'no_tab' };
    } else {
      const url = tab.url || '';
      const restricted = restrictedCode(url);
      const rect = msg.rect || {};
      const w = Number(rect.w);
      const h = Number(rect.h);
      if (restricted) {
        payload = { ok: false, code: restricted };
      } else if (!(w >= 6) || !(h >= 6)) {
        payload = { ok: false, code: 'too_small' };
      } else {
        let res;
        try {
          res = await captureAndOcrRegion(tab, rect, msg.vw, msg.vh, msg.lang);
        } catch (e) {
          res = { ok: false, code: 'error', error: String((e && e.message) || e) };
        }
        if (!res || !res.ok) {
          payload = { ok: false, code: (res && res.code) || 'error', error: (res && res.error) || '' };
        } else {
          const text = String(res.text || '').trim();
          payload = text ? { ok: true, text: text, chars: text.length } : { ok: false, code: 'no_text_ocr' };
        }
      }
      if (tab) {
        payload.tabId = tabId;
        payload.title = tab.title || '';
        payload.url = tab.url || '';
      }
    }
  } catch (e) {
    payload = { ok: false, code: 'error', error: String((e && e.message) || e) };
  }
  broadcastRegionResult(target, tabId, payload);
  return payload;
}

function handleRegionCancel(msg, sender) {
  const target = msg.target === 'float' ? 'float' : 'panel';
  const tabId = sender && sender.tab && sender.tab.id;
  broadcastRegionResult(target, tabId, { ok: false, code: 'cancelled' });
  return { ok: true };
}

function restrictedCode(url) {
  if (!url) return 'internal';
  if (/^(edge|chrome|about|devtools|view-source|chrome-extension|extension):/i.test(url)) return 'internal';
  if (/^https?:\/\/(chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons)/i.test(url)) return 'store';
  return '';
}

function mapExecError(e, url) {
  const message = String((e && e.message) || e);
  if (/^file:/i.test(url || '')) {
    if (/Cannot access|permission|denied|not allowed/i.test(message)) return { ok: false, code: 'file_denied', error: message };
    return { ok: false, code: 'cannot_access', error: message };
  }
  if (/Cannot access|must request permission|permission/i.test(message)) return { ok: false, code: 'no_permission', error: message };
  return { ok: false, code: 'cannot_access', error: message };
}

async function queryActiveTab(windowId) {
  const tries = [];
  if (windowId != null) tries.push({ active: true, windowId });
  tries.push({ active: true, lastFocusedWindow: true });
  tries.push({ active: true });
  for (const q of tries) {
    try {
      const tabs = await chrome.tabs.query(q);
      if (tabs && tabs.length) return tabs[0];
    } catch (e) { }
  }
  return null;
}

async function readActiveTab(mode, tabId, windowId) {
  try {
    let tab = null;
    if (tabId != null) {
      try { tab = await chrome.tabs.get(tabId); } catch (e) { tab = null; }
    }
    if (!tab) tab = await queryActiveTab(windowId);
    if (!tab || tab.id == null) return { ok: false, code: 'no_tab' };
    const url = tab.url || '';
    const restricted = restrictedCode(url);
    if (restricted) return { ok: false, code: restricted, url: url };

    let top;
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: false },
        func: extractInPage,
        args: [mode === 'selection' ? 'selection' : 'page']
      });
      top = results && results[0] && results[0].result;
    } catch (e) {
      return mapExecError(e, url);
    }
    if (!top) return { ok: false, code: 'cannot_access', error: 'empty result' };
    if (top.ok === false && top.code !== 'no_text' && top.code !== 'no_selection') return top;

    const shortText = top.ok === true && (top.chars || 0) < 30;
    const needFrames = shortText || (top.ok === false && (top.code === 'no_text' || top.code === 'no_selection'));
    if (needFrames) {
      let results2 = null;
      try {
        results2 = await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: extractInPage,
          args: [mode === 'selection' ? 'selection' : 'page']
        });
      } catch (e) { results2 = null; }
      if (results2) {
        const oks = results2.map((r) => r && r.result).filter((r) => r && r.ok && r.text && String(r.text).trim());
        if (oks.length) {
          if (mode === 'selection') return oks[0];
          const texts = [];
          for (const r of oks) {
            const tx = String(r.text).trim();
            if (texts.indexOf(tx) === -1) texts.push(tx);
          }
          let combined = texts.join('\n\n');
          if (combined) {
            let truncated = false;
            if (combined.length > MAX_CHARS) { combined = combined.slice(0, MAX_CHARS); truncated = true; }
            const out = {
              ok: true, mode, text: combined, chars: combined.length,
              title: (tab.title && String(tab.title).trim()) || (top && top.title) || (oks[0] && oks[0].title) || '',
              url: (top && top.url) || url,
              root: 'frames', tabId: tab.id
            };
            if (truncated) out.truncated = true;
            return out;
          }
        }
      }
    }
    if (top && typeof top === 'object') top.tabId = tab.id;
    return top;
  } catch (e) {
    return { ok: false, code: 'cannot_access', error: String((e && e.message) || e) };
  }
}

function setupMenus() {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'wr-float',
        title: '在页面内打开「网页阅读」悬浮窗 / Open Web Reader floating window',
        contexts: ['action']
      });
      chrome.contextMenus.create({
        id: 'wr-region-page',
        title: '网页阅读：框选识别文字 / Web Reader: select area to OCR',
        contexts: ['page', 'selection', 'image']
      });
    });
  } catch (e) { }
}

async function enablePanelOnActionClick() {
  try {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      return true;
    }
  } catch (e) { }
  return false;
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const { wrSettings } = await chrome.storage.local.get('wrSettings');
    if (!wrSettings) await chrome.storage.local.set({ wrSettings: DEFAULT_SETTINGS });
  } catch (e) { }
  setupMenus();
  const ok = await enablePanelOnActionClick();
  if (!ok) {
    chrome.action.onClicked.addListener(async (tab) => {
      if (tab && tab.id != null) await injectFloat(tab.id);
    });
  }
});

chrome.runtime.onStartup.addListener(() => {
  enablePanelOnActionClick();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  let tabId = tab && tab.id;
  if (tabId == null) {
    try {
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      tabId = tabs && tabs[0] && tabs[0].id;
    } catch (e) { }
  }
  if (info.menuItemId === 'wr-float') {
    if (tabId != null) await injectFloat(tabId);
    return;
  }
  if (info.menuItemId === 'wr-region-page') {
    if (tabId == null) return;
    const inj = await injectFloat(tabId);
    if (!inj || !inj.ok) return;
    const s = await getSettings();
    await startRegionSelection({
      tabId: tabId,
      lang: s.ocrLang || 'chi_sim+eng',
      uiLang: s.uiLang === 'en' ? 'en' : 'zh',
      target: 'float'
    }, null);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'readPage') {
    let tabId = null;
    if (!msg.fromPanel && sender && sender.tab && sender.tab.id != null) tabId = sender.tab.id;
    readActiveTab(msg.mode || 'page', tabId, msg.windowId).then(sendResponse);
    return true;
  }
  if (msg.type === 'injectFloat') {
    (async () => {
      try {
        const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
        const tab = tabs && tabs[0];
        if (!tab || tab.id == null) return sendResponse({ ok: false, code: 'no_tab' });
        const r = await injectFloat(tab.id);
        sendResponse(r);
      } catch (e) {
        sendResponse({ ok: false, error: String((e && e.message) || e) });
      }
    })();
    return true;
  }
  if (msg.type === 'openPanel') {
    (async () => {
      let opened = false;
      try {
        const windowId = sender.tab && sender.tab.windowId;
        if (chrome.sidePanel && chrome.sidePanel.open) {
          await chrome.sidePanel.open(windowId != null ? { windowId } : {});
          opened = true;
        }
      } catch (e) { }
      if (!opened) {
        try {
          const url = chrome.runtime.getURL('sidepanel.html') + '#settings';
          const winId = sender.tab && sender.tab.windowId;
          await chrome.tabs.create(winId != null ? { url, windowId: winId } : { url });
          opened = true;
        } catch (e) { }
      }
      sendResponse({ ok: opened });
    })();
    return true;
  }
  if (msg.type === 'ocrPage') {
    (async () => {
      try {
        let tabId = null;
        if (!msg.fromPanel && sender && sender.tab && sender.tab.id != null) tabId = sender.tab.id;
        const maxImages = Math.max(1, Math.min(12, Number(msg.maxImages) || 6));
        const c = await collectImagesForOcr(tabId, msg.windowId, maxImages);
        if (!c.ok) return sendResponse(c);
        if (!c.images || !c.images.length) {
          return sendResponse({ ok: false, code: 'no_images', images: 0, url: c.url || '' });
        }
        if (!chrome.offscreen) return sendResponse({ ok: false, code: 'ocr_unsupported' });
        let res;
        try {
          res = await runOcrImages(c.images, msg.lang);
        } catch (e) {
          return sendResponse({ ok: false, code: 'error', error: String((e && e.message) || e) });
        }
        if (!res) return sendResponse({ ok: false, code: 'error', error: 'empty OCR response' });
        if (!res.ok) return sendResponse(res);
        sendResponse(Object.assign({}, res, { images: c.images.length, url: c.url || '', title: c.title || '' }));
      } catch (e) {
        sendResponse({ ok: false, code: 'error', error: String((e && e.message) || e) });
      }
    })();
    return true;
  }
  if (msg.type === 'answerToast') {
    handleAnswerToast(msg, sender).then(sendResponse);
    return true;
  }
  if (msg.type === 'regionStart') {
    startRegionSelection({
      tabId: msg.tabId != null ? msg.tabId : null,
      windowId: msg.windowId,
      lang: msg.lang,
      uiLang: msg.uiLang,
      target: msg.target,
      fromPanel: !!msg.fromPanel
    }, sender).then(sendResponse);
    return true;
  }
  if (msg.type === 'regionFinish') {
    handleRegionFinish(msg, sender).then(sendResponse);
    return true;
  }
  if (msg.type === 'regionCancelled') {
    sendResponse(handleRegionCancel(msg, sender));
    return true;
  }
});

function safePost(port, msg) {
  try { port.postMessage(msg); } catch (e) { }
}

function parseSseLine(line, port) {
  if (!line || line.indexOf('data:') !== 0) return;
  const data = line.slice(5).trim();
  if (!data || data === '[DONE]') return;
  let chunk;
  try { chunk = JSON.parse(data); } catch (e) { return; }
  if (chunk && chunk.error && chunk.error.message) {
    safePost(port, { type: 'error', message: String(chunk.error.message) });
    return;
  }
  const choice = chunk && chunk.choices && chunk.choices[0];
  const delta = choice && choice.delta && choice.delta.content;
  if (delta) safePost(port, { type: 'delta', text: String(delta) });
}

async function runAsk(port, req, signal) {
  const settings = { ...DEFAULT_SETTINGS, ...(req.settings || {}) };
  const question = String(req.question || '').trim() || (req.auto ? '请说明这段文字在说什么。' : '');
  if (!String(settings.apiKey || '').trim()) {
    safePost(port, { type: 'error', code: 'no_key', message: 'no_key' });
    safePost(port, { type: 'done' });
    return;
  }
  if (!question) {
    safePost(port, { type: 'error', code: 'no_question', message: 'no_question' });
    safePost(port, { type: 'done' });
    return;
  }
  const text = String(req.text || '').trim();
  if (!text) {
    safePost(port, { type: 'error', code: 'no_text', message: 'no_text' });
    safePost(port, { type: 'done' });
    return;
  }
  const system = String(settings.systemPrompt || DEFAULT_SETTINGS.systemPrompt) + '\n' + languagePrompt(settings.answerLang);
  const user = [
    '网页标题：' + String(req.title || ''),
    '网址：' + String(req.url || ''),
    '以下是该网页中提取的文字：',
    '<<<',
    text,
    '>>>',
    '',
    '问题：' + question
  ].join('\n');
  const url = String(settings.baseUrl || DEFAULT_SETTINGS.baseUrl).trim().replace(/\/+$/, '') + '/chat/completions';

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + String(settings.apiKey).trim()
      },
      body: JSON.stringify({
        model: String(settings.model || DEFAULT_SETTINGS.model).trim() || DEFAULT_SETTINGS.model,
        stream: true,
        temperature: 0.3,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ]
      })
    });
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    safePost(port, { type: 'error', code: 'network', message: String((e && e.message) || e) });
    safePost(port, { type: 'done' });
    return;
  }

  if (!res.ok) {
    let body = '';
    try { body = (await res.text()).slice(0, 600); } catch (e) { }
    safePost(port, { type: 'error', code: 'http', status: res.status, message: 'HTTP ' + res.status + ' ' + body });
    safePost(port, { type: 'done' });
    return;
  }

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (!ctype.includes('text/event-stream')) {
    // 兼容不返回 SSE 的接口（直接返回 JSON）
    try {
      const data = await res.json();
      if (data && data.error) {
        safePost(port, { type: 'error', message: String(data.error.message || JSON.stringify(data.error)) });
      } else {
        const c = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
        if (c) safePost(port, { type: 'delta', text: String(c) });
      }
    } catch (e) {
      safePost(port, { type: 'error', message: 'invalid response JSON' });
    }
    safePost(port, { type: 'done' });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buf = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        parseSseLine(line, port);
      }
    }
    buf += decoder.decode();
    if (buf.trim()) parseSseLine(buf.replace(/\r$/, ''), port);
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    safePost(port, { type: 'error', code: 'network', message: String((e && e.message) || e) });
  }
  safePost(port, { type: 'done' });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'ask') return;
  let aborter = null;
  port.onDisconnect.addListener(() => {
    try { if (aborter) aborter.abort(); } catch (e) { }
    aborter = null;
  });
  port.onMessage.addListener((req) => {
    if (!req || req.type !== 'ask') return;
    if (aborter) { try { aborter.abort(); } catch (e) { } }
    const ac = new AbortController();
    aborter = ac;
    runAsk(port, req, ac.signal).catch((e) => {
      if (e && e.name === 'AbortError') return;
      safePost(port, { type: 'error', message: String((e && e.message) || e) });
      safePost(port, { type: 'done' });
    });
  });
});
