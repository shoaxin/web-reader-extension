/* 网页阅读 · Web Reader — side panel logic */
(function () {
  'use strict';

  const BASE_DEFAULTS = {
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    apiKey: '',
    systemPrompt: '你是一个网页伴读助手。用户给你一段从网页中提取的文字，并就此提问。只依据给定文字作答；文字缺失或没有相关内容就直说，不要编造。用简体中文，简洁直接。',
    autoAnswer: false,
    answerLang: 'zh',
    uiLang: 'zh'
  };
  const DEFAULT_SETTINGS = Object.assign(
    {},
    BASE_DEFAULTS,
    (typeof WR_APPEARANCE_DEFAULTS !== 'undefined' ? WR_APPEARANCE_DEFAULTS : {})
  );

  const $ = (id) => document.getElementById(id);
  const els = {
    btnUiLang: $('btnUiLang'),
    btnSettings: $('btnSettings'),
    settingsPanel: $('settingsPanel'),
    saveNote: $('saveNote'),
    inBaseUrl: $('inBaseUrl'),
    inModel: $('inModel'),
    inApiKey: $('inApiKey'),
    btnShowKey: $('btnShowKey'),
    inSystemPrompt: $('inSystemPrompt'),
    btnAnswerLang: $('btnAnswerLang'),
    btnReadPage: $('btnReadPage'),
    btnReadSelection: $('btnReadSelection'),
    chkAuto: $('chkAuto'),
    btnFloat: $('btnFloat'),
    btnRegion: $('btnRegion'),
    btnOcr: $('btnOcr'),
    pageInfo: $('pageInfo'),
    pageText: $('pageText'),
    textMeta: $('textMeta'),
    question: $('question'),
    btnAsk: $('btnAsk'),
    btnStop: $('btnStop'),
    answer: $('answer'),
    btnCopyAnswer: $('btnCopyAnswer'),
    btnClear: $('btnClear'),
    status: $('status'),
    inThemeColor: $('inThemeColor'),
    inThemeColorHex: $('inThemeColorHex'),
    inTextColor: $('inTextColor'),
    inTextColorHex: $('inTextColorHex'),
    chkTextAuto: $('chkTextAuto'),
    rngBgAlpha: $('rngBgAlpha'),
    lbBgAlpha: $('lbBgAlpha'),
    rngTextAlpha: $('rngTextAlpha'),
    lbTextAlpha: $('lbTextAlpha'),
    rngEdgeAlpha: $('rngEdgeAlpha'),
    lbEdgeAlpha: $('lbEdgeAlpha'),
    chkToast: $('chkToast'),
    selToastPos: $('selToastPos'),
    inToastSeconds: $('inToastSeconds'),
    inToastW: $('inToastW'),
    inToastH: $('inToastH'),
    rngToastOpacity: $('rngToastOpacity'),
    lbToastOpacity: $('lbToastOpacity'),
    inToastBg: $('inToastBg'),
    inToastBgHex: $('inToastBgHex'),
    chkAutoOcr: $('chkAutoOcr'),
    selOcrLang: $('selOcrLang'),
    inOcrMax: $('inOcrMax')
  };

  let settings = Object.assign({}, DEFAULT_SETTINGS);
  let uiLang = 'zh';
  let pageTitle = '';
  let pageUrl = '';
  let asking = false;
  let hadError = false;
  let answerText = '';
  let askErrorText = '';
  let askPort = null;
  let saveTimer = null;
  let saveState = ''; // '' | 'saved' | 'failed'
  let statusState = { raw: null, key: 'ready', args: [], kind: '' };
  let ocrBusy = false;
  let askToastShown = false;
  let readTabId = null;
  let toastPendingText = null;
  let toastTimer = null;
  let lastToastSent = 0;

  const PRESET_COLORS = {
    themeColor: [
      { color: '#F5F6F8', key: 'presetGray' },
      { color: '#FFFFFF', key: 'presetWhite' },
      { color: '#FFF4D6', key: 'presetBeige' },
      { color: '#E8F0FE', key: 'presetLightBlue' },
      { color: '#E7F6EC', key: 'presetLightGreen' },
      { color: '#2B3038', key: 'presetCharcoal' },
      { color: '#1F2430', key: 'presetNavy' },
      { color: '#101418', key: 'presetBlack' }
    ],
    textColor: [
      { color: '#1F2328', key: 'presetInk' },
      { color: '#FFFFFF', key: 'presetWhite' },
      { color: '#FFD166', key: 'presetWarm' },
      { color: '#8FD3FF', key: 'presetSky' }
    ],
    toastBg: [
      { color: '#1F2430', key: 'presetNavy' },
      { color: '#2B3038', key: 'presetCharcoal' },
      { color: '#101418', key: 'presetBlack' },
      { color: '#F5F6F8', key: 'presetGray' },
      { color: '#FFFFFF', key: 'presetWhite' },
      { color: '#FFF4D6', key: 'presetBeige' }
    ]
  };

  function t(key) {
    return wrT(uiLang, key, ...Array.prototype.slice.call(arguments, 1));
  }

  function setStatusKey(key, args, kind) {
    statusState = { raw: null, key: key, args: args || [], kind: kind || '' };
    renderStatus();
  }

  function setStatusText(text, kind) {
    statusState = { raw: String(text == null ? '' : text), key: null, args: [], kind: kind || '' };
    renderStatus();
  }

  function renderStatus() {
    const text = statusState.raw != null ? statusState.raw : t(statusState.key, ...(statusState.args || []));
    els.status.textContent = text;
    els.status.className = 'wr-status' + (statusState.kind ? ' wr-' + statusState.kind : '');
  }

  function renderSaveNote() {
    els.saveNote.textContent = saveState === 'saved' ? t('saved') : saveState === 'failed' ? t('saveFailed') : '';
  }

  function updateAnswerLangBtn() {
    const cur = settings.answerLang || 'zh';
    els.btnAnswerLang.textContent = cur === 'en' ? 'English' : cur === 'auto' ? t('langAuto') : t('langZh');
  }

  function renderPageInfo() {
    if (pageTitle || pageUrl) {
      els.pageInfo.textContent = pageTitle || pageUrl || t('untitledPage');
      els.pageInfo.title = [pageTitle, pageUrl].filter(Boolean).join('\n');
    } else {
      els.pageInfo.textContent = t('noPage');
      els.pageInfo.title = '';
    }
  }

  function renderTextMeta() {
    const len = (els.pageText.value || '').length;
    els.textMeta.textContent = len ? t('chars', len) : '';
  }

  function scrollTextEnd() {
    try { els.pageText.scrollTop = els.pageText.scrollHeight; } catch (e) { }
  }

  function applyUiLang() {
    if (uiLang !== 'en') uiLang = 'zh';
    document.documentElement.lang = uiLang === 'en' ? 'en' : 'zh-CN';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      el.placeholder = t(el.getAttribute('data-i18n-ph'));
    });
    els.btnUiLang.textContent = uiLang === 'zh' ? 'English' : '中文';
    els.btnUiLang.title = uiLang === 'zh' ? 'Switch interface to English' : '切换界面为中文';
    els.btnShowKey.textContent = t(els.inApiKey.type === 'password' ? 'showKey' : 'hideKey');
    document.title = t('appTitle') + ' · Web Reader';
    updateAnswerLangBtn();
    renderSaveNote();
    renderPageInfo();
    renderTextMeta();
    renderStatus();
    renderColorPresets();
  }

  /* ---------------- 外观 ---------------- */

  function mergedSettings(raw) {
    return Object.assign({}, DEFAULT_SETTINGS, raw || {});
  }

  function applyAppearance() {
    if (typeof WRTheme === 'undefined') return;
    WRTheme.applyVars(document.documentElement.style, mergedSettings(settings));
  }

  function syncAppearanceUI() {
    const s = mergedSettings(settings);
    if (typeof WRTheme !== 'undefined') {
      const norm = WRTheme.normalized(s);
      els.inThemeColor.value = norm.themeColor.toLowerCase();
      els.inThemeColorHex.value = norm.themeColor;
      els.inTextColor.value = norm.textColor.toLowerCase();
      els.inTextColorHex.value = norm.textColor;
      els.chkTextAuto.checked = norm.textIsAuto;
      els.inTextColor.disabled = norm.textIsAuto;
      els.inTextColorHex.disabled = norm.textIsAuto;
    }
    els.rngBgAlpha.value = String(s.bgAlpha);
    els.lbBgAlpha.textContent = s.bgAlpha + '%';
    els.rngTextAlpha.value = String(s.textAlpha);
    els.lbTextAlpha.textContent = s.textAlpha + '%';
    els.rngEdgeAlpha.value = String(s.edgeAlpha);
    els.lbEdgeAlpha.textContent = s.edgeAlpha + '%';

    els.chkToast.checked = !!s.answerToast;
    els.selToastPos.value = s.toastPos || 'br';
    els.inToastSeconds.value = String(s.toastSeconds);
    els.inToastW.value = String(s.toastWidth);
    els.inToastH.value = String(s.toastHeight);
    els.rngToastOpacity.value = String(s.toastOpacity);
    els.lbToastOpacity.textContent = s.toastOpacity + '%';
    els.inToastBg.value = String(s.toastBg || '#1F2430').toLowerCase();
    els.inToastBgHex.value = String(s.toastBg || '#1F2430').toUpperCase();

    els.chkAutoOcr.checked = !!s.autoOcrImages;
    els.selOcrLang.value = s.ocrLang || 'chi_sim+eng';
    els.inOcrMax.value = String(s.ocrMaxImages);
    syncPresetMarks();
  }

  function renderColorPresets() {
    document.querySelectorAll('[data-preset]').forEach((row) => {
      const key = row.getAttribute('data-preset');
      const list = PRESET_COLORS[key] || [];
      row.textContent = '';
      list.forEach((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wr-swatch';
        b.style.background = p.color;
        b.dataset.color = p.color;
        b.title = t(p.key) + ' ' + p.color;
        b.setAttribute('aria-label', b.title);
        b.addEventListener('click', () => applyPresetColor(key, p.color));
        row.appendChild(b);
      });
    });
    syncPresetMarks();
  }

  function syncPresetMarks() {
    const norm = WRTheme ? WRTheme.normalized(mergedSettings(settings)) : null;
    const toastBg = WRTheme ? WRTheme.normHex(settings.toastBg, '#1F2430') : String(settings.toastBg || '').toUpperCase();
    document.querySelectorAll('.wr-swatch[data-color]').forEach((b) => {
      const row = b.parentElement;
      const key = row ? row.getAttribute('data-preset') : '';
      let active = false;
      if (key === 'themeColor' && norm) active = b.dataset.color === norm.themeColor;
      else if (key === 'textColor' && norm) active = b.dataset.color === norm.textColor;
      else if (key === 'toastBg') active = b.dataset.color === toastBg;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function applyPresetColor(key, color) {
    settings[key] = color;
    if (key === 'textColor') {
      els.chkTextAuto.checked = false;
    }
    syncAppearanceUI();
    applyAppearance();
    saveSettings();
  }

  function bindColorPair(colorEl, hexEl, key) {
    colorEl.addEventListener('input', () => {
      const v = String(colorEl.value || '').toUpperCase();
      if (!/^#[0-9A-F]{6}$/.test(v)) return;
      settings[key] = v;
      hexEl.value = v;
      applyAppearance();
      syncPresetMarks();
      saveSettings();
    });
    hexEl.addEventListener('input', () => {
      const v = WRTheme ? WRTheme.normHex(hexEl.value, '') : String(hexEl.value || '').toUpperCase();
      if (!v) return;
      settings[key] = v;
      colorEl.value = v.toLowerCase();
      applyAppearance();
      syncPresetMarks();
      saveSettings();
    });
    hexEl.addEventListener('change', () => {
      const v = WRTheme ? WRTheme.normHex(hexEl.value, '') : '';
      if (!v) {
        const norm = WRTheme ? WRTheme.normalized(mergedSettings(settings)) : null;
        hexEl.value = norm ? (key === 'themeColor' ? norm.themeColor : key === 'toastBg' ? String(settings.toastBg || '#1F2430').toUpperCase() : norm.textColor) : colorEl.value.toUpperCase();
        return;
      }
      hexEl.value = v;
    });
  }

  function bindAlphaRange(rangeEl, labelEl, key) {
    rangeEl.addEventListener('input', () => {
      settings[key] = Number(rangeEl.value);
      if (labelEl) labelEl.textContent = rangeEl.value + '%';
      applyAppearance();
      saveSettings();
    });
  }

  function bindAppearanceEvents() {
    bindColorPair(els.inThemeColor, els.inThemeColorHex, 'themeColor');
    bindColorPair(els.inTextColor, els.inTextColorHex, 'textColor');
    bindColorPair(els.inToastBg, els.inToastBgHex, 'toastBg');
    els.chkTextAuto.addEventListener('change', () => {
      if (els.chkTextAuto.checked) {
        settings.textColor = '';
      } else {
        const norm = WRTheme ? WRTheme.normalized(mergedSettings(settings)) : null;
        settings.textColor = norm ? norm.textColor : '#1F2328';
      }
      syncAppearanceUI();
      applyAppearance();
      saveSettings();
    });
    bindAlphaRange(els.rngBgAlpha, els.lbBgAlpha, 'bgAlpha');
    bindAlphaRange(els.rngTextAlpha, els.lbTextAlpha, 'textAlpha');
    bindAlphaRange(els.rngEdgeAlpha, els.lbEdgeAlpha, 'edgeAlpha');
    bindAlphaRange(els.rngToastOpacity, els.lbToastOpacity, 'toastOpacity');

    els.chkToast.addEventListener('change', () => {
      settings.answerToast = !!els.chkToast.checked;
      saveSettings();
    });
    els.selToastPos.addEventListener('change', () => {
      settings.toastPos = els.selToastPos.value || 'br';
      saveSettings();
    });
    els.inToastSeconds.addEventListener('input', () => {
      settings.toastSeconds = Math.max(0, Math.min(600, Math.round(Number(els.inToastSeconds.value) || 0)));
      saveSettings();
    });
    els.inToastSeconds.addEventListener('change', () => {
      els.inToastSeconds.value = String(settings.toastSeconds);
    });
    els.inToastW.addEventListener('input', () => {
      settings.toastWidth = Math.max(200, Math.min(900, Math.round(Number(els.inToastW.value) || 420)));
      saveSettings();
    });
    els.inToastW.addEventListener('change', () => {
      els.inToastW.value = String(settings.toastWidth);
    });
    els.inToastH.addEventListener('input', () => {
      settings.toastHeight = Math.max(120, Math.min(800, Math.round(Number(els.inToastH.value) || 280)));
      saveSettings();
    });
    els.inToastH.addEventListener('change', () => {
      els.inToastH.value = String(settings.toastHeight);
    });

    els.chkAutoOcr.addEventListener('change', () => {
      settings.autoOcrImages = !!els.chkAutoOcr.checked;
      saveSettings();
    });
    els.selOcrLang.addEventListener('change', () => {
      settings.ocrLang = els.selOcrLang.value || 'chi_sim+eng';
      saveSettings();
    });
    els.inOcrMax.addEventListener('input', () => {
      settings.ocrMaxImages = Math.max(1, Math.min(12, Math.round(Number(els.inOcrMax.value) || 6)));
      saveSettings();
    });
    els.inOcrMax.addEventListener('change', () => {
      els.inOcrMax.value = String(settings.ocrMaxImages);
    });
  }

  function setBusy(busy) {
    els.btnAsk.disabled = busy;
    els.btnReadPage.disabled = busy;
    els.btnReadSelection.disabled = busy;
    els.btnStop.hidden = !busy;
    refreshOcrButton();
  }

  function refreshOcrButton() {
    els.btnOcr.disabled = !!ocrBusy || asking;
    els.btnRegion.disabled = !!ocrBusy || asking;
  }

  function saveSettings() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        await chrome.storage.local.set({ wrSettings: Object.assign({}, settings) });
        saveState = 'saved';
      } catch (e) {
        saveState = 'failed';
      }
      renderSaveNote();
    }, 300);
  }

  function openSettings(force) {
    if (typeof force === 'boolean') els.settingsPanel.hidden = !force;
    else els.settingsPanel.hidden = !els.settingsPanel.hidden;
  }

  async function loadSettings() {
    try {
      const { wrSettings } = await chrome.storage.local.get('wrSettings');
      settings = mergedSettings(wrSettings);
    } catch (e) {
      settings = mergedSettings(null);
    }
    uiLang = settings.uiLang === 'en' ? 'en' : 'zh';
    els.inBaseUrl.value = settings.baseUrl || '';
    els.inModel.value = settings.model || '';
    els.inApiKey.value = settings.apiKey || '';
    els.inSystemPrompt.value = settings.systemPrompt || '';
    els.chkAuto.checked = !!settings.autoAnswer;
    applyUiLang();
    syncAppearanceUI();
    applyAppearance();
    if (!String(settings.apiKey || '').trim()) openSettings(true);
    if (location.hash === '#settings') openSettings(true);
  }

  function setIfChanged(el, value) {
    if (el.value !== value) el.value = value;
  }

  /* ---------------- 读取网页 ---------------- */

  function getWindowId() {
    return new Promise((resolve) => {
      try {
        chrome.windows.getCurrent({}, (w) => resolve(w && w.id != null ? w.id : null));
      } catch (e) {
        resolve(null);
      }
    });
  }

  function showReadError(res) {
    const code = res && res.code;
    if (code === 'no_selection') { setStatusKey('noSelection', [], 'err'); return; }
    if (code === 'no_tab') { setStatusKey('noTab', [], 'err'); return; }
    if (code === 'no_text') { setStatusKey('noTextPage', [], 'err'); return; }
    if (code === 'pdf') { setStatusKey('pdfPage', [], 'err'); return; }
    if (code === 'internal') { setStatusKey('internalPage', [], 'err'); return; }
    if (code === 'store') { setStatusKey('storePage', [], 'err'); return; }
    if (code === 'no_permission') { setStatusKey('noPermission', [], 'err'); openSettings(true); return; }
    if (code === 'file_denied') { setStatusKey('fileDenied', [], 'err'); return; }
    const detail = res && res.error ? ' ' + t('error', String(res.error).slice(0, 160)) : '';
    setStatusText(t('cannotAccess') + detail, 'err');
  }

  function showOcrError(res) {
    const code = res && res.code;
    if (code === 'no_tab') { setStatusKey('noTab', [], 'err'); return; }
    if (code === 'pdf') { setStatusKey('pdfPage', [], 'err'); return; }
    if (code === 'internal') { setStatusKey('internalPage', [], 'err'); return; }
    if (code === 'store') { setStatusKey('storePage', [], 'err'); return; }
    if (code === 'no_permission') { setStatusKey('noPermission', [], 'err'); openSettings(true); return; }
    if (code === 'file_denied') { setStatusKey('fileDenied', [], 'err'); return; }
    if (code === 'no_images') { setStatusKey('ocrNoImages', [], 'err'); return; }
    if (code === 'ocr_unsupported') { setStatusKey('ocrUnsupported', [], 'err'); return; }
    const detail = res && (res.error || res.message) ? String(res.error || res.message).slice(0, 200) : (code || 'error');
    setStatusKey('ocrError', [detail], 'err');
  }

  function showRegionError(res) {
    const code = res && res.code;
    if (code === 'cancelled') { setStatusKey('regionCancel', [], ''); return; }
    if (code === 'busy') { setStatusKey('regionBusy', [], 'err'); return; }
    if (code === 'no_tab') { setStatusKey('noTab', [], 'err'); return; }
    if (code === 'pdf') { setStatusKey('pdfPage', [], 'err'); return; }
    if (code === 'internal') { setStatusKey('internalPage', [], 'err'); return; }
    if (code === 'store') { setStatusKey('storePage', [], 'err'); return; }
    if (code === 'no_permission') { setStatusKey('noPermission', [], 'err'); openSettings(true); return; }
    if (code === 'file_denied') { setStatusKey('fileDenied', [], 'err'); return; }
    if (code === 'too_small') { setStatusKey('regionTooSmall', [], 'err'); return; }
    if (code === 'no_text_ocr') { setStatusKey('regionNoText', [], 'err'); return; }
    if (code === 'ocr_unsupported') { setStatusKey('ocrUnsupported', [], 'err'); return; }
    const detail = res && res.error ? String(res.error).slice(0, 200) : (code || 'error');
    setStatusText(t('regionFailed', detail), 'err');
  }

  async function startRegionSelection() {
    if (asking || ocrBusy) return;
    setStatusKey('regionSelecting', [], '');
    const windowId = await getWindowId();
    let res;
    try {
      res = await chrome.runtime.sendMessage({
        type: 'regionStart',
        fromPanel: true,
        target: 'panel',
        windowId: windowId,
        lang: settings.ocrLang || 'chi_sim+eng',
        uiLang: settings.uiLang === 'en' ? 'en' : 'zh'
      });
    } catch (e) {
      setStatusText(t('regionFailed', String((e && e.message) || e)), 'err');
      return;
    }
    if (!res || !res.ok) showRegionError(res);
  }

  async function doRead(mode) {
    if (asking || ocrBusy) return;
    setStatusKey('reading', [], '');
    const windowId = await getWindowId();
    let res;
    try {
      res = await chrome.runtime.sendMessage({ type: 'readPage', mode: mode, fromPanel: true, windowId: windowId });
    } catch (e) {
      setStatusText(t('error', String((e && e.message) || e)), 'err');
      return;
    }
    if (!res || !res.ok) { showReadError(res); return; }
    if (res.tabId != null) readTabId = res.tabId;
    els.pageText.value = res.text || '';
    pageTitle = res.title || '';
    pageUrl = res.url || '';
    renderPageInfo();
    renderTextMeta();
    let msgKey = mode === 'selection' ? 'readSelectionOk' : 'readPageOk';
    let args = [(res.text || '').length];
    if (res.truncated) {
      setStatusText(t(msgKey, ...args) + ' ' + t('truncated', (res.text || '').length), 'ok');
    } else {
      setStatusKey(msgKey, args, 'ok');
    }
    if (mode === 'page' && settings.autoOcrImages) {
      await ocrPage(true);
      if (settings.autoAnswer) ask(true);
      return;
    }
    if (settings.autoAnswer) ask(true);
  }

  /* ---------------- 图片文字 OCR ---------------- */

  async function ocrPage(auto) {
    if (ocrBusy) return false;
    ocrBusy = true;
    refreshOcrButton();
    if (!auto) setStatusKey('ocrRunning', [], '');
    let res;
    try {
      const windowId = await getWindowId();
      res = await chrome.runtime.sendMessage({
        type: 'ocrPage',
        fromPanel: true,
        windowId: windowId,
        lang: settings.ocrLang || 'chi_sim+eng',
        maxImages: Math.max(1, Math.min(12, Number(settings.ocrMaxImages) || 6))
      });
    } catch (e) {
      res = { ok: false, code: 'error', error: String((e && e.message) || e) };
    }
    ocrBusy = false;
    refreshOcrButton();
    if (!res || !res.ok) {
      if (auto && res && res.code === 'no_images') return false;
      showOcrError(res);
      return false;
    }
    if (!res.items || !res.items.length || !res.text) {
      if (auto) return false;
      if (res.failed) setStatusKey('ocrFailed', [String(res.failed)], 'err');
      else setStatusKey('ocrNone', [], '');
      return false;
    }
    const header = t('imageTextHeader');
    const current = els.pageText.value || '';
    els.pageText.value = (current ? current.replace(/\s+$/, '') + '\n\n' : '') + header + '\n' + res.text;
    renderTextMeta();
    scrollTextEnd();
    let msg = t('ocrOk', res.items.length, res.text.length);
    if (res.failed) msg += ' ' + t('ocrFailedPart', res.failed);
    setStatusText(msg, 'ok');
    return true;
  }

  /* ---------------- 提问 ---------------- */

  function decodeError(m) {
    if (m.code === 'no_key') return t('noKey');
    if (m.code === 'no_question') return t('noQuestion');
    if (m.code === 'no_text') return t('noText');
    if (m.code === 'http') {
      let extra = String(m.message || '').replace(/^HTTP\s+\d+\s*/, '');
      if (extra.length > 300) extra = extra.slice(0, 300);
      return t('httpError', m.status, extra);
    }
    return String(m.message || 'error');
  }

  function toastSubset() {
    return {
      uiLang: settings.uiLang === 'en' ? 'en' : 'zh',
      answerToast: !!settings.answerToast,
      toastPos: settings.toastPos || 'br',
      toastSeconds: settings.toastSeconds,
      toastWidth: settings.toastWidth,
      toastHeight: settings.toastHeight,
      toastOpacity: settings.toastOpacity,
      toastBg: settings.toastBg
    };
  }

  function sendToast(action, text) {
    try {
      chrome.runtime.sendMessage({
        type: 'answerToast',
        action: action,
        text: text == null ? '' : text,
        fromPanel: true,
        tabId: readTabId != null ? readTabId : undefined,
        settings: toastSubset()
      }).catch(() => {});
    } catch (e) { }
  }

  function streamToast(text) {
    if (!askToastShown) return;
    toastPendingText = text;
    const now = Date.now();
    if (now - lastToastSent >= 90) {
      lastToastSent = now;
      toastPendingText = null;
      sendToast('update', text);
    } else if (!toastTimer) {
      toastTimer = setTimeout(() => {
        toastTimer = null;
        if (toastPendingText != null) {
          lastToastSent = Date.now();
          const txt = toastPendingText;
          toastPendingText = null;
          sendToast('update', txt);
        }
      }, 100);
    }
  }

  function finishAsk() {
    if (!asking) {
      try { if (askPort) askPort.disconnect(); } catch (e) { }
      askPort = null;
      setBusy(false);
      return;
    }
    asking = false;
    const port = askPort;
    askPort = null;
    try { if (port) port.disconnect(); } catch (e) { }
    setBusy(false);
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastPendingText = null;
    if (askToastShown) {
      askToastShown = false;
      const tail = hadError && askErrorText ? (answerText ? '\n\n' + askErrorText : askErrorText) : answerText;
      sendToast('done', tail);
    }
    if (!hadError) setStatusKey('done', [], 'ok');
  }

  function stopAsk() {
    if (!asking) return;
    asking = false;
    hadError = false;
    const port = askPort;
    askPort = null;
    try { if (port) port.disconnect(); } catch (e) { }
    setBusy(false);
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastPendingText = null;
    if (askToastShown) {
      askToastShown = false;
      sendToast('done', answerText);
    }
    setStatusKey('stopped', [], 'ok');
  }

  function ask(auto) {
    if (asking) return;
    const text = (els.pageText.value || '').trim();
    if (!text) { setStatusKey('noText', [], 'err'); return; }
    const q = (els.question.value || '').trim();
    if (!q && !auto) { setStatusKey('noQuestion', [], 'err'); els.question.focus(); return; }
    if (!String(settings.apiKey || '').trim()) {
      setStatusKey('noKey', [], 'err');
      openSettings(true);
      els.inApiKey.focus();
      return;
    }
    asking = true;
    hadError = false;
    answerText = '';
    askErrorText = '';
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastPendingText = null;
    els.answer.value = '';
    setBusy(true);
    setStatusKey('asking', [], '');
    askToastShown = false;
    if (settings.answerToast) {
      askToastShown = true;
      sendToast('show', '');
    }
    let port;
    try {
      port = chrome.runtime.connect({ name: 'ask' });
    } catch (e) {
      asking = false;
      setBusy(false);
      if (askToastShown) { askToastShown = false; sendToast('done', String((e && e.message) || e)); }
      setStatusKey('error', [String((e && e.message) || e)], 'err');
      return;
    }
    askPort = port;
    port.onMessage.addListener((m) => {
      if (!m || typeof m !== 'object') return;
      if (m.type === 'delta') {
        answerText += m.text || '';
        els.answer.value = answerText;
        els.answer.scrollTop = els.answer.scrollHeight;
        if (askToastShown) streamToast(answerText);
        setStatusKey('answering', [answerText.length], '');
      } else if (m.type === 'error') {
        hadError = true;
        askErrorText = decodeError(m);
        setStatusKey('error', [askErrorText], 'err');
      } else if (m.type === 'done') {
        finishAsk();
      }
    });
    port.onDisconnect.addListener(() => {
      if (asking) finishAsk();
    });
    try {
      port.postMessage({
        type: 'ask',
        text: text,
        question: q,
        auto: !!auto,
        title: pageTitle,
        url: pageUrl,
        settings: Object.assign({}, settings)
      });
    } catch (e) {
      hadError = true;
      askErrorText = String((e && e.message) || e);
      setStatusKey('error', [askErrorText], 'err');
      finishAsk();
    }
  }

  async function copyText(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setStatusKey('copied', [], 'ok');
    } catch (e) {
      setStatusText(t('error', String((e && e.message) || e)), 'err');
    }
  }

  /* ---------------- 事件绑定 ---------------- */

  els.btnUiLang.addEventListener('click', () => {
    uiLang = uiLang === 'zh' ? 'en' : 'zh';
    settings.uiLang = uiLang;
    applyUiLang();
    saveSettings();
  });

  els.btnSettings.addEventListener('click', () => openSettings());

  els.btnShowKey.addEventListener('click', () => {
    const show = els.inApiKey.type === 'password';
    els.inApiKey.type = show ? 'text' : 'password';
    els.btnShowKey.textContent = t(show ? 'hideKey' : 'showKey');
  });

  els.btnAnswerLang.addEventListener('click', () => {
    const cur = settings.answerLang || 'zh';
    settings.answerLang = cur === 'zh' ? 'en' : cur === 'en' ? 'auto' : 'zh';
    updateAnswerLangBtn();
    setStatusKey('langStatus', [els.btnAnswerLang.textContent], 'ok');
    saveSettings();
  });

  function bindField(el, key) {
    el.addEventListener('input', () => {
      settings[key] = el.value;
      saveSettings();
    });
  }
  bindField(els.inBaseUrl, 'baseUrl');
  bindField(els.inModel, 'model');
  bindField(els.inApiKey, 'apiKey');
  bindField(els.inSystemPrompt, 'systemPrompt');

  els.chkAuto.addEventListener('change', () => {
    settings.autoAnswer = !!els.chkAuto.checked;
    saveSettings();
  });

  bindAppearanceEvents();

  els.btnReadPage.addEventListener('click', () => doRead('page'));
  els.btnReadSelection.addEventListener('click', () => doRead('selection'));
  els.btnOcr.addEventListener('click', () => ocrPage(false));
  els.btnRegion.addEventListener('click', () => startRegionSelection());
  els.btnAsk.addEventListener('click', () => ask(false));
  els.btnStop.addEventListener('click', stopAsk);
  els.btnClear.addEventListener('click', () => {
    els.answer.value = '';
    answerText = '';
    els.question.value = '';
    setStatusKey('ready', [], '');
  });
  els.btnCopyAnswer.addEventListener('click', () => copyText(els.answer.value || ''));

  els.question.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      ask(false);
    }
  });

  els.pageText.addEventListener('input', renderTextMeta);

  els.btnFloat.addEventListener('click', async () => {
    try {
      const r = await chrome.runtime.sendMessage({ type: 'injectFloat' });
      if (r && r.ok) setStatusKey('floatOk', [], 'ok');
      else setStatusKey('floatFail', [], 'err');
    } catch (e) {
      setStatusKey('error', [String((e && e.message) || e)], 'err');
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.wrSettings) return;
    settings = mergedSettings(changes.wrSettings.newValue);
    setIfChanged(els.inBaseUrl, settings.baseUrl || '');
    setIfChanged(els.inModel, settings.model || '');
    setIfChanged(els.inApiKey, settings.apiKey || '');
    setIfChanged(els.inSystemPrompt, settings.systemPrompt || '');
    els.chkAuto.checked = !!settings.autoAnswer;
    const newLang = settings.uiLang === 'en' ? 'en' : 'zh';
    if (newLang !== uiLang) {
      uiLang = newLang;
      applyUiLang();
    }
    updateAnswerLangBtn();
    syncAppearanceUI();
    applyAppearance();
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== 'wrRegionResult') return;
    if (msg.tabId != null) readTabId = msg.tabId;
    if (msg.title || msg.url) {
      pageTitle = msg.title || pageTitle;
      pageUrl = msg.url || pageUrl;
      renderPageInfo();
    }
    if (!msg.ok) { showRegionError(msg); return; }
    const text = String(msg.text || '').trim();
    if (!text) { setStatusKey('regionNoText', [], 'err'); return; }
    const header = t('imageTextHeader');
    const current = els.pageText.value || '';
    els.pageText.value = (current ? current.replace(/\s+$/, '') + '\n\n' : '') + header + '\n' + text;
    renderTextMeta();
    scrollTextEnd();
    setStatusKey('regionOk', [text.length], 'ok');
    if (settings.autoAnswer) ask(true);
  });

  loadSettings();
})();
