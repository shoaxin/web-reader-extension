/* 网页阅读 · Web Reader — 框选区域识别文字（按需注入） */
(function () {
  'use strict';
  var REGION_VERSION = '';
  try { REGION_VERSION = chrome.runtime.getManifest().version; } catch (e) { }
  if (window.__wrRegion && window.__wrRegion.version === REGION_VERSION) return { ok: true, existing: true };
  if (window.__wrRegion) {
    /* 旧版本残留的框选层：清理后重建 */
    try {
      ['wr-web-reader-region-host', 'wr-web-reader-region-pill'].forEach(function (id) {
        var old = document.getElementById(id);
        if (old && old.parentNode) old.parentNode.removeChild(old);
      });
    } catch (e) { }
    try { delete window.__wrRegion; } catch (e) { window.__wrRegion = undefined; }
  }

  var state = null;
  var host = null;
  var box = null;
  var sizeEl = null;
  var active = false;
  var dragging = false;
  var sx = 0;
  var sy = 0;
  var cx = 0;
  var cy = 0;
  var pillHost = null;
  var pillTimer = null;

  function t(key) {
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      return wrT(state && state.uiLang, key, ...args);
    } catch (e) {
      return key;
    }
  }

  var CSS = [
    '.wr-reg-host { position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair;',
    '  font-family: "Segoe UI", "Microsoft YaHei", sans-serif; user-select: none; -webkit-user-select: none;',
    '  background: rgba(0, 0, 0, 0.18); }',
    '.wr-reg-host.dragging { background: transparent; }',
    '.wr-reg-box { position: absolute; display: none; border: 2px solid #409EFF; background: rgba(64, 158, 255, 0.10);',
    '  box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.28); pointer-events: none; }',
    '.wr-reg-hint { position: absolute; left: 50%; top: 14px; transform: translateX(-50%); display: flex;',
    '  align-items: center; gap: 10px; padding: 7px 14px; border-radius: 8px; background: rgba(24, 28, 36, 0.92);',
    '  color: #fff; font-size: 13px; line-height: 1.4; white-space: nowrap; pointer-events: none;',
    '  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35); }',
    '.wr-reg-size { opacity: 0.85; font-variant-numeric: tabular-nums; }'
  ].join('\n');

  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  }
  function onWheel(e) {
    e.preventDefault();
  }

  function removeHost() {
    try {
      if (host && host.parentNode) host.parentNode.removeChild(host);
    } catch (e) { }
    host = null;
    box = null;
    sizeEl = null;
  }

  function stopOverlay() {
    active = false;
    dragging = false;
    try { window.removeEventListener('keydown', onKey, true); } catch (e) { }
    try { window.removeEventListener('mousemove', onMove, true); } catch (e) { }
    try { window.removeEventListener('mouseup', onUp, true); } catch (e) { }
    try { window.removeEventListener('wheel', onWheel, true); } catch (e) { }
    removeHost();
  }

  function cancel() {
    if (!active) return;
    var target = state ? state.target : 'panel';
    stopOverlay();
    try {
      chrome.runtime.sendMessage({ type: 'regionCancelled', target: target }, function () { void chrome.runtime.lastError; });
    } catch (e) { }
  }

  function sendPill(text, isError) {
    try {
      if (pillHost && pillHost.parentNode) pillHost.parentNode.removeChild(pillHost);
    } catch (e) { }
    if (pillTimer) { clearTimeout(pillTimer); pillTimer = null; }
    pillHost = document.createElement('div');
    pillHost.id = 'wr-web-reader-region-pill';
    pillHost.style.setProperty('all', 'initial', 'important');
    pillHost.style.setProperty('position', 'fixed', 'important');
    pillHost.style.setProperty('left', '50%', 'important');
    pillHost.style.setProperty('top', '14px', 'important');
    pillHost.style.setProperty('transform', 'translateX(-50%)', 'important');
    pillHost.style.setProperty('z-index', '2147483647', 'important');
    pillHost.style.setProperty('pointer-events', 'none', 'important');
    var sh = pillHost.attachShadow({ mode: 'open' });
    var st = document.createElement('style');
    st.textContent = '.p { display:inline-block; padding:7px 14px; border-radius:8px; font-size:13px; line-height:1.4;' +
      ' font-family:"Segoe UI","Microsoft YaHei",sans-serif; color:#fff; background:' +
      (isError ? 'rgba(150,30,30,.94)' : 'rgba(24,28,36,.94)') + '; box-shadow:0 4px 16px rgba(0,0,0,.35); white-space:nowrap; }';
    sh.appendChild(st);
    var d = document.createElement('div');
    d.className = 'p';
    d.textContent = text;
    sh.appendChild(d);
    (document.documentElement || document.body).appendChild(pillHost);
    pillTimer = setTimeout(function () {
      pillTimer = null;
      try { if (pillHost && pillHost.parentNode) pillHost.parentNode.removeChild(pillHost); } catch (e) { }
      pillHost = null;
    }, 1600);
  }

  function finish(rect) {
    var st = state;
    stopOverlay();
    if (!st) return;
    var hidden = [];
    function hideOverlay(id) {
      var el = null;
      try { el = document.getElementById(id); } catch (e) { }
      if (!el) return;
      hidden.push({ el: el, prev: el.style.visibility });
      try { el.style.setProperty('visibility', 'hidden', 'important'); } catch (e) { }
    }
    function restoreOverlay() {
      for (var i = 0; i < hidden.length; i++) {
        try { hidden[i].el.style.visibility = hidden[i].prev; } catch (e) { }
      }
      hidden = [];
    }
    hideOverlay('wr-web-reader-host');
    hideOverlay('wr-web-reader-toast-host');
    setTimeout(restoreOverlay, 4000);
    setTimeout(function () {
      try {
        chrome.runtime.sendMessage({
          type: 'regionFinish',
          rect: rect,
          vw: window.innerWidth,
          vh: window.innerHeight,
          lang: st.lang,
          target: st.target
        }, function (res) {
          var lastErr = null;
          try { lastErr = chrome.runtime.lastError; } catch (e) { }
          restoreOverlay();
          if (lastErr || !res || !res.ok) {
            sendPill(t('regionFailedShort'), true);
          } else {
            sendPill(t('regionDone'), false);
          }
        });
      } catch (e) {
        restoreOverlay();
        sendPill(t('regionFailedShort'), true);
      }
    }, 80);
  }

  function updateBox() {
    if (!box) return;
    var x = Math.min(sx, cx);
    var y = Math.min(sy, cy);
    var w = Math.abs(cx - sx);
    var h = Math.abs(cy - sy);
    box.style.display = 'block';
    box.style.left = x + 'px';
    box.style.top = y + 'px';
    box.style.width = w + 'px';
    box.style.height = h + 'px';
    if (sizeEl) sizeEl.textContent = t('regionSize', Math.round(w), Math.round(h));
  }

  function onMove(e) {
    if (!dragging) return;
    cx = e.clientX;
    cy = e.clientY;
    updateBox();
    e.preventDefault();
    e.stopPropagation();
  }

  function onUp(e) {
    if (!dragging) return;
    dragging = false;
    cx = e.clientX;
    cy = e.clientY;
    var x = Math.min(sx, cx);
    var y = Math.min(sy, cy);
    var w = Math.abs(cx - sx);
    var h = Math.abs(cy - sy);
    if (w < 6 || h < 6) {
      if (box) box.style.display = 'none';
      if (host) host.classList.remove('dragging');
      if (sizeEl) sizeEl.textContent = '';
      return;
    }
    finish({ x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
    e.preventDefault();
    e.stopPropagation();
  }

  function onDown(e) {
    if (e.button !== 0) return;
    dragging = true;
    sx = cx = e.clientX;
    sy = cy = e.clientY;
    if (host) host.classList.add('dragging');
    if (box) box.style.display = 'none';
    if (sizeEl) sizeEl.textContent = '';
    e.preventDefault();
    e.stopPropagation();
  }

  function onContext(e) {
    e.preventDefault();
    e.stopPropagation();
    cancel();
  }

  function build() {
    host = document.createElement('div');
    host.id = 'wr-web-reader-region-host';
    host.style.setProperty('all', 'initial', 'important');
    var sh = host.attachShadow({ mode: 'open' });
    var st = document.createElement('style');
    st.textContent = CSS;
    sh.appendChild(st);
    var wrap = document.createElement('div');
    wrap.className = 'wr-reg-host';
    var boxEl = document.createElement('div');
    boxEl.className = 'wr-reg-box';
    var hintEl = document.createElement('div');
    hintEl.className = 'wr-reg-hint';
    var txt = document.createElement('span');
    txt.textContent = t('regionHint');
    var sz = document.createElement('span');
    sz.className = 'wr-reg-size';
    hintEl.appendChild(txt);
    hintEl.appendChild(sz);
    wrap.appendChild(boxEl);
    wrap.appendChild(hintEl);
    sh.appendChild(wrap);
    (document.documentElement || document.body).appendChild(host);
    box = boxEl;
    sizeEl = sz;
    wrap.addEventListener('mousedown', onDown, true);
    wrap.addEventListener('contextmenu', onContext, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
  }

  chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
    if (!msg || msg.type !== 'wrRegionStart') return;
    if (active) { sendResponse({ ok: false, code: 'busy' }); return; }
    var isPdf = false;
    try {
      isPdf = (document.contentType === 'application/pdf') || !!document.querySelector('embed[type="application/pdf"], object[type="application/pdf"]');
    } catch (e) { }
    if (isPdf) { sendResponse({ ok: false, code: 'pdf' }); return; }
    state = {
      lang: msg.lang || 'chi_sim+eng',
      uiLang: msg.uiLang === 'en' ? 'en' : 'zh',
      target: msg.target === 'float' ? 'float' : 'panel'
    };
    active = true;
    build();
    sendResponse({ ok: true });
  });

  window.__wrRegion = {
    version: REGION_VERSION,
    active: function () { return active; },
    cancel: cancel
  };
  return { ok: true };
})();
