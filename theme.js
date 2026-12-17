/* Shared appearance settings / color helpers (side panel, floating window, toast). */
var WR_APPEARANCE_DEFAULTS = {
  themeColor: '#F5F6F8',
  textColor: '',
  bgAlpha: 100,
  textAlpha: 100,
  edgeAlpha: 100,
  answerToast: false,
  toastPos: 'br',
  toastSeconds: 8,
  toastWidth: 420,
  toastHeight: 280,
  toastOpacity: 92,
  toastBg: '#1F2430',
  autoOcrImages: false,
  ocrLang: 'chi_sim+eng',
  ocrMaxImages: 6
};

var WRTheme = (function () {
  function clamp(v, lo, hi, def) {
    v = Number(v);
    if (!isFinite(v)) v = def;
    return Math.max(lo, Math.min(hi, Math.round(v)));
  }

  function normHex(s, def) {
    s = String(s == null ? '' : s).trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toUpperCase();
    }
    return def;
  }

  function hexToRgb(hex) {
    hex = normHex(hex, '#000000');
    return {
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16)
    };
  }

  function rgbToHex(r, g, b) {
    function h(n) {
      n = Math.max(0, Math.min(255, Math.round(n)));
      var t = n.toString(16).toUpperCase();
      return t.length < 2 ? '0' + t : t;
    }
    return '#' + h(r) + h(g) + h(b);
  }

  function luminance(hex) {
    var c = hexToRgb(hex);
    return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
  }

  /* Mix hex a toward hex b by t (0..1). */
  function mix(a, b, t) {
    var ca = hexToRgb(a);
    var cb = hexToRgb(b);
    return rgbToHex(
      ca.r + (cb.r - ca.r) * t,
      ca.g + (cb.g - ca.g) * t,
      ca.b + (cb.b - ca.b) * t
    );
  }

  function rgba(hex, alphaPct) {
    var c = hexToRgb(hex);
    var a = Math.max(0, Math.min(1, Number(alphaPct) / 100));
    return 'rgba(' + c.r + ', ' + c.g + ', ' + c.b + ', ' + a.toFixed(3) + ')';
  }

  function normalized(settings) {
    var s = Object.assign({}, WR_APPEARANCE_DEFAULTS, settings || {});
    var bg = normHex(s.themeColor, WR_APPEARANCE_DEFAULTS.themeColor);
    var dark = luminance(bg) < 0.5;
    var textAuto = dark ? '#F2F4F8' : '#1F2328';
    var custom = normHex(s.textColor, '');
    return {
      themeColor: bg,
      dark: dark,
      textColor: custom || textAuto,
      textAuto: textAuto,
      textIsAuto: !custom,
      bgAlpha: clamp(s.bgAlpha, 15, 100, 100),
      textAlpha: clamp(s.textAlpha, 20, 100, 100),
      edgeAlpha: clamp(s.edgeAlpha, 0, 100, 100)
    };
  }

  /* Build the CSS custom properties for one appearance state. */
  function cssVars(settings) {
    var n = normalized(settings);
    var bg = n.themeColor;
    var dark = n.dark;
    var text = n.textColor;
    var cardAlpha = Math.min(100, n.bgAlpha + 20);
    var accent = dark ? '#5B8DEF' : '#2563EB';
    var accentHover = dark ? '#7AA6F5' : '#1D4ED8';
    return {
      '--wr-bg': rgba(bg, n.bgAlpha),
      '--wr-card': rgba(bg, cardAlpha),
      '--wr-border': rgba(mix(bg, text, 0.28), n.edgeAlpha),
      '--wr-text': rgba(text, n.textAlpha),
      '--wr-muted': rgba(mix(text, bg, 0.42), n.textAlpha),
      '--wr-input-bg': rgba(mix(bg, dark ? '#FFFFFF' : '#FFFFFF', 0.5), Math.min(100, n.bgAlpha + 25)),
      '--wr-btn-bg': rgba(mix(bg, dark ? '#FFFFFF' : '#000000', 0.06), Math.min(100, n.bgAlpha + 28)),
      '--wr-hover-bg': rgba(mix(bg, dark ? '#FFFFFF' : '#000000', 0.12), Math.min(100, n.bgAlpha + 34)),
      '--wr-accent': accent,
      '--wr-accent-hover': accentHover,
      '--wr-accent-ink': '#FFFFFF',
      '--wr-ok': rgba(dark ? '#86EFAC' : '#15803D', n.textAlpha),
      '--wr-err': rgba(dark ? '#FCA5A5' : '#B91C1C', n.textAlpha),
      '--wr-shadow': 'rgba(0, 0, 0, ' + (dark ? '0.35' : '0.14') + ')',
      '--wr-code-bg': rgba(mix(bg, dark ? '#FFFFFF' : '#000000', 0.10), Math.min(100, n.bgAlpha + 30))
    };
  }

  function applyVars(style, settings) {
    var vars = cssVars(settings);
    Object.keys(vars).forEach(function (k) {
      style.setProperty(k, vars[k]);
    });
    return vars;
  }

  function toastColors(settings) {
    var s = Object.assign({}, WR_APPEARANCE_DEFAULTS, settings || {});
    var bg = normHex(s.toastBg, WR_APPEARANCE_DEFAULTS.toastBg);
    var dark = luminance(bg) < 0.5;
    var text = dark ? '#F2F4F8' : '#1F2328';
    var muted = dark ? '#AEB6C4' : '#5B6472';
    return {
      bg: bg,
      dark: dark,
      text: text,
      muted: muted,
      panel: rgba(bg, clamp(s.toastOpacity, 30, 100, 92)),
      border: rgba(mix(bg, dark ? '#FFFFFF' : '#000000', 0.25), 70)
    };
  }

  return {
    clamp: clamp,
    normHex: normHex,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    luminance: luminance,
    mix: mix,
    rgba: rgba,
    normalized: normalized,
    cssVars: cssVars,
    applyVars: applyVars,
    toastColors: toastColors
  };
})();
