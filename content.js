/* 网页阅读 · Web Reader — in-page floating window (injected on demand) */
(function () {
  'use strict';

  var WR_VERSION = '';
  try { WR_VERSION = chrome.runtime.getManifest().version; } catch (e) { }
  if (window.__wrFloat && window.__wrFloat.version === WR_VERSION) {
    try { window.__wrFloat.ensureVisible(); } catch (e) { }
    return { ok: true, existing: true };
  }
  /* 升级/重载扩展后，页面上可能还留着旧版本注入的悬浮窗：销毁旧 UI 后重建，避免旧脚本收不到新消息。 */
  if (window.__wrFloat) {
    try { if (typeof window.__wrFloat.destroy === 'function') window.__wrFloat.destroy(); } catch (e) { }
    try {
      var staleHost = document.getElementById('wr-web-reader-host');
      if (staleHost && staleHost.parentNode) staleHost.parentNode.removeChild(staleHost);
    } catch (e) { }
    try { delete window.__wrFloat; } catch (e) { window.__wrFloat = undefined; }
  }

  var DEFAULT_SETTINGS = Object.assign({
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKey: '',
    systemPrompt: '你是一个网页伴读助手。用户给你一段从网页中提取的文字，并就此提问。只依据给定文字作答；文字缺失或没有相关内容就直说，不要编造。用简体中文，简洁直接。',
    autoAnswer: false,
    answerLang: 'zh',
    uiLang: 'zh'
  }, typeof WR_APPEARANCE_DEFAULTS !== 'undefined' ? WR_APPEARANCE_DEFAULTS : {});
  var MAX_CHARS = 20000;

  var settings = Object.assign({}, DEFAULT_SETTINGS);
  var uiLang = 'zh';
  var asking = false;
  var ocrBusy = false;
  var hadError = false;
  var answerText = '';
  var askPort = null;
  var pageTitle = '';
  var pageUrl = '';
  var lastSelection = '';
  var dragState = null;
  var statusState = { raw: null, key: 'ready', args: [], kind: '' };

  var toastTimer = null;
  var lastToastAt = 0;
  var toastActive = false;
  var lastToastText = '';

  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function t(key) {
    return wrT(uiLang, key, ...Array.prototype.slice.call(arguments, 1));
  }

  /* ---------------- 读取页面文字 ---------------- */

  function cleanText(s) {
    return (s || '')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, SVG: 1, CANVAS: 1, IFRAME: 1, NAV: 1, FOOTER: 1, ASIDE: 1, FORM: 1, BUTTON: 1, SELECT: 1, INPUT: 1, TEXTAREA: 1, OPTION: 1, DIALOG: 1 };
  var BLOCK_TAGS = { P: 1, DIV: 1, SECTION: 1, ARTICLE: 1, HEADER: 1, FOOTER: 1, NAV: 1, ASIDE: 1, MAIN: 1, UL: 1, OL: 1, TABLE: 1, TR: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, BLOCKQUOTE: 1, PRE: 1, HR: 1, DD: 1, DT: 1, FIGURE: 1, FIGCAPTION: 1, DETAILS: 1, SUMMARY: 1 };

  function walkText(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.nodeValue || '';
    if (node.nodeType !== 1) return '';
    var tag = node.tagName;
    if (SKIP_TAGS[tag]) return '';
    try {
      if (node.hidden || node.getAttribute('aria-hidden') === 'true') return '';
      if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) return '';
    } catch (e) { }
    if (tag === 'BR') return '\n';
    var s = '';
    var children = node.childNodes;
    for (var i = 0; i < children.length; i++) s += walkText(children[i]);
    if (tag === 'LI') return '\n- ' + s + '\n';
    if (BLOCK_TAGS[tag]) return '\n' + s + '\n';
    if (tag === 'TD' || tag === 'TH') return s + '  ';
    return s;
  }

  function pickRoot() {
    var sels = ['article', '[role="main"]', 'main'];
    for (var i = 0; i < sels.length; i++) {
      var elm = document.querySelector(sels[i]);
      if (elm) {
        var txt = (elm.innerText || elm.textContent || '').trim();
        if (txt.length >= 200) return elm;
      }
    }
    return document.body;
  }

  function selectedTextNow() {
    var text = '';
    try {
      var sel = window.getSelection();
      if (sel) text = sel.toString();
    } catch (e) { }
    var ae = document.activeElement;
    if (!text && ae && (ae.tagName === 'TEXTAREA' || (ae.tagName === 'INPUT' && /^(text|search|url|email|tel)$/i.test(ae.type || '')))) {
      try {
        if (typeof ae.selectionStart === 'number' && ae.selectionEnd > ae.selectionStart) {
          text = ae.value.substring(ae.selectionStart, ae.selectionEnd);
        }
      } catch (e) { }
    }
    return cleanText(text);
  }

  function rememberSelection() {
    var text = selectedTextNow();
    if (text) lastSelection = text;
  }

  function extractText(mode) {
    var out = { ok: true, mode: mode, title: document.title || '', url: location.href };
    if (mode === 'selection') {
      var text = selectedTextNow();
      if (!text) text = cleanText(lastSelection);
      if (!text) return { ok: false, code: 'no_selection', title: out.title, url: out.url };
      if (text.length > MAX_CHARS) { out.truncated = true; text = text.slice(0, MAX_CHARS); }
      out.text = text;
      out.chars = text.length;
      return out;
    }
    var root = pickRoot();
    if (!root) return { ok: false, code: 'no_text', title: out.title, url: out.url };
    var pageText = cleanText(walkText(root));
    if (!pageText && document.body) pageText = cleanText(document.body.innerText || '');
    if (!pageText) return { ok: false, code: 'no_text', title: out.title, url: out.url };
    if (pageText.length > MAX_CHARS) { out.truncated = true; pageText = pageText.slice(0, MAX_CHARS); }
    out.text = pageText;
    out.chars = pageText.length;
    return out;
  }

  /* ---------------- 悬浮窗 DOM ---------------- */

  var CSS_TEXT = [
    ':host { all: initial; }',
    '.wr-panel, .wr-panel * { box-sizing: border-box; }',
    '.wr-panel { width: 372px; max-width: calc(100vw - 36px); background: var(--wr-bg, rgba(245, 246, 248, 1)); color: var(--wr-text, #1f2937); border: 1px solid var(--wr-border, #d9e0ea); border-radius: 12px; box-shadow: 0 12px 32px var(--wr-shadow, rgba(15, 23, 42, .28)); font-family: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif; font-size: 13px; line-height: 1.5; overflow: hidden; }',
    '.wr-bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 10px; background: var(--wr-card, #f5f7fb); border-bottom: 1px solid var(--wr-border, #e2e8f0); cursor: move; user-select: none; }',
    '.wr-bar-title { font-weight: 700; font-size: 13px; color: var(--wr-text, #1f2937); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
    '.wr-bar-btns { display: flex; gap: 4px; flex: none; }',
    '.wr-icon { width: 24px; height: 22px; border: 1px solid transparent; background: transparent; color: var(--wr-muted, #475569); border-radius: 6px; cursor: pointer; font-size: 14px; line-height: 1; padding: 0; font-family: inherit; }',
    '.wr-icon:hover { background: var(--wr-hover-bg, #e8edf5); }',
    '.wr-body { display: flex; flex-direction: column; gap: 7px; padding: 9px 10px 10px; }',
    '.wr-panel.collapsed .wr-body { display: none; }',
    '.wr-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }',
    '.wr-btn { border: 1px solid var(--wr-border, #dfe4ea); background: var(--wr-btn-bg, #fff); color: var(--wr-text, #1f2937); border-radius: 8px; padding: 5px 10px; font-size: 12px; font-family: inherit; cursor: pointer; white-space: nowrap; line-height: 1.3; }',
    '.wr-btn:hover { background: var(--wr-hover-bg, #f3f6fb); }',
    '.wr-btn:disabled { opacity: .55; cursor: default; }',
    '.wr-btn-primary { background: var(--wr-accent, #2563eb); border-color: var(--wr-accent, #2563eb); color: var(--wr-accent-ink, #ffffff); }',
    '.wr-btn-primary:hover { background: var(--wr-accent-hover, #1d4ed8); }',
    '.wr-btn-small { padding: 2px 8px; font-size: 11px; }',
    '.wr-check { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--wr-text, #1f2937); cursor: pointer; user-select: none; margin-left: 2px; }',
    '.wr-check input { margin: 0; }',
    '.wr-status { font-size: 12px; color: var(--wr-muted, #6b7280); min-height: 16px; max-height: 48px; overflow: auto; word-break: break-word; }',
    '.wr-status.wr-ok { color: var(--wr-ok, #15803d); }',
    '.wr-status.wr-err { color: var(--wr-err, #b91c1c); }',
    '.wr-text { width: 100%; border: 1px solid var(--wr-border, #dfe4ea); border-radius: 8px; padding: 6px 8px; font-family: inherit; font-size: 12.5px; line-height: 1.5; color: var(--wr-text, #1f2937); background: var(--wr-input-bg, #fff); resize: vertical; outline: none; }',
    '.wr-text:focus { border-color: var(--wr-accent, #2563eb); box-shadow: 0 0 0 2px rgba(37, 99, 235, .15); }',
    '.wr-page { height: 110px; }',
    '.wr-answer { height: 150px; }',
    '.wr-ask-row { display: flex; gap: 6px; align-items: center; }',
    '.wr-ask-row input { flex: 1; min-width: 0; border: 1px solid var(--wr-border, #dfe4ea); border-radius: 8px; padding: 6px 8px; font-family: inherit; font-size: 12.5px; color: var(--wr-text, #1f2937); outline: none; background: var(--wr-input-bg, #fff); }',
    '.wr-ask-row input:focus { border-color: var(--wr-accent, #2563eb); box-shadow: 0 0 0 2px rgba(37, 99, 235, .15); }',
    '.wr-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }',
    '.wr-meta { font-size: 11px; color: var(--wr-muted, #6b7280); }',
    '.wr-foot-btns { display: inline-flex; gap: 4px; }'
  ].join('\n');

  var HTML_TEXT = [
    '<div class="wr-panel" role="dialog" aria-label="网页阅读">',
    '  <div class="wr-bar" data-wr="bar">',
    '    <span class="wr-bar-title" data-i18n="floatTitle">网页阅读</span>',
    '    <span class="wr-bar-btns">',
    '      <button type="button" class="wr-icon" data-wr="settings" data-i18n-title="settingsTitle" title="设置">⚙</button>',
    '      <button type="button" class="wr-icon" data-wr="collapse" data-i18n-title="collapse" title="收起">—</button>',
    '      <button type="button" class="wr-icon" data-wr="close" data-i18n-title="close" title="关闭">×</button>',
    '    </span>',
    '  </div>',
    '  <div class="wr-body">',
    '    <div class="wr-actions">',
    '      <button type="button" class="wr-btn wr-btn-primary" data-wr="readPage" data-i18n="readPage">读取整页</button>',
    '      <button type="button" class="wr-btn" data-wr="readSelection" data-i18n="readSelection">读取选中</button>',
    '      <button type="button" class="wr-btn" data-wr="region" data-i18n="regionButton">框选识别</button>',
    '      <button type="button" class="wr-btn" data-wr="ocr" data-i18n="ocrButton">识别图片文字</button>',
    '      <label class="wr-check"><input type="checkbox" data-wr="auto"><span data-i18n="autoAnswer">读后即答</span></label>',
    '    </div>',
    '    <div class="wr-status" data-wr="status"></div>',
    '    <textarea class="wr-text wr-page" data-wr="pageText" spellcheck="false" data-i18n-ph="textPh"></textarea>',
    '    <div class="wr-ask-row">',
    '      <input type="text" data-wr="question" spellcheck="false" data-i18n-ph="questionPh">',
    '      <button type="button" class="wr-btn wr-btn-primary" data-wr="ask" data-i18n="ask">提问</button>',
    '      <button type="button" class="wr-btn" data-wr="stop" data-i18n="stop" hidden>停止</button>',
    '    </div>',
    '    <textarea class="wr-text wr-answer" data-wr="answer" readonly spellcheck="false" data-i18n-ph="answerPh"></textarea>',
    '    <div class="wr-foot">',
    '      <span class="wr-meta" data-wr="meta"></span>',
    '      <span class="wr-foot-btns">',
    '        <button type="button" class="wr-btn wr-btn-small" data-wr="copyAnswer" data-i18n="copyAnswer">复制回答</button>',
    '        <button type="button" class="wr-btn wr-btn-small" data-wr="clear" data-i18n="clear">清空</button>',
    '      </span>',
    '    </div>',
    '  </div>',
    '</div>'
  ].join('\n');

  var host = document.createElement('div');
  host.id = 'wr-web-reader-host';
  host.style.setProperty('all', 'initial', 'important');
  host.style.setProperty('position', 'fixed', 'important');
  host.style.setProperty('right', '18px', 'important');
  host.style.setProperty('bottom', '18px', 'important');
  host.style.setProperty('z-index', '2147483646', 'important');

  var shadow = host.attachShadow({ mode: 'open' });
  var styleEl = document.createElement('style');
  styleEl.textContent = CSS_TEXT;
  shadow.appendChild(styleEl);
  var wrap = document.createElement('div');
  wrap.innerHTML = HTML_TEXT;
  shadow.appendChild(wrap.firstElementChild);

  var panel = shadow.querySelector('.wr-panel');
  function q(name) { return shadow.querySelector('[data-wr="' + name + '"]'); }
  var el = {
    bar: q('bar'),
    settingsBtn: q('settings'),
    collapseBtn: q('collapse'),
    closeBtn: q('close'),
    readPage: q('readPage'),
    readSelection: q('readSelection'),
    region: q('region'),
    ocr: q('ocr'),
    auto: q('auto'),
    status: q('status'),
    pageText: q('pageText'),
    question: q('question'),
    ask: q('ask'),
    stop: q('stop'),
    answer: q('answer'),
    meta: q('meta'),
    copyAnswer: q('copyAnswer'),
    clear: q('clear')
  };

  function applyAppearance() {
    try {
      if (typeof WRTheme !== 'undefined') WRTheme.applyVars(panel.style, settings);
    } catch (e) { }
  }

  function renderStatus() {
    var text = statusState.raw != null ? statusState.raw : t(statusState.key, ...(statusState.args || []));
    el.status.textContent = text;
    el.status.className = 'wr-status' + (statusState.kind ? ' wr-' + statusState.kind : '');
  }
  function setStatusKey(key, args, kind) {
    statusState = { raw: null, key: key, args: args || [], kind: kind || '' };
    renderStatus();
  }
  function setStatusText(text, kind) {
    statusState = { raw: String(text == null ? '' : text), key: null, args: [], kind: kind || '' };
    renderStatus();
  }
  function updateMeta() {
    var len = (el.pageText.value || '').length;
    el.meta.textContent = len ? t('chars', len) : '';
  }
  function applyUiLang() {
    if (uiLang !== 'en') uiLang = 'zh';
    shadow.querySelectorAll('[data-i18n]').forEach(function (node) {
      node.textContent = t(node.getAttribute('data-i18n'));
    });
    shadow.querySelectorAll('[data-i18n-ph]').forEach(function (node) {
      node.placeholder = t(node.getAttribute('data-i18n-ph'));
    });
    shadow.querySelectorAll('[data-i18n-title]').forEach(function (node) {
      node.title = t(node.getAttribute('data-i18n-title'));
    });
    panel.setAttribute('aria-label', t('floatTitle'));
    updateMeta();
    renderStatus();
  }
  function refreshBusy() {
    var busy = asking || ocrBusy;
    el.ask.disabled = busy;
    el.readPage.disabled = busy;
    el.readSelection.disabled = busy;
    el.region.disabled = busy;
    el.ocr.disabled = busy;
    el.stop.hidden = !asking;
  }
  function setBusy() { refreshBusy(); }

  /* ---------------- 回答弹窗 ---------------- */

  function toastSettings() {
    return {
      uiLang: settings.uiLang === 'en' ? 'en' : 'zh',
      answerToast: !!settings.answerToast,
      toastPos: settings.toastPos || 'br',
      toastSeconds: settings.toastSeconds == null ? 8 : settings.toastSeconds,
      toastWidth: settings.toastWidth || 420,
      toastHeight: settings.toastHeight || 280,
      toastOpacity: settings.toastOpacity == null ? 92 : settings.toastOpacity,
      toastBg: settings.toastBg || '#1F2430'
    };
  }

  function sendToast(action, text) {
    try {
      chrome.runtime.sendMessage({ type: 'answerToast', action: action, text: text == null ? '' : String(text), settings: toastSettings() }, function () { void chrome.runtime.lastError; });
    } catch (e) { }
  }

  function showToast() {
    if (!settings.answerToast) { toastActive = false; return; }
    toastActive = true;
    lastToastText = '';
    lastToastAt = 0;
    sendToast('show', '');
  }

  function updateToast(text) {
    if (!toastActive || !settings.answerToast) return;
    lastToastText = text;
    var now = Date.now();
    if (now - lastToastAt >= 90) {
      lastToastAt = now;
      sendToast('update', text);
      return;
    }
    if (!toastTimer) {
      toastTimer = setTimeout(function () {
        toastTimer = null;
        if (toastActive) {
          lastToastAt = Date.now();
          sendToast('update', lastToastText);
        }
      }, 90);
    }
  }

  function endToast(text, error) {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    if (!toastActive) return;
    toastActive = false;
    try {
      chrome.runtime.sendMessage({ type: 'answerToast', action: 'done', text: text == null ? '' : String(text), error: !!error, settings: toastSettings() }, function () { void chrome.runtime.lastError; });
    } catch (e) { }
  }

  /* ---------------- 事件：读取 / OCR / 提问 / 复制 ---------------- */

  function showReadError(res) {
    var code = res && res.code;
    if (code === 'no_selection') setStatusKey('noSelection', [], 'err');
    else if (code === 'no_text') setStatusKey('noTextPage', [], 'err');
    else if (code === 'pdf') setStatusKey('pdfPage', [], 'err');
    else if (code === 'internal') setStatusKey('internalPage', [], 'err');
    else if (code === 'store') setStatusKey('storePage', [], 'err');
    else if (code === 'no_permission') setStatusKey('noPermission', [], 'err');
    else if (code === 'file_denied') setStatusKey('fileDenied', [], 'err');
    else {
      var detail = res && res.error ? ' ' + t('error', String(res.error).slice(0, 160)) : '';
      setStatusText(t('cannotAccess') + detail, 'err');
    }
  }

  function showRegionError(res) {
    var code = res && res.code;
    if (code === 'cancelled') { setStatusKey('regionCancel', [], ''); return; }
    if (code === 'busy') { setStatusKey('regionBusy', [], 'err'); return; }
    if (code === 'no_tab') { setStatusKey('noTab', [], 'err'); return; }
    if (code === 'pdf') { setStatusKey('pdfPage', [], 'err'); return; }
    if (code === 'internal') { setStatusKey('internalPage', [], 'err'); return; }
    if (code === 'store') { setStatusKey('storePage', [], 'err'); return; }
    if (code === 'no_permission') { setStatusKey('noPermission', [], 'err'); return; }
    if (code === 'file_denied') { setStatusKey('fileDenied', [], 'err'); return; }
    if (code === 'too_small') { setStatusKey('regionTooSmall', [], 'err'); return; }
    if (code === 'no_text_ocr') { setStatusKey('regionNoText', [], 'err'); return; }
    if (code === 'ocr_unsupported') { setStatusKey('ocrUnsupported', [], 'err'); return; }
    var detail = res && res.error ? String(res.error).slice(0, 160) : (code || 'error');
    setStatusText(t('regionFailed', detail), 'err');
  }

  function startRegion() {
    if (asking || ocrBusy) return;
    setStatusKey('regionSelecting', [], '');
    try {
      chrome.runtime.sendMessage({
        type: 'regionStart',
        target: 'float',
        lang: settings.ocrLang || 'chi_sim+eng',
        uiLang: uiLang === 'en' ? 'en' : 'zh'
      }, function (res) {
        var lastErr = null;
        try { lastErr = chrome.runtime.lastError; } catch (e) { }
        if (lastErr) { setStatusText(t('regionFailed', String(lastErr.message || lastErr)), 'err'); return; }
        if (!res || !res.ok) showRegionError(res);
      });
    } catch (e) {
      setStatusText(t('regionFailed', String((e && e.message) || e)), 'err');
    }
  }

  function applyReadResult(res, mode) {
    el.pageText.value = res.text || '';
    pageTitle = res.title || '';
    pageUrl = res.url || '';
    updateMeta();
    var key = mode === 'selection' ? 'readSelectionOk' : 'readPageOk';
    var len = (res.text || '').length;
    if (res.truncated) setStatusText(t(key, len) + ' ' + t('truncated', len), 'ok');
    else setStatusKey(key, [len], 'ok');
    if (settings.autoOcrImages) doOcr(true);
    else if (settings.autoAnswer) ask(true);
  }

  function doRead(mode) {
    if (asking || ocrBusy) return;
    if (mode === 'selection') {
      var res = extractText('selection');
      if (!res.ok) { showReadError(res); return; }
      applyReadResult(res, mode);
      return;
    }
    setStatusKey('reading', [], '');
    try {
      chrome.runtime.sendMessage({ type: 'readPage', mode: 'page' }, function (res) {
        var lastErr = null;
        try { lastErr = chrome.runtime.lastError; } catch (e) { }
        if (lastErr) { setStatusText(t('error', String(lastErr.message || lastErr)), 'err'); return; }
        if (!res || !res.ok) { showReadError(res); return; }
        applyReadResult(res, 'page');
      });
    } catch (e) {
      setStatusText(t('error', String((e && e.message) || e)), 'err');
    }
  }

  function appendOcrText(ocrText) {
    var before = el.pageText.value || '';
    var header = t('imageTextHeader');
    var base = before.trim() ? before.replace(/\s+$/, '') + '\n\n' : '';
    var addition;
    if (base.indexOf(header) === -1) addition = header + '\n' + ocrText;
    else addition = ocrText;
    el.pageText.value = base + addition;
    updateMeta();
    try { el.pageText.scrollTop = el.pageText.scrollHeight; } catch (e) { }
    return addition.length;
  }

  function doOcr(auto) {
    if (asking || ocrBusy) return;
    ocrBusy = true;
    refreshBusy();
    setStatusKey('ocrRunning', [], '');
    function autoAnswerFallback() {
      if (auto && settings.autoAnswer) ask(true);
    }
    try {
      chrome.runtime.sendMessage({
        type: 'ocrPage',
        maxImages: Number(settings.ocrMaxImages) || 6,
        lang: settings.ocrLang || 'chi_sim+eng'
      }, function (res) {
        var lastErr = null;
        try { lastErr = chrome.runtime.lastError; } catch (e) { }
        ocrBusy = false;
        refreshBusy();
        if (lastErr) {
          setStatusText(t('ocrError', String(lastErr.message || lastErr)), 'err');
          autoAnswerFallback();
          return;
        }
        if (!res || !res.ok) {
          var code = res && res.code;
          if (code === 'no_images') setStatusKey('ocrNoImages', [], 'err');
          else if (code === 'ocr_unsupported') setStatusKey('ocrUnsupported', [], 'err');
          else if (code === 'cannot_access' || code === 'internal' || code === 'store' || code === 'file_denied' || code === 'pdf' || code === 'no_permission') showReadError(res);
          else if (code === 'error') setStatusKey('ocrError', [String((res && res.error) || '')], 'err');
          else setStatusKey('ocrError', [String(code || 'failed')], 'err');
          autoAnswerFallback();
          return;
        }
        var text = cleanText(res.text || '');
        if (!text) {
          setStatusKey('ocrNone', [], 'err');
          autoAnswerFallback();
          return;
        }
        var added = appendOcrText(text);
        if (res.failed) setStatusText(t('ocrOk', res.images || 0, added) + ' ' + t('ocrFailedPart', res.failed), 'ok');
        else setStatusKey('ocrOk', [res.images || 0, added], 'ok');
        if (settings.autoAnswer) ask(true);
      });
    } catch (e) {
      ocrBusy = false;
      refreshBusy();
      setStatusText(t('ocrError', String((e && e.message) || e)), 'err');
      autoAnswerFallback();
    }
  }

  function decodeError(m) {
    if (m.code === 'no_key') return t('noKey');
    if (m.code === 'no_question') return t('noQuestion');
    if (m.code === 'no_text') return t('noText');
    if (m.code === 'http') {
      var extra = String(m.message || '').replace(/^HTTP\s+\d+\s*/, '');
      if (extra.length > 300) extra = extra.slice(0, 300);
      return t('httpError', m.status, extra);
    }
    return String(m.message || 'error');
  }

  function finishAsk() {
    if (!asking) {
      try { if (askPort) askPort.disconnect(); } catch (e) { }
      askPort = null;
      setBusy(false);
      return;
    }
    asking = false;
    var port = askPort;
    askPort = null;
    try { if (port) port.disconnect(); } catch (e) { }
    setBusy(false);
    endToast(answerText, hadError);
    if (!hadError) setStatusKey('done', [], 'ok');
  }

  function stopAsk() {
    if (!asking) return;
    asking = false;
    hadError = false;
    var port = askPort;
    askPort = null;
    try { if (port) port.disconnect(); } catch (e) { }
    setBusy(false);
    endToast(answerText, false);
    setStatusKey('stopped', [], 'ok');
  }

  function ask(auto) {
    if (asking || ocrBusy) return;
    var text = (el.pageText.value || '').trim();
    if (!text) { setStatusKey('noText', [], 'err'); return; }
    var q = (el.question.value || '').trim();
    if (!q && !auto) { setStatusKey('noQuestion', [], 'err'); el.question.focus(); return; }
    if (!String(settings.apiKey || '').trim()) { setStatusKey('noKey', [], 'err'); return; }
    asking = true;
    hadError = false;
    answerText = '';
    el.answer.value = '';
    setBusy(true);
    setStatusKey('asking', [], '');
    showToast();
    var port;
    try {
      port = chrome.runtime.connect({ name: 'ask' });
    } catch (e) {
      asking = false;
      setBusy(false);
      endToast('', true);
      setStatusKey('error', [String((e && e.message) || e)], 'err');
      return;
    }
    askPort = port;
    port.onMessage.addListener(function (m) {
      if (!m || typeof m !== 'object') return;
      if (m.type === 'delta') {
        answerText += m.text || '';
        el.answer.value = answerText;
        el.answer.scrollTop = el.answer.scrollHeight;
        updateToast(answerText);
        setStatusKey('answering', [answerText.length], '');
      } else if (m.type === 'error') {
        hadError = true;
        setStatusKey('error', [decodeError(m)], 'err');
      } else if (m.type === 'done') {
        finishAsk();
      }
    });
    port.onDisconnect.addListener(function () {
      if (asking) finishAsk();
    });
    try {
      port.postMessage({
        type: 'ask',
        text: text,
        question: q,
        auto: !!auto,
        title: pageTitle || document.title || '',
        url: pageUrl || location.href,
        settings: Object.assign({}, settings)
      });
    } catch (e) {
      hadError = true;
      setStatusKey('error', [String((e && e.message) || e)], 'err');
      finishAsk();
    }
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '0';
      document.documentElement.appendChild(ta);
      ta.focus();
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }

  function copyText(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        setStatusKey('copied', [], 'ok');
      }, function () {
        if (fallbackCopy(text)) setStatusKey('copied', [], 'ok');
        else setStatusText(t('error', 'copy failed'), 'err');
      });
    } else if (fallbackCopy(text)) {
      setStatusKey('copied', [], 'ok');
    } else {
      setStatusText(t('error', 'copy failed'), 'err');
    }
  }

  function persistAuto(value) {
    try {
      chrome.storage.local.get('wrSettings', function (res) {
        var merged = Object.assign({}, DEFAULT_SETTINGS, (res && res.wrSettings) || {});
        merged.autoAnswer = !!value;
        settings.autoAnswer = !!value;
        chrome.storage.local.set({ wrSettings: merged });
      });
    } catch (e) { }
  }

  el.readPage.addEventListener('click', function () { doRead('page'); });
  el.readSelection.addEventListener('click', function () { doRead('selection'); });
  el.region.addEventListener('click', function () { startRegion(); });
  el.ocr.addEventListener('click', function () { doOcr(false); });
  el.ask.addEventListener('click', function () { ask(false); });
  el.stop.addEventListener('click', stopAsk);
  el.clear.addEventListener('click', function () {
    el.answer.value = '';
    answerText = '';
    el.question.value = '';
    setStatusKey('ready', [], '');
  });
  el.copyAnswer.addEventListener('click', function () { copyText(el.answer.value || ''); });
  el.question.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      ask(false);
    }
  });
  el.auto.addEventListener('change', function () { persistAuto(el.auto.checked); });
  el.pageText.addEventListener('input', updateMeta);
  el.settingsBtn.addEventListener('click', function () {
    try {
      chrome.runtime.sendMessage({ type: 'openPanel' }, function () { });
    } catch (e) { }
  });
  el.collapseBtn.addEventListener('click', function () {
    var collapsed = panel.classList.toggle('collapsed');
    el.collapseBtn.textContent = collapsed ? '▾' : '—';
    el.collapseBtn.setAttribute('data-i18n-title', collapsed ? 'expand' : 'collapse');
    el.collapseBtn.title = t(collapsed ? 'expand' : 'collapse');
  });
  el.closeBtn.addEventListener('click', function () { destroy(); });

  /* 阻止页面脚本截获悬浮窗内的按键/点击事件 */
  panel.addEventListener('mousedown', function (e) { e.stopPropagation(); });
  panel.addEventListener('mouseup', function (e) { e.stopPropagation(); });
  panel.addEventListener('click', function (e) { e.stopPropagation(); });
  panel.addEventListener('keydown', function (e) { e.stopPropagation(); });
  panel.addEventListener('keyup', function (e) { e.stopPropagation(); });

  /* ---------------- 拖动 ---------------- */

  function onDragMove(e) {
    if (!dragState) return;
    var w = host.offsetWidth || 372;
    var h = host.offsetHeight || 300;
    var left = clamp(e.clientX - dragState.dx, 4, Math.max(4, window.innerWidth - w - 4));
    var top = clamp(e.clientY - dragState.dy, 4, Math.max(4, window.innerHeight - h - 4));
    host.style.setProperty('left', left + 'px', 'important');
    host.style.setProperty('top', top + 'px', 'important');
    host.style.setProperty('right', 'auto', 'important');
    host.style.setProperty('bottom', 'auto', 'important');
    e.preventDefault();
  }
  function onDragEnd() {
    if (!dragState) return;
    dragState = null;
    try {
      var left = parseInt(host.style.left, 10);
      var top = parseInt(host.style.top, 10);
      if (isFinite(left) && isFinite(top)) localStorage.setItem('wrFloatPos.v1', JSON.stringify({ left: left, top: top }));
    } catch (e) { }
  }
  el.bar.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    var rect = host.getBoundingClientRect();
    dragState = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    e.preventDefault();
    e.stopPropagation();
  });
  window.addEventListener('mousemove', onDragMove, true);
  window.addEventListener('mouseup', onDragEnd, true);

  /* ---------------- 选区跟踪 / 存储同步 / 生命周期 ---------------- */

  document.addEventListener('selectionchange', rememberSelection, true);
  document.addEventListener('mouseup', rememberSelection, true);
  document.addEventListener('keyup', rememberSelection, true);

  function applySettingsFromStore() {
    applyAppearance();
    var lang = settings.uiLang === 'en' ? 'en' : 'zh';
    var changed = lang !== uiLang;
    uiLang = lang;
    el.auto.checked = !!settings.autoAnswer;
    if (changed) applyUiLang();
  }

  function syncFromStorage() {
    try {
      chrome.storage.local.get('wrSettings', function (res) {
        settings = Object.assign({}, DEFAULT_SETTINGS, (res && res.wrSettings) || {});
        applySettingsFromStore();
      });
    } catch (e) { }
  }
  try {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local' || !changes.wrSettings) return;
      settings = Object.assign({}, DEFAULT_SETTINGS, changes.wrSettings.newValue || {});
      applySettingsFromStore();
    });
  } catch (e) { }

  function destroy() {
    endToast(answerText, false);
    try { window.removeEventListener('mousemove', onDragMove, true); } catch (e) { }
    try { window.removeEventListener('mouseup', onDragEnd, true); } catch (e) { }
    try { document.removeEventListener('selectionchange', rememberSelection, true); } catch (e) { }
    try { document.removeEventListener('mouseup', rememberSelection, true); } catch (e) { }
    try { document.removeEventListener('keyup', rememberSelection, true); } catch (e) { }
    if (askPort) { try { askPort.disconnect(); } catch (e) { } askPort = null; }
    asking = false;
    try { host.remove(); } catch (e) { }
    try { delete window.__wrFloat; } catch (e) { window.__wrFloat = undefined; }
  }

  window.__wrFloat = {
    version: WR_VERSION,
    ensureVisible: function () {
      host.style.removeProperty('display');
      el.question.focus();
    },
    destroy: destroy
  };

  try {
    chrome.runtime.onMessage.addListener(function (msg) {
      if (!msg || msg.type !== 'wrRegionResult') return;
      if (!msg.ok) { showRegionError(msg); return; }
      var text = cleanText(msg.text || '');
      if (!text) { setStatusKey('regionNoText', [], 'err'); return; }
      var added = appendOcrText(text);
      setStatusKey('regionOk', [added], 'ok');
      if (settings.autoAnswer) ask(true);
    });
  } catch (e) { }

  /* 挂载并恢复上次位置 */
  (document.documentElement || document.body).appendChild(host);
  try {
    var saved = JSON.parse(localStorage.getItem('wrFloatPos.v1') || 'null');
    if (saved && typeof saved.left === 'number' && typeof saved.top === 'number') {
      var w0 = host.offsetWidth || 372;
      var h0 = host.offsetHeight || 300;
      var l = clamp(saved.left, 4, Math.max(4, window.innerWidth - w0 - 4));
      var tp = clamp(saved.top, 4, Math.max(4, window.innerHeight - h0 - 4));
      host.style.setProperty('left', l + 'px', 'important');
      host.style.setProperty('top', tp + 'px', 'important');
      host.style.setProperty('right', 'auto', 'important');
      host.style.setProperty('bottom', 'auto', 'important');
    }
  } catch (e) { }

  syncFromStorage();
  setStatusKey('ready', [], '');
  applyUiLang();
  refreshBusy();

  return { ok: true };
})();
