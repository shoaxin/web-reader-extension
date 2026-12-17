/* In-page answer popup (injected on demand by the background script). */
(function () {
  'use strict';
  if (window.__wrToastLoaded) return;
  window.__wrToastLoaded = true;

  const DEFAULT = Object.assign(
    {
      uiLang: 'zh',
      answerToast: true,
      toastPos: 'br',
      toastSeconds: 8,
      toastWidth: 420,
      toastHeight: 280,
      toastOpacity: 92,
      toastBg: '#1F2430'
    },
    typeof WR_APPEARANCE_DEFAULTS !== 'undefined' ? WR_APPEARANCE_DEFAULTS : {}
  );

  let settings = Object.assign({}, DEFAULT);
  let uiLang = 'zh';
  let text = '';
  let done = false;
  let hideTimer = null;
  let host = null;
  let panel = null;
  let titleEl = null;
  let bodyEl = null;
  let closeEl = null;
  let customPos = null;
  let drag = null;

  const POS_KEY = 'wrToastPos';

  function t(key) {
    return wrT(uiLang, key, ...Array.prototype.slice.call(arguments, 1));
  }

  function ensureUi() {
    if (host && document.documentElement.contains(host)) return;
    host = document.getElementById('wr-web-reader-toast-host');
    if (host) host.remove();
    host = document.createElement('div');
    host.id = 'wr-web-reader-toast-host';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      .panel {
        box-sizing: border-box;
        width: 100%;
        height: 100%;
        max-width: calc(100vw - 32px);
        max-height: calc(100vh - 32px);
        display: flex;
        flex-direction: column;
        border-radius: 12px;
        border: 1px solid var(--wr-border, rgba(255,255,255,.2));
        background: var(--wr-panel, rgba(31,36,48,.92));
        color: var(--wr-text, #F2F4F8);
        box-shadow: 0 10px 32px rgba(0, 0, 0, .28);
        font-family: "Segoe UI", "Microsoft YaHei UI", "Microsoft YaHei", system-ui, sans-serif;
        font-size: 13px;
        line-height: 1.55;
        overflow: hidden;
        pointer-events: auto;
        display: none;
      }
      .panel.show { display: flex; }
      .head {
        flex: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 12px;
        border-bottom: 1px solid var(--wr-border, rgba(255,255,255,.16));
        font-weight: 700;
        font-size: 13px;
        cursor: move;
        user-select: none;
        touch-action: none;
      }
      .head.dragging { cursor: grabbing; }
      .close {
        border: none;
        background: transparent;
        color: var(--wr-text, #F2F4F8);
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
        padding: 2px 6px;
        border-radius: 6px;
        opacity: .8;
      }
      .close:hover { opacity: 1; background: rgba(128, 128, 128, .18); }
      .body {
        flex: 1;
        min-height: 0;
        overflow: auto;
        padding: 9px 12px 11px;
        white-space: pre-wrap;
        word-break: break-word;
        user-select: text;
        color: var(--wr-text, #F2F4F8);
      }
    `;
    panel = document.createElement('div');
    panel.className = 'panel';
    const head = document.createElement('div');
    head.className = 'head';
    titleEl = document.createElement('span');
    closeEl = document.createElement('button');
    closeEl.className = 'close';
    closeEl.type = 'button';
    closeEl.textContent = '×';
    head.appendChild(titleEl);
    head.appendChild(closeEl);
    bodyEl = document.createElement('div');
    bodyEl.className = 'body';
    panel.appendChild(head);
    panel.appendChild(bodyEl);
    shadow.appendChild(style);
    shadow.appendChild(panel);

    host.style.all = 'initial';
    host.style.position = 'fixed';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'none';
    document.documentElement.appendChild(host);

    closeEl.addEventListener('click', (e) => {
      e.stopPropagation();
      hide();
    });

    head.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest('.close')) return;
      const rect = host.getBoundingClientRect();
      drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top, pointerId: e.pointerId };
      try { head.setPointerCapture(e.pointerId); } catch (err) { }
      head.classList.add('dragging');
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      e.preventDefault();
      e.stopPropagation();
    });
    head.addEventListener('pointermove', (e) => {
      if (!drag) return;
      applyPos({ x: e.clientX - drag.dx, y: e.clientY - drag.dy });
      e.preventDefault();
    });
    const endDrag = (e) => {
      if (!drag) return;
      drag = null;
      head.classList.remove('dragging');
      if (e && e.pointerId != null) {
        try { head.releasePointerCapture(e.pointerId); } catch (err) { }
      }
      savePos();
      scheduleHide();
    };
    head.addEventListener('pointerup', endDrag);
    head.addEventListener('pointercancel', endDrag);
  }

  function clampPos(x, y) {
    const w = Math.max(0, host ? host.offsetWidth : 0);
    const h = Math.max(0, host ? host.offsetHeight : 0);
    const maxX = Math.max(0, (window.innerWidth || 0) - w);
    const maxY = Math.max(0, (window.innerHeight || 0) - h);
    return {
      x: Math.round(Math.min(Math.max(0, Number(x) || 0), maxX)),
      y: Math.round(Math.min(Math.max(0, Number(y) || 0), maxY))
    };
  }

  function applyPos(p) {
    if (!host) return;
    const pos = clampPos(p.x, p.y);
    host.style.left = pos.x + 'px';
    host.style.top = pos.y + 'px';
    host.style.right = 'auto';
    host.style.bottom = 'auto';
    customPos = pos;
  }

  function savePos() {
    if (!customPos || !chrome || !chrome.storage || !chrome.storage.local) return;
    try { chrome.storage.local.set({ [POS_KEY]: customPos }).catch(() => { }); } catch (e) { }
  }

  function scheduleHide() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (!done || drag) return;
    const secs = Math.max(0, Math.min(600, Number(settings.toastSeconds) || 0));
    if (secs > 0) {
      hideTimer = setTimeout(() => { hideTimer = null; hide(); }, secs * 1000);
    }
  }

  function applyStyle() {
    if (!host) return;
    const colors = WRTheme.toastColors(settings);
    const w = Math.max(200, Math.min(900, Number(settings.toastWidth) || 420));
    const h = Math.max(120, Math.min(800, Number(settings.toastHeight) || 280));
    host.style.width = w + 'px';
    host.style.height = h + 'px';
    if (customPos && Number.isFinite(customPos.x) && Number.isFinite(customPos.y)) {
      applyPos(customPos);
    } else {
      host.style.right = '16px';
      host.style.left = 'auto';
      host.style.bottom = '16px';
      host.style.top = 'auto';
      const pos = settings.toastPos || 'br';
      if (pos === 'bl') { host.style.left = '16px'; host.style.right = 'auto'; host.style.bottom = '16px'; host.style.top = 'auto'; }
      else if (pos === 'tr') { host.style.right = '16px'; host.style.left = 'auto'; host.style.top = '16px'; host.style.bottom = 'auto'; }
      else if (pos === 'tl') { host.style.left = '16px'; host.style.right = 'auto'; host.style.top = '16px'; host.style.bottom = 'auto'; }
      else { host.style.right = '16px'; host.style.left = 'auto'; host.style.bottom = '16px'; host.style.top = 'auto'; }
    }
    panel.style.setProperty('--wr-panel', colors.panel);
    panel.style.setProperty('--wr-text', colors.text);
    panel.style.setProperty('--wr-border', colors.border);
    titleEl.textContent = t('answer');
    closeEl.title = t('close');
    closeEl.setAttribute('aria-label', t('close'));
  }

  function render() {
    if (!host) return;
    const shown = String(text || '');
    bodyEl.textContent = shown || t('toastStreaming');
    if (!done) bodyEl.scrollTop = bodyEl.scrollHeight;
  }

  function show(msg) {
    ensureUi();
    if (msg && msg.settings) settings = Object.assign({}, DEFAULT, settings, msg.settings);
    if (settings.answerToast === false) {
      hide();
      return;
    }
    uiLang = settings.uiLang === 'en' ? 'en' : 'zh';
    if (msg && msg.text != null) text = String(msg.text);
    done = false;
    drag = null;
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    applyStyle();
    render();
    panel.classList.add('show');
  }

  function update(msg) {
    ensureUi();
    if (msg && msg.settings) settings = Object.assign({}, DEFAULT, settings, msg.settings);
    if (msg && msg.text != null) text = String(msg.text);
    applyStyle();
    render();
    panel.classList.add('show');
    // A throttled stream update can arrive just after "done". Do not let it
    // cancel the auto-hide timer that "done" started.
    if (done) { scheduleHide(); return; }
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }

  function finish(msg) {
    ensureUi();
    if (msg && msg.settings) settings = Object.assign({}, DEFAULT, settings, msg.settings);
    if (msg && msg.text != null) text = String(msg.text);
    done = true;
    applyStyle();
    render();
    panel.classList.add('show');
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    scheduleHide();
  }

  function hide() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    if (panel) panel.classList.remove('show');
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object' || msg.type !== 'wrToast') return;
    try {
      if (msg.action === 'show') show(msg);
      else if (msg.action === 'update') update(msg);
      else if (msg.action === 'done') finish(msg);
      else if (msg.action === 'hide') hide();
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
  });

  try {
    chrome.storage.local.get('wrSettings').then(({ wrSettings }) => {
      if (wrSettings) settings = Object.assign({}, DEFAULT, settings, wrSettings);
      uiLang = settings.uiLang === 'en' ? 'en' : 'zh';
      if (host) { applyStyle(); render(); }
    }).catch(() => {});
    chrome.storage.local.get(POS_KEY).then((res) => {
      const p = res && res[POS_KEY];
      if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        customPos = { x: p.x, y: p.y };
        if (host) applyStyle();
      }
    }).catch(() => { });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[POS_KEY]) {
        const p = changes[POS_KEY].newValue;
        customPos = (p && Number.isFinite(p.x) && Number.isFinite(p.y)) ? { x: p.x, y: p.y } : null;
        if (host) applyStyle();
      }
      if (!changes.wrSettings) return;
      const oldValue = changes.wrSettings.oldValue || {};
      const newValue = changes.wrSettings.newValue || {};
      if (oldValue.toastPos && newValue.toastPos && oldValue.toastPos !== newValue.toastPos) {
        customPos = null;
        try { chrome.storage.local.remove(POS_KEY); } catch (e) { }
      }
      settings = Object.assign({}, DEFAULT, settings, newValue);
      uiLang = settings.uiLang === 'en' ? 'en' : 'zh';
      if (settings.answerToast === false) { hide(); return; }
      if (host) { applyStyle(); render(); }
    });
  } catch (e) { }

  window.addEventListener('resize', () => {
    if (customPos && host && panel && panel.classList.contains('show')) applyPos(customPos);
  });
})();
