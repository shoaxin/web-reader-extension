/* Offscreen document: local Tesseract OCR for page images. */
(function () {
  'use strict';

  var currentWorker = null;
  var currentLang = '';
  var workerPromise = null;

  function createWrk(lang) {
    function corePath() {
      return chrome.runtime.getURL('vendor/tesseract/tesseract-core-simd-lstm.wasm.js');
    }
    return Tesseract.createWorker(lang, 1, {
      workerPath: chrome.runtime.getURL('vendor/tesseract/worker.min.js'),
      corePath: corePath(),
      langPath: chrome.runtime.getURL('vendor/tesseract/lang'),
      gzip: true,
      workerBlobURL: false,
      logger: function () { }
    });
  }

  async function getWorker(lang) {
    if (currentWorker && currentLang === lang) return currentWorker;
    if (workerPromise && currentLang === lang) return workerPromise;
    if (workerPromise) {
      try { await workerPromise; } catch (e) { }
      workerPromise = null;
    }
    if (currentWorker) {
      try { await currentWorker.terminate(); } catch (e) { }
      currentWorker = null;
      currentLang = '';
    }
    currentLang = lang;
    workerPromise = createWrk(lang);
    try {
      currentWorker = await workerPromise;
      return currentWorker;
    } catch (e) {
      currentWorker = null;
      currentLang = '';
      throw e;
    } finally {
      workerPromise = null;
    }
  }

  async function fetchImageBlob(url) {
    if (/^data:/i.test(url)) {
      const r = await fetch(url);
      if (!r.ok) throw new Error('data fetch failed');
      return await r.blob();
    }
    const r = await fetch(url, { credentials: 'include', cache: 'force-cache' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.blob();
  }

  async function prepareImage(url) {
    const blob = await fetchImageBlob(url);
    let bmp;
    try {
      bmp = await createImageBitmap(blob);
    } catch (e) {
      return blob;
    }
    try {
      if (bmp.width < 24 || bmp.height < 24) throw new Error('too small');
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
      if (scale >= 1) return blob;
      const cw = Math.max(1, Math.round(bmp.width * scale));
      const ch = Math.max(1, Math.round(bmp.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, cw, ch);
      const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      return out || blob;
    } finally {
      if (bmp && bmp.close) { try { bmp.close(); } catch (e) { } }
    }
  }

  function cleanText(s) {
    return String(s || '')
      .replace(/\r/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  async function runOcr(msg) {
    if (typeof Tesseract === 'undefined' || !Tesseract.createWorker) {
      return { ok: false, code: 'ocr_unsupported' };
    }
    const lang = String(msg.lang || 'chi_sim+eng');
    const maxChars = Math.max(500, Math.min(20000, Number(msg.maxChars) || 6000));
    const images = Array.isArray(msg.images) ? msg.images : [];
    let worker;
    try {
      worker = await getWorker(lang);
    } catch (e) {
      return { ok: false, code: 'error', error: 'OCR engine failed to load: ' + String((e && e.message) || e) };
    }
    const items = [];
    let failed = 0;
    let total = 0;
    for (const url of images) {
      if (total >= maxChars) break;
      try {
        const blob = await prepareImage(url);
        const { data } = await worker.recognize(blob);
        let text = cleanText(data && data.text);
        if (!text) continue;
        if (total + text.length > maxChars) text = text.slice(0, Math.max(0, maxChars - total));
        if (text) {
          items.push({ text: text });
          total += text.length;
        }
      } catch (e) {
        failed++;
      }
    }
    return {
      ok: true,
      items: items,
      failed: failed,
      text: items.map((i) => i.text).join('\n\n'),
      lang: lang
    };
  }

  async function runOcrRegion(msg) {
    if (typeof Tesseract === 'undefined' || !Tesseract.createWorker) {
      return { ok: false, code: 'ocr_unsupported' };
    }
    const lang = String(msg.lang || 'chi_sim+eng');
    const maxChars = Math.max(500, Math.min(20000, Number(msg.maxChars) || 12000));
    const rect = msg.rect || {};
    const vw = Number(msg.vw) || 0;
    const vh = Number(msg.vh) || 0;
    let worker;
    try {
      worker = await getWorker(lang);
    } catch (e) {
      return { ok: false, code: 'error', error: 'OCR engine failed to load: ' + String((e && e.message) || e) };
    }
    try {
      const blob = await fetchImageBlob(msg.image || '');
      let bmp;
      try {
        bmp = await createImageBitmap(blob);
      } catch (e) {
        return { ok: false, code: 'error', error: 'screenshot decode failed' };
      }
      try {
        const scaleX = vw > 0 ? bmp.width / vw : 1;
        const scaleY = vh > 0 ? bmp.height / vh : 1;
        const sx = Math.max(0, Math.min(bmp.width - 1, Math.round(Number(rect.x) * scaleX)));
        const sy = Math.max(0, Math.min(bmp.height - 1, Math.round(Number(rect.y) * scaleY)));
        const sw = Math.max(1, Math.min(bmp.width - sx, Math.round(Number(rect.w) * scaleX)));
        const sh = Math.max(1, Math.min(bmp.height - sy, Math.round(Number(rect.h) * scaleY)));
        const factor = Math.max(1, Math.min(2, 1600 / Math.max(sw, sh)));
        const cw = Math.max(1, Math.round(sw * factor));
        const ch = Math.max(1, Math.round(sh * factor));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, cw, ch);
        const out = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        const { data } = await worker.recognize(out || blob);
        let text = cleanText(data && data.text);
        if (text.length > maxChars) text = text.slice(0, maxChars);
        return { ok: true, text: text, chars: text.length, lang: lang };
      } finally {
        if (bmp && bmp.close) { try { bmp.close(); } catch (e) { } }
      }
    } catch (e) {
      return { ok: false, code: 'error', error: String((e && e.message) || e) };
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'wrOcrRun') {
      runOcr(msg).then(sendResponse).catch((e) => {
        sendResponse({ ok: false, code: 'error', error: String((e && e.message) || e) });
      });
      return true;
    }
    if (msg.type === 'wrOcrRegion') {
      runOcrRegion(msg).then(sendResponse).catch((e) => {
        sendResponse({ ok: false, code: 'error', error: String((e && e.message) || e) });
      });
      return true;
    }
  });
})();
