const fs = require('fs');
const path = require('path');

// Register bundled bold fonts so text renders identically on Windows & Ubuntu GitHub Actions
try {
  const { GlobalFonts } = require('@napi-rs/canvas');
  const fontsDir = path.join(__dirname, '..', '..', 'public', 'fonts');
  const boldPath = path.join(fontsDir, 'Roboto-Bold.ttf');
  const blackPath = path.join(fontsDir, 'Roboto-Black.ttf');
  if (fs.existsSync(blackPath)) GlobalFonts.registerFromPath(blackPath, 'RobotoBlack');
  if (fs.existsSync(boldPath)) GlobalFonts.registerFromPath(boldPath, 'RobotoBold');
} catch (_) {}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

function similarity(a, b) {
  if (!a || !b) return 0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

function rgbToHsl(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d > 1e-6) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  return { h: (h + 360) % 360, s, l };
}

function hslToRgb(h, s, l) {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hn < 60) { r1 = c; g1 = x; b1 = 0; }
  else if (hn < 120) { r1 = x; g1 = c; b1 = 0; }
  else if (hn < 180) { r1 = 0; g1 = c; b1 = x; }
  else if (hn < 240) { r1 = 0; g1 = x; b1 = c; }
  else if (hn < 300) { r1 = x; g1 = 0; b1 = c; }
  else { r1 = c; g1 = 0; b1 = x; }
  return [
    Math.max(0, Math.min(255, Math.round((r1 + m) * 255))),
    Math.max(0, Math.min(255, Math.round((g1 + m) * 255))),
    Math.max(0, Math.min(255, Math.round((b1 + m) * 255)))
  ];
}

function hueDistance(h1, h2) {
  const diff = Math.abs(((h1 % 360) + 360) % 360 - ((h2 % 360) + 360) % 360);
  return Math.min(diff, 360 - diff);
}

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Resolves the signature brand accent color (HSL + hex) for any destination page.
 * Defaults Cult Information -> Electric Lime (#CCFF00), Clubbing Cult -> Neon Green (#39FF14),
 * Movie Series 365 -> Cinematic Gold (#FFB703), Dainik News 24 -> Broadcast Red (#FF1E2D), GTA 6 -> Vice Magenta (#F72585).
 */
function resolveThemeAccent(page = {}, explicitAccentHex = null) {
  const THEME_PALETTE = {
    video_essay: { hex: '#CCFF00', label: 'Cult Electric Lime' },
    clubbing: { hex: '#39FF14', label: 'Clubbing Cult Neon Green' },
    movies: { hex: '#FFB703', label: 'Cinematic Gold' },
    news_broadcast: { hex: '#FF1E2D', label: 'Broadcast Crimson' },
    gta6: { hex: '#F72585', label: 'Vice City Magenta' },
    cherry: { hex: '#FF3366', label: 'Cherry Rose' }
  };

  let theme = 'video_essay';
  try {
    const { resolvePageTheme } = require('../utils/ffmpegHelper');
    if (typeof resolvePageTheme === 'function') {
      theme = resolvePageTheme(page);
    }
  } catch (_) {}

  const customHex = explicitAccentHex || page.accent_color || page.theme_color || null;
  const chosenHex = (customHex && hexToRgb(customHex))
    ? (customHex.startsWith('#') ? customHex.toUpperCase() : `#${customHex.toUpperCase()}`)
    : (THEME_PALETTE[theme]?.hex || '#CCFF00');

  const rgb = hexToRgb(chosenHex) || [204, 255, 0];
  const hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);

  return {
    theme,
    hex: chosenHex,
    label: THEME_PALETTE[theme]?.label || 'Custom Brand Accent',
    r: rgb[0],
    g: rgb[1],
    b: rgb[2],
    h: hsl.h,
    s: Math.max(0.88, hsl.s),
    l: hsl.l
  };
}

/**
 * Analyzes saturated pixels inside a region to find a dominant single-hue editorial accent color.
 */
function findDominantHueInRegion(data, W, H, x0, y0, x1, y1) {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(W, Math.ceil(x1));
  const ry1 = Math.min(H, Math.ceil(y1));
  const totalPx = Math.max(1, (rx1 - rx0) * (ry1 - ry0));

  const bins = new Float64Array(36); // 10-degree bins
  let satPx = 0;

  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const p = (y * W + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      const luma = r * 0.299 + g * 0.587 + b * 0.114;
      if (chroma < 34 || luma < 32) continue;
      const hsl = rgbToHsl(r, g, b);
      if (hsl.s < 0.24) continue;
      satPx++;
      const bin = Math.floor(hsl.h / 10) % 36;
      bins[bin] += hsl.s * (chroma / 255);
    }
  }

  if (satPx < 40) return { found: false, satRatio: 0, dominance: 0 };

  // Find peak 3-bin (30-degree) window for circular hue smoothness
  let bestBin = 0;
  let bestWeight = 0;
  let totalWeight = 0;
  for (let i = 0; i < 36; i++) totalWeight += bins[i];

  for (let i = 0; i < 36; i++) {
    const w = bins[(i + 35) % 36] + bins[i] + bins[(i + 1) % 36];
    if (w > bestWeight) {
      bestWeight = w;
      bestBin = i;
    }
  }

  // Compute circular mean hue around peak (+/- 45 deg)
  const peakHue = bestBin * 10 + 5;
  let sinSum = 0, cosSum = 0, clusterPx = 0, clusterWeight = 0;
  for (let i = 0; i < 36; i++) {
    const binHue = i * 10 + 5;
    if (hueDistance(binHue, peakHue) <= 45) {
      const rad = (binHue * Math.PI) / 180;
      sinSum += Math.sin(rad) * bins[i];
      cosSum += Math.cos(rad) * bins[i];
      clusterWeight += bins[i];
    }
  }

  const meanHue = ((Math.atan2(sinSum, cosSum) * 180) / Math.PI + 360) % 360;
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const p = (y * W + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma < 30) continue;
      const hsl = rgbToHsl(r, g, b);
      if (hsl.s >= 0.22 && hueDistance(hsl.h, meanHue) <= 46) clusterPx++;
    }
  }

  return {
    found: true,
    hue: meanHue,
    clusterPx,
    satPx,
    satRatio: clusterPx / totalPx,
    dominance: totalWeight > 0 ? clusterWeight / totalWeight : 0
  };
}

/**
 * Remaps all pixels matching sourceHue inside [x0..x1, y0..y1] into targetAccent's hue/saturation
 * while preserving original typography shading, glossy/icy internal texture, and smooth anti-aliased edges.
 */
function remapHueInBox(data, W, H, x0, y0, x1, y1, sourceHue, targetAccent, hueTolerance = 52) {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(W, Math.ceil(x1));
  const ry1 = Math.min(H, Math.ceil(y1));
  let recoloredPx = 0;

  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const p = (y * W + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      if (chroma < 10) continue;

      const hsl = rgbToHsl(r, g, b);
      if (hsl.s < 0.08) continue;

      const dist = hueDistance(hsl.h, sourceHue);
      if (dist > hueTolerance) continue;

      // Smooth feathering near hue boundary so anti-aliased fringes blend with zero halo
      const hueBlend = dist <= hueTolerance * 0.72
        ? 1.0
        : Math.max(0, 1 - (dist - hueTolerance * 0.72) / (hueTolerance * 0.28));

      // Preserve original shading/texture depth while matching target accent's luminous punch
      const newH = targetAccent.h;
      const boostedSat = Math.min(1.0, Math.max(hsl.s, hsl.s * 0.35 + targetAccent.s * 0.65));
      const newS = hsl.s * (1 - hueBlend) + boostedSat * hueBlend;

      // Subtle lightness calibration: maps mid-tone competitor blues/oranges cleanly onto vibrant Electric Lime / theme lightness
      let newL = hsl.l;
      if (hsl.l >= 0.20 && hsl.l <= 0.78) {
        const lShift = (targetAccent.l - 0.50) * 0.45;
        newL = Math.max(0.14, Math.min(0.84, hsl.l * 0.96 + lShift));
      }

      const [nr, ng, nb] = hslToRgb(newH, newS, newL);
      data[p] = Math.round(r * (1 - hueBlend) + nr * hueBlend);
      data[p + 1] = Math.round(g * (1 - hueBlend) + ng * hueBlend);
      data[p + 2] = Math.round(b * (1 - hueBlend) + nb * hueBlend);
      recoloredPx++;
    }
  }
  return recoloredPx;
}

const HEADLINE_STOP_WORDS = new Set([
  'THE', 'A', 'AN', 'IN', 'ON', 'AT', 'TO', 'FOR', 'OF', 'BY', 'WITH', 'FROM',
  'IS', 'ARE', 'WAS', 'WERE', 'BE', 'BEEN', 'BEING', 'THIS', 'THAT', 'THESE', 'THOSE',
  'IT', 'ITS', 'AS', 'OR', 'AND', 'BUT', 'IF', 'SO', 'WE', 'YOU', 'YOUR', 'OUR', 'MY',
  'HE', 'SHE', 'THEY', 'THEIR', 'HIS', 'HER', 'CAN', 'COULD', 'WILL', 'WOULD', 'SHOULD',
  'NOW', 'JUST', 'OVER', 'INTO', 'AFTER', 'BEFORE', 'ABOUT', 'HOW', 'WHAT', 'WHEN',
  'WHERE', 'WHY', 'WHO', 'SAYS', 'SAID', 'HERE', 'HERES', 'DONT', 'CANT', 'WONT', 'THATS',
  'LAST', 'NEXT', 'MORE', 'MOST', 'VERY', 'ALL', 'SOME', 'ANY', 'HAS', 'HAVE', 'HAD',
  'DO', 'DOES', 'DID', 'MAKE', 'MADE', 'GET', 'GOT', 'TURN', 'CHARGE', 'CREATE', 'LEARN',
  'HAPPENED', 'ENTIRE', 'FULLY', 'SIMPLE', 'GOES', 'SWIPE', 'STEAL', 'PROMPTS', 'WEVE', 'YOURE'
]);

const HEADLINE_POWER_WORDS = new Set([
  'AI', 'AGI', 'CLAUDE', 'OPENAI', 'GPT', 'GEMINI', 'OPUS', 'SONNET', 'ELON', 'MUSK', 'NVIDIA', 'TESLA',
  'APPLE', 'GOOGLE', 'META', 'AMAZON', 'MICROSOFT', 'GROK', 'DEEPSEEK', 'LLAMA', 'SORA', 'ANTHROPIC',
  'AGENTS', 'AGENT', 'ROBOT', 'ROBOTS', 'SINGULARITY', 'VIRAL', 'SECRET', 'INSANE', 'UNRELEASED',
  'MILLION', 'BILLION', 'TRILLION', 'FUTURE', 'BANNED', 'SHOCKING', 'FREE', 'DEAD',
  'NEW', 'FIRST', 'ZERO', 'REAL', 'REPLACED', 'DESIGNED', 'FURNISHED', 'VIDEO', 'EDITING',
  'FLOOR', 'PLAN', 'HOME', 'DAYS', 'HOURS', 'YEARS', 'SECONDS', 'MINUTES', 'ROCKET',
  'ENGINE', 'ENGINEERS', 'DESIGNERS', 'INTERIOR', 'MATH', 'QUESTION', 'ROASTING', 'TESTERS',
  'BREAKING', 'SHOCKS', 'WARNS', 'LEAKED', 'LAUNCHED', 'REVEALED', 'REPLACES', 'EXPOSED',
  'CRYPTO', 'BITCOIN', 'STOCKS', 'MONEY', 'WEALTH', 'RICH', 'MILLIONAIRE', 'TECH', 'ANIME', 'CODING'
]);

/**
 * Selects the highest-impact 28%–38% keywords from an all-white editorial headline (e.g. @evolving.ai)
 * so they can be cleanly tinted into our destination page's theme color (#CCFF00, #FFB703, etc.).
 */
function selectEditorialPowerWords(words) {
  if (!Array.isArray(words) || words.length < 3) return [];

  const scored = words.map((w, idx) => {
    const raw = String(w.text || '').toUpperCase().trim();
    const clean = raw.replace(/[^A-Z0-9$%]/g, '');
    const alpha = raw.replace(/[^A-Z]/g, '');
    let score = 0;

    if (!clean || HEADLINE_STOP_WORDS.has(alpha)) {
      score = 0;
    } else if (/[$€£₹%]|\d/.test(clean)) {
      // Currency ($2,000), numbers (7, 3D, 100%, 4)
      score = 6;
    } else if (HEADLINE_POWER_WORDS.has(alpha)) {
      score = 5;
    } else if (alpha.includes('*')) {
      score = 4;
    } else if (alpha.length >= 8) {
      score = 3;
    } else if (alpha.length >= 5) {
      score = 2;
    } else if (alpha.length >= 3) {
      score = 1;
    }

    return { ...w, idx, clean, alpha, score };
  });

  // Boost adjacent pairs of strong words (e.g. "ELON MUSK", "3D HOME", "AI AGENTS", "VIDEO EDITING", "7 DAYS")
  for (let i = 0; i < scored.length - 1; i++) {
    if (scored[i].score >= 4 && scored[i + 1].score >= 2) {
      scored[i].score += 1;
      scored[i + 1].score += 1;
    }
  }

  const targetCount = Math.max(2, Math.min(5, Math.round(words.length * 0.30)));
  const ranked = [...scored]
    .filter(w => w.score >= 2)
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx));

  // Avoid highlighting 4+ consecutive words (keeps punchy editorial rhythm like "ELON MUSK ... SINGULARITY ... 7 DAYS")
  const pickedIdx = new Set();
  const selected = [];
  for (const cand of ranked) {
    if (selected.length >= targetCount) break;
    // Check if adding cand.idx creates a run > 2 consecutive highlighted words
    let runLen = 1;
    for (let k = cand.idx - 1; pickedIdx.has(k); k--) runLen++;
    for (let k = cand.idx + 1; pickedIdx.has(k); k++) runLen++;
    if (runLen > 2) continue;
    pickedIdx.add(cand.idx);
    selected.push(cand);
  }

  return selected.sort((a, b) => a.idx - b.idx);
}

/**
 * Tints crisp neutral white typography pixels inside a word bounding box into targetAccent
 * using proportional luminance multiplication: preserves 100% of original anti-aliased strokes & black backdrop!
 */
function tintWhiteWordInBox(data, W, H, bbox, themeAccent, pad = 3) {
  const rx0 = Math.max(0, Math.floor(bbox.x0 - pad));
  const ry0 = Math.max(0, Math.floor(bbox.y0 - pad));
  const rx1 = Math.min(W, Math.ceil(bbox.x1 + pad));
  const ry1 = Math.min(H, Math.ceil(bbox.y1 + pad));
  let tintedPx = 0;

  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const p = (y * W + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      const chroma = maxCh - minCh;
      const luma = r * 0.299 + g * 0.587 + b * 0.114;

      // Only tint neutral bright/anti-aliased white text pixels on dark backdrop
      if (luma < 26 || chroma > 48) continue;

      const factor = Math.min(1.0, (luma / 255) * 1.04);
      data[p] = Math.min(255, Math.round(factor * themeAccent.r));
      data[p + 1] = Math.min(255, Math.round(factor * themeAccent.g));
      data[p + 2] = Math.min(255, Math.round(factor * themeAccent.b));
      tintedPx++;
    }
  }
  return tintedPx;
}

/**
 * Detects & highlights power words inside an all-white editorial headline region (e.g. @evolving.ai)
 * into our destination page's signature theme color while preserving exact font typography & anti-aliasing.
 */
async function tintAllWhiteHeadlineRegion(data, img, W, H, hy0, hy1, worker, themeAccent) {
  if (!worker || (hy1 - hy0) < 60) return { recolored: false };

  // Verify dark editorial backdrop (median dark pixels in region >= 35%) so we never tint white clouds/shirts in bright photos
  let darkPx = 0, samplePx = 0;
  for (let y = hy0; y < hy1; y += 3) {
    for (let x = 0; x < W; x += 3) {
      const p = (y * W + x) * 4;
      const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
      if (luma < 55) darkPx++;
      samplePx++;
    }
  }
  if (samplePx === 0 || (darkPx / samplePx) < 0.35) return { recolored: false };

  const { createCanvas } = require('@napi-rs/canvas');
  const sh = hy1 - hy0;
  const c = createCanvas(W, sh);
  const cctx = c.getContext('2d');
  cctx.drawImage(img, 0, hy0, W, sh, 0, 0, W, sh);

  // High-contrast dark-ink-on-white-paper binarization for crisp white headlines on dark backdrop
  const binObj = cctx.getImageData(0, 0, W, sh);
  const bd = binObj.data;
  for (let i = 0; i < bd.length; i += 4) {
    const luma = bd[i] * 0.299 + bd[i + 1] * 0.587 + bd[i + 2] * 0.114;
    const v = luma >= 145 ? 0 : 255;
    bd[i] = v; bd[i + 1] = v; bd[i + 2] = v; bd[i + 3] = 255;
  }
  cctx.putImageData(binObj, 0, 0);

  let rawWords = [];
  try {
    const res = await worker.recognize(c.toBuffer('image/png'), {}, { blocks: true });
    rawWords = extractWordsFromTesseract(res.data);
  } catch (_) {
    return { recolored: false };
  }

  const minHeadlineH = Math.max(22, Math.round(H * 0.020));
  const maxHeadlineH = Math.round(H * 0.16);
  const candidates = rawWords
    .map(w => ({
      text: String(w.text || '').trim(),
      clean: String(w.text || '').replace(/[^a-z0-9$%*]/gi, ''),
      confidence: w.confidence || 0,
      bbox: {
        x0: w.bbox.x0,
        y0: hy0 + w.bbox.y0,
        x1: w.bbox.x1,
        y1: hy0 + w.bbox.y1
      }
    }))
    .filter(w => {
      const bh = w.bbox.y1 - w.bbox.y0;
      const bw = w.bbox.x1 - w.bbox.x0;
      return w.clean.length >= 1 && bh >= minHeadlineH && bh <= maxHeadlineH && bw >= 12 && w.confidence >= 42;
    });

  if (candidates.length < 3) return { recolored: false };

  // Filter out tiny footer CTA lines (e.g. "SWIPE FOR MORE", "STEAL THE 10 PROMPTS ->") by comparing against headline height
  const heights = candidates.map(w => w.bbox.y1 - w.bbox.y0).sort((a, b) => b - a);
  const topQuartileH = heights[Math.floor(heights.length * 0.25)] || heights[0];
  const headlineWords = candidates.filter(w => (w.bbox.y1 - w.bbox.y0) >= topQuartileH * 0.60);

  if (headlineWords.length < 3) return { recolored: false };

  const selected = selectEditorialPowerWords(headlineWords);
  if (selected.length === 0) return { recolored: false };

  let totalTinted = 0;
  for (const sw of selected) {
    totalTinted += tintWhiteWordInBox(data, W, H, sw.bbox, themeAccent, 3);
  }

  if (totalTinted >= 120) {
    const blockY0 = Math.max(hy0, Math.min(...headlineWords.map(w => w.bbox.y0)) - 8);
    const blockY1 = Math.min(H, Math.max(...headlineWords.map(w => w.bbox.y1)) + 8);
    return {
      recolored: true,
      mode: 'all_white_keyword_highlight',
      sourceHue: null,
      targetHex: themeAccent.hex,
      recoloredPx: totalTinted,
      blockY0,
      blockY1,
      words: selected.map(w => w.text)
    };
  }
  return { recolored: false };
}

/**
 * Universally detects & recolors editorial headline highlight words (e.g. @technology blue, @pubity gold,
 * @wealth green, @raptv orange) OR smartly highlights power words in all-white headlines (e.g. @evolving.ai)
 * into our destination page's signature theme color (e.g. Cult Electric Lime #CCFF00).
 * Safe on ALL posts: never alters upper photographs, product logos, tweets, or normal photos.
 */
async function recolorEditorialHeadlineTheme(ctx, img, W, H, options = {}) {
  const {
    dividerInfo = null,
    headlineAnchorY = null,
    worker = null,
    themeAccent = resolveThemeAccent(options.page || {}, options.accentHex || null)
  } = options;

  const imgObj = ctx.getImageData(0, 0, W, H);
  const data = imgObj.data;

  // MODE 1: Known editorial headline top boundary (either a horizontal divider bar ──── BRAND ────
  // OR a centered brand wordmark sitting directly above the lower headline block, e.g. Outro slides!)
  const anchorY = (dividerInfo && dividerInfo.found)
    ? Math.round(dividerInfo.lineY + 12)
    : (typeof headlineAnchorY === 'number' && headlineAnchorY > H * 0.35 && headlineAnchorY < H * 0.88)
      ? Math.round(headlineAnchorY + 8)
      : null;

  if (anchorY !== null) {
    const hy0 = Math.min(H - 30, anchorY);
    const hy1 = H;
    if (hy1 - hy0 >= 60) {
      const dom = findDominantHueInRegion(data, W, H, 0, hy0, W, hy1);
      if (
        dom.found &&
        dom.satRatio >= 0.006 &&
        dom.dominance >= 0.55 &&
        hueDistance(dom.hue, themeAccent.h) >= 18
      ) {
        const px = remapHueInBox(data, W, H, 0, hy0, W, hy1, dom.hue, themeAccent, 54);
        if (px >= 120) {
          ctx.putImageData(imgObj, 0, 0);
          return {
            recolored: true,
            mode: (dividerInfo && dividerInfo.found) ? 'divider_headline_band' : 'centered_brand_headline_band',
            sourceHue: Math.round(dom.hue),
            targetHex: themeAccent.hex,
            recoloredPx: px
          };
        }
      }

      // MODE 1B: All-White Editorial Headline below divider bar (e.g. @evolving.ai) -> Smart keyword highlighting!
      if (!dom.found || dom.satRatio < 0.006) {
        const whiteRes = await tintAllWhiteHeadlineRegion(data, img, W, H, hy0, hy1, worker, themeAccent);
        if (whiteRes.recolored) {
          ctx.putImageData(imgObj, 0, 0);
          return whiteRes;
        }
      }
    }
    return { recolored: false, mode: 'anchored_headline_band' };
  }

  // MODE 2: Universal Non-Divider Editorial Slide / Single Image Post (works even with ZERO source handle!)
  // Uses inverted bright-text binarization so Tesseract reads 100% of bold white+colored headlines cleanly.
  if (!worker) return { recolored: false, mode: 'none' };

  const { createCanvas } = require('@napi-rs/canvas');
  const candidateBands = [
    { name: 'bottom_headline', sy: Math.round(H * 0.50), sh: Math.round(H * 0.50) },
    { name: 'top_headline', sy: 0, sh: Math.round(H * 0.36) }
  ];

  const minWordH = Math.max(36, Math.round(H * 0.032));
  const maxWordH = Math.round(H * 0.16);
  let totalRecoloredPx = 0;
  let lastSourceHue = null;
  let matchedWords = [];
  let minBlockY0 = H;
  let maxBlockY1 = 0;

  for (const band of candidateBands) {
    if (band.sh < 80) continue;

    // Fast pre-check: skip band immediately if there aren't enough saturated pixels to hold colored headline words
    const bandDom = findDominantHueInRegion(data, W, H, 0, band.sy, W, band.sy + band.sh);
    if (!bandDom.found || bandDom.satRatio < 0.005) continue;

    // Prepare high-contrast dark-ink-on-white-paper buffer for bright headlines on dark backdrops
    const c = createCanvas(W, band.sh);
    const cctx = c.getContext('2d');
    cctx.drawImage(img, 0, band.sy, W, band.sh, 0, 0, W, band.sh);
    const binObj = cctx.getImageData(0, 0, W, band.sh);
    const bd = binObj.data;
    for (let i = 0; i < bd.length; i += 4) {
      const maxCh = Math.max(bd[i], bd[i + 1], bd[i + 2]);
      const v = maxCh >= 135 ? 0 : 255;
      bd[i] = v; bd[i + 1] = v; bd[i + 2] = v; bd[i + 3] = 255;
    }
    cctx.putImageData(binObj, 0, 0);

    let words = [];
    try {
      const res = await worker.recognize(c.toBuffer('image/png'), {}, { blocks: true });
      words = extractWordsFromTesseract(res.data);
    } catch (_) {
      continue;
    }

    // Keep only crisp, high-confidence bold editorial headline words (rejects photo noise & tiny tweet text)
    const bigWords = words
      .map(w => ({
        text: String(w.text || '').trim(),
        clean: String(w.text || '').replace(/[^a-z0-9]/gi, ''),
        confidence: w.confidence || 0,
        bbox: {
          x0: w.bbox.x0,
          y0: band.sy + w.bbox.y0,
          x1: w.bbox.x1,
          y1: band.sy + w.bbox.y1
        }
      }))
      .filter(w => {
        const bh = w.bbox.y1 - w.bbox.y0;
        const bw = w.bbox.x1 - w.bbox.x0;
        const isAlphaWord = w.clean.length >= 2 && /[a-z]/i.test(w.clean);
        const isBigDigit = /^\d{1,4}$/.test(w.clean) && bh >= minWordH;
        return (isAlphaWord || isBigDigit) && bh >= minWordH && bh <= maxWordH && bw >= 18 && w.confidence >= 55;
      });

    if (bigWords.length < 3) continue;

    // Classify each large headline word as Neutral (white/light) vs Colored Highlight
    let neutralWords = [];
    const coloredWords = [];

    for (const w of bigWords) {
      const { x0, y0, x1, y1 } = w.bbox;
      let brightPx = 0, satBrightPx = 0;
      const wordDom = findDominantHueInRegion(data, W, H, x0, y0, x1, y1);

      for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) {
        for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
          const p = (y * W + x) * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const maxCh = Math.max(r, g, b);
          if (maxCh < 115) continue;
          brightPx++;
          const chroma = maxCh - Math.min(r, g, b);
          const hsl = rgbToHsl(r, g, b);
          if (chroma >= 40 && hsl.s >= 0.30) satBrightPx++;
        }
      }

      if (brightPx < 40) continue;
      const coloredRatio = satBrightPx / brightPx;
      if (coloredRatio < 0.12) {
        neutralWords.push(w);
      } else if (coloredRatio >= 0.30 && wordDom.found && wordDom.dominance >= 0.65) {
        coloredWords.push({ ...w, hue: wordDom.hue, coloredRatio });
      }
    }

    // Editorial two-tone signature guard: MUST have >= 2 neutral headline words AND >= 1 vivid colored highlight word
    if (neutralWords.length < 2 || coloredWords.length < 1) continue;

    // Consensus highlight hue across all colored headline words
    const primaryHue = coloredWords[0].hue;
    const consistentColored = coloredWords.filter(w => hueDistance(w.hue, primaryHue) <= 45);
    if (consistentColored.length === 0) continue;
    if (hueDistance(primaryHue, themeAccent.h) < 18) continue;

    // Remap the consensus hue cleanly across the exact Y-span of the confirmed headline block
    // (captures every single colored word, digit, and anti-aliased edge while staying strictly inside the headline block!)
    const allHeadlineWords = [...neutralWords, ...consistentColored];
    const blockY0 = Math.max(band.sy, Math.min(...allHeadlineWords.map(w => w.bbox.y0)) - 8);
    const blockY1 = Math.min(H, Math.max(...allHeadlineWords.map(w => w.bbox.y1)) + 8);
    const blockDom = findDominantHueInRegion(data, W, H, 0, blockY0, W, blockY1);

    if (blockDom.found && blockDom.dominance >= 0.55) {
      const px = remapHueInBox(data, W, H, 0, blockY0, W, blockY1, primaryHue, themeAccent, 54);
      if (px >= 120) {
        totalRecoloredPx += px;
        lastSourceHue = Math.round(primaryHue);
        matchedWords.push(...consistentColored.map(w => w.text));
        minBlockY0 = Math.min(minBlockY0, blockY0);
        maxBlockY1 = Math.max(maxBlockY1, blockY1);
      }
    }
  }

  if (totalRecoloredPx >= 120) {
    ctx.putImageData(imgObj, 0, 0);
    return {
      recolored: true,
      mode: 'ocr_headline_block',
      sourceHue: lastSourceHue,
      targetHex: themeAccent.hex,
      recoloredPx: totalRecoloredPx,
      blockY0: minBlockY0 < H ? minBlockY0 : Math.round(H * 0.62),
      blockY1: maxBlockY1 > 0 ? maxBlockY1 : H,
      words: matchedWords
    };
  }

  // MODE 2B: Universal Blind All-White Editorial Headline (no divider bar & no competitor highlight color, e.g. white text on dark news card)
  const bottomY0 = Math.round(H * 0.64);
  const bottomDom = findDominantHueInRegion(data, W, H, 0, bottomY0, W, H);
  if (!bottomDom.found || bottomDom.satRatio < 0.015) {
    const blindWhite = await tintAllWhiteHeadlineRegion(data, img, W, H, bottomY0, H, worker, themeAccent);
    if (blindWhite.recolored && Array.isArray(blindWhite.words) && blindWhite.words.length >= 2) {
      ctx.putImageData(imgObj, 0, 0);
      return { ...blindWhite, mode: 'blind_all_white_keyword_highlight' };
    }
  }

  return { recolored: false, mode: 'none' };
}

/**
 * Extracts word-level bounding boxes from a tesseract.js recognition result (v5–v7 compatible).
 */
function extractWordsFromTesseract(data) {
  const out = [];
  if (!data) return out;
  if (Array.isArray(data.words) && data.words.length > 0) {
    for (const w of data.words) {
      if (w && w.text && w.bbox) out.push({ text: w.text, confidence: w.confidence || 0, bbox: w.bbox });
    }
    return out;
  }
  if (Array.isArray(data.blocks)) {
    for (const block of data.blocks) {
      for (const para of block.paragraphs || []) {
        for (const line of para.lines || []) {
          for (const w of line.words || []) {
            if (w && w.text && w.bbox) {
              out.push({ text: w.text, confidence: w.confidence || 0, bbox: w.bbox });
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * Matches OCR words (single word or adjacent multi-word sequence on same line) against a source competitor handle.
 * Works for ANY Instagram handle (e.g. "technology", "pubity", "wealth", "the_ai_focus", "raptv").
 */
function matchCompetitorHandleWords(words, sourceUsername, extraCompetitorTerms = []) {
  if (!Array.isArray(words) || words.length === 0) return [];
  const rawHandle = (sourceUsername || '').toLowerCase().replace(/^@+/, '').trim();
  const compactHandle = rawHandle.replace(/[^a-z0-9]/g, '');
  const splitTokens = rawHandle.split(/[._-]+/).filter(t => t.length >= 3);

  const targets = new Set();
  if (compactHandle.length >= 3) targets.add(compactHandle);
  for (const extra of extraCompetitorTerms) {
    const cleanExtra = String(extra || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanExtra.length >= 3) targets.add(cleanExtra);
  }
  if (targets.size === 0) return [];

  const matches = [];

  // 1. Single-word match (handles "@technology", "TECHNOLOGY", "TECHNOLOGY.", fuzzy OCR variants)
  for (const w of words) {
    const cleanW = String(w.text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanW.length < 3) continue;

    let bestSim = 0;
    for (const t of targets) {
      if (cleanW === t) {
        bestSim = 1.0;
        break;
      }
      if (cleanW.length >= 5 && t.length >= 5 && (cleanW.includes(t) || t.includes(cleanW))) {
        bestSim = Math.max(bestSim, 0.90);
      } else {
        bestSim = Math.max(bestSim, similarity(cleanW, t));
      }
    }

    // Require strong similarity (prevents accidentally matching unrelated headline words)
    const minThreshold = compactHandle.length <= 5 ? 0.80 : 0.68;
    if (bestSim >= minThreshold) {
      matches.push({
        text: w.text,
        score: bestSim,
        bbox: { ...w.bbox }
      });
    }
  }

  // 2. Multi-word adjacent match on the same line (e.g. handle "evolving_ai" rendered as "EVOLVING AI")
  if (splitTokens.length >= 2 || compactHandle.length >= 6) {
    for (let i = 0; i < words.length - 1; i++) {
      const w1 = words[i];
      const w2 = words[i + 1];
      const h1 = Math.max(1, w1.bbox.y1 - w1.bbox.y0);
      const sameLine = Math.abs(w1.bbox.y0 - w2.bbox.y0) <= h1 * 0.85;
      const horizontalGap = w2.bbox.x0 - w1.bbox.x1;
      if (sameLine && horizontalGap >= -8 && horizontalGap <= h1 * 2.5) {
        const joined = (String(w1.text) + String(w2.text)).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (joined.length >= 4) {
          for (const t of targets) {
            const sim = similarity(joined, t);
            if (sim >= 0.78) {
              matches.push({
                text: `${w1.text} ${w2.text}`,
                score: sim,
                bbox: {
                  x0: Math.min(w1.bbox.x0, w2.bbox.x0),
                  y0: Math.min(w1.bbox.y0, w2.bbox.y0),
                  x1: Math.max(w1.bbox.x1, w2.bbox.x1),
                  y1: Math.max(w1.bbox.y1, w2.bbox.y1)
                }
              });
            }
          }
        }
      }
    }
  }

  return matches;
}

/**
 * Detects whether a centered competitor wordmark is flanked by a thin horizontal divider bar
 * (classic @technology / @pubity / @wealth cover slide style: ──── TECHNOLOGY ────).
 */
function detectDividerBarAroundBox(imgData, width, height, box) {
  const cx = (box.x0 + box.x1) / 2;
  const cy = Math.round((box.y0 + box.y1) / 2);
  const boxH = Math.max(8, box.y1 - box.y0);

  // Divider bar only applies to horizontally centered wordmarks in the middle/lower zone
  if (cx < width * 0.30 || cx > width * 0.70 || cy < height * 0.30 || cy > height * 0.86) {
    return { found: false };
  }

  const getBright = (x, y) => {
    const ix = Math.max(0, Math.min(width - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(height - 1, Math.round(y)));
    const p = (iy * width + ix) * 4;
    return imgData[p] * 0.299 + imgData[p + 1] * 0.587 + imgData[p + 2] * 0.114;
  };

  // Search +/- 8px vertically around cy for a crisp thin horizontal bright/grey line flanking left & right of box
  let bestLineY = cy;
  let bestLeftLen = 0;
  let bestRightLen = 0;
  let bestLeftX = box.x0;
  let bestRightX = box.x1;
  let bestGapLeftX = box.x0;
  let bestGapRightX = box.x1;

  for (let candY = Math.max(6, cy - 8); candY <= Math.min(height - 7, cy + 8); candY++) {
    // Check left segment starting 6px left of box.x0 (handles crisp white lines AND subtle grey hairlines like @evolving.ai)
    // Resets short (<20px) badge/icon blips so adjacent icons never break detection of the real flanking divider line!
    let leftStart = -1;
    let leftEnd = -1;
    let leftRun = 0;
    let leftGap = 0;
    for (let x = Math.max(10, Math.round(box.x0 - 6)); x >= 10; x--) {
      const bCenter = getBright(x, candY);
      const bAbove = getBright(x, candY - 6);
      const bBelow = getBright(x, candY + 6);
      const isThinBrightLine = bCenter > 55 && (bCenter - (bAbove + bBelow) / 2) > 16;
      if (isThinBrightLine) {
        if (leftEnd === -1) leftEnd = x;
        leftStart = x;
        leftRun++;
        leftGap = 0;
      } else if (leftRun > 0) {
        leftGap++;
        if (leftGap > 16) {
          if (leftRun >= 35) break;
          // Discard tiny badge/icon blip and keep scanning outward for the true horizontal divider line
          leftStart = -1;
          leftEnd = -1;
          leftRun = 0;
          leftGap = 0;
        }
      }
    }

    // Check right segment starting 6px right of box.x1 (cleanly skips over adjacent boxed badges like [AI]!)
    let rightStart = -1;
    let rightEnd = -1;
    let rightRun = 0;
    let rightGap = 0;
    for (let x = Math.min(width - 11, Math.round(box.x1 + 6)); x < width - 10; x++) {
      const bCenter = getBright(x, candY);
      const bAbove = getBright(x, candY - 6);
      const bBelow = getBright(x, candY + 6);
      const isThinBrightLine = bCenter > 55 && (bCenter - (bAbove + bBelow) / 2) > 16;
      if (isThinBrightLine) {
        if (rightStart === -1) rightStart = x;
        rightEnd = x;
        rightRun++;
        rightGap = 0;
      } else if (rightRun > 0) {
        rightGap++;
        if (rightGap > 16) {
          if (rightRun >= 35) break;
          // Discard tiny badge/icon blip (e.g. [AI] box) and keep scanning outward for the true divider line
          rightStart = -1;
          rightEnd = -1;
          rightRun = 0;
          rightGap = 0;
        }
      }
    }

    if (leftRun >= 45 && rightRun >= 45 && (leftRun + rightRun) > (bestLeftLen + bestRightLen)) {
      bestLeftLen = leftRun;
      bestRightLen = rightRun;
      bestLineY = candY;
      bestLeftX = leftStart;
      bestRightX = rightEnd;
      bestGapLeftX = leftEnd;
      bestGapRightX = rightStart;
    }
  }

  if (bestLeftLen >= 45 && bestRightLen >= 45) {
    return {
      found: true,
      lineY: bestLineY,
      lineLeftX: bestLeftX,
      lineRightX: bestRightX,
      gapLeftX: bestGapLeftX,
      gapRightX: bestGapRightX,
      boxH
    };
  }
  return { found: false };
}

/**
 * Samples the clean outer ring around a bounding box to determine background color, luminance, and uniformity.
 */
function sampleHaloStats(imgData, width, height, x0, y0, x1, y1) {
  const rs = [], gs = [], bs = [], lumas = [];
  const topY = Math.max(0, y0 - 4);
  const botY = Math.min(height - 1, y1 + 4);
  const leftX = Math.max(0, x0 - 4);
  const rightX = Math.min(width - 1, x1 + 4);

  const pushPx = (x, y) => {
    const p = (y * width + x) * 4;
    const r = imgData[p], g = imgData[p + 1], b = imgData[p + 2];
    rs.push(r); gs.push(g); bs.push(b);
    lumas.push(r * 0.299 + g * 0.587 + b * 0.114);
  };

  for (let x = leftX; x <= rightX; x += 2) {
    pushPx(x, topY);
    pushPx(x, botY);
  }
  for (let y = topY; y <= botY; y += 2) {
    pushPx(leftX, y);
    pushPx(rightX, y);
  }

  if (lumas.length === 0) return { r: 0, g: 0, b: 0, luma: 0, stdDev: 0, isSolid: true };

  const sortedR = [...rs].sort((a, b) => a - b);
  const sortedG = [...gs].sort((a, b) => a - b);
  const sortedB = [...bs].sort((a, b) => a - b);
  const mid = Math.floor(sortedR.length / 2);

  const meanLuma = lumas.reduce((s, v) => s + v, 0) / lumas.length;
  const variance = lumas.reduce((s, v) => s + (v - meanLuma) ** 2, 0) / lumas.length;
  const stdDev = Math.sqrt(variance);

  return {
    r: sortedR[mid],
    g: sortedG[mid],
    b: sortedB[mid],
    luma: meanLuma,
    stdDev,
    isSolid: stdDev < 18
  };
}

/**
 * Seamlessly erases a rectangular region using either exact median solid fill (for flat dark/light cards)
 * or smooth directional top-to-bottom pixel interpolation (for photographic/gradient backgrounds).
 */
function eraseRegionCleanly(ctx, width, height, rx0, ry0, rx1, ry1) {
  const x0 = Math.max(0, Math.floor(rx0));
  const y0 = Math.max(0, Math.floor(ry0));
  const x1 = Math.min(width - 1, Math.ceil(rx1));
  const y1 = Math.min(height - 1, Math.ceil(ry1));
  const rw = x1 - x0 + 1;
  const rh = y1 - y0 + 1;
  if (rw <= 1 || rh <= 1) return { luma: 0, isSolid: true };

  const fullData = ctx.getImageData(0, 0, width, height);
  const data = fullData.data;
  const stats = sampleHaloStats(data, width, height, x0, y0, x1, y1);

  if (stats.isSolid) {
    ctx.save();
    ctx.fillStyle = `rgb(${stats.r}, ${stats.g}, ${stats.b})`;
    ctx.fillRect(x0, y0, rw, rh);
    ctx.restore();
    return stats;
  }

  // Smooth directional vertical + edge-blended inpainting for photographic/gradient regions
  const topSampleY = Math.max(0, y0 - 3);
  const botSampleY = Math.min(height - 1, y1 + 3);
  const leftSampleX = Math.max(0, x0 - 3);
  const rightSampleX = Math.min(width - 1, x1 + 3);

  const copy = new Uint8ClampedArray(data);
  for (let y = y0; y <= y1; y++) {
    const ty = rh > 1 ? (y - y0) / (rh - 1) : 0.5;
    for (let x = x0; x <= x1; x++) {
      const tx = rw > 1 ? (x - x0) / (rw - 1) : 0.5;

      // Average 3px clean strip above and below to eliminate noise streaks
      let tr = 0, tg = 0, tb = 0, br = 0, bg = 0, bb = 0, cnt = 0;
      for (let dx = -1; dx <= 1; dx++) {
        const sx = Math.max(0, Math.min(width - 1, x + dx));
        const tp = (topSampleY * width + sx) * 4;
        const bp = (botSampleY * width + sx) * 4;
        tr += copy[tp]; tg += copy[tp + 1]; tb += copy[tp + 2];
        br += copy[bp]; bg += copy[bp + 1]; bb += copy[bp + 2];
        cnt++;
      }
      tr /= cnt; tg /= cnt; tb /= cnt;
      br /= cnt; bg /= cnt; bb /= cnt;

      // Guard against bright white headline letters immediately below a divider bar bleeding upward into the brand strip
      const topLuma = tr * 0.299 + tg * 0.587 + tb * 0.114;
      const botLuma = br * 0.299 + bg * 0.587 + bb * 0.114;
      const useTopOnly = (botLuma > 125 && topLuma < 85);

      let r = useTopOnly ? tr : (tr * (1 - ty) + br * ty);
      let g = useTopOnly ? tg : (tg * (1 - ty) + bg * ty);
      let b = useTopOnly ? tb : (tb * (1 - ty) + bb * ty);

      // Gentle horizontal edge feathering at left/right 12% of patch
      const edgeDist = Math.min(tx, 1 - tx);
      if (edgeDist < 0.14) {
        const wEdge = (0.14 - edgeDist) / 0.14 * 0.45;
        const sideX = tx < 0.5 ? leftSampleX : rightSampleX;
        const sp = (y * width + sideX) * 4;
        r = r * (1 - wEdge) + copy[sp] * wEdge;
        g = g * (1 - wEdge) + copy[sp + 1] * wEdge;
        b = b * (1 - wEdge) + copy[sp + 2] * wEdge;
      }

      const dst = (y * width + x) * 4;
      data[dst] = Math.round(r);
      data[dst + 1] = Math.round(g);
      data[dst + 2] = Math.round(b);
    }
  }

  ctx.putImageData(fullData, 0, 0);
  return stats;
}

/**
 * Draws wide-tracked crisp uppercase brand text (matching @technology / @pubity / @wealth editorial aesthetics).
 */
function drawTrackedText(ctx, text, x, y, trackingPx = 2.5, align = 'center') {
  const chars = Array.from(text);
  const widths = chars.map(ch => ctx.measureText(ch).width);
  const totalW = widths.reduce((s, w) => s + w, 0) + Math.max(0, chars.length - 1) * trackingPx;

  let curX = x;
  if (align === 'center') curX = x - totalW / 2;
  else if (align === 'right') curX = x - totalW;

  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], curX, y);
    curX += widths[i] + trackingPx;
  }
  ctx.textAlign = prevAlign;
  return { totalW, leftX: align === 'center' ? x - totalW / 2 : (align === 'right' ? x - totalW : x), rightX: align === 'center' ? x + totalW / 2 : (align === 'right' ? x : x + totalW) };
}

/**
 * Scans Y = 38%..78% for thin horizontal bright divider bars flanking a centered logo gap
 * (signature cover-slide layout of @technology, @pubity, @wealth, @raptv, etc.: ──── LOGO ────).
 * Returns candidate Y rows so OCR can crop ONLY the tight center text strip without giant headline interference.
 */
function findHorizontalDividerCandidateRows(img) {
  const { createCanvas } = require('@napi-rs/canvas');
  const W = img.width;
  const H = img.height;
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, W, H);
  const data = ctx.getImageData(0, 0, W, H).data;

  const getLuma = (x, y) => {
    const p = (y * W + x) * 4;
    return data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  };

  const yStart = Math.floor(H * 0.36);
  const yEnd = Math.floor(H * 0.82);
  const leftX1 = Math.floor(W * 0.10);
  const leftX2 = Math.floor(W * 0.35);
  const rightX1 = Math.floor(W * 0.65);
  const rightX2 = Math.floor(W * 0.90);

  const hits = [];
  for (let y = yStart; y <= yEnd; y++) {
    let leftLinePx = 0;
    let rightLinePx = 0;
    for (let x = leftX1; x <= leftX2; x += 2) {
      const cL = getLuma(x, y);
      const aL = getLuma(x, y - 6);
      const bL = getLuma(x, y + 6);
      if (cL > 55 && ((cL - (aL + bL) * 0.5) > 13 || (cL - bL > 18 && cL - aL > 6))) leftLinePx++;
    }
    for (let x = rightX1; x <= rightX2; x += 2) {
      const cL = getLuma(x, y);
      const aL = getLuma(x, y - 6);
      const bL = getLuma(x, y + 6);
      if (cL > 55 && ((cL - (aL + bL) * 0.5) > 13 || (cL - bL > 18 && cL - aL > 6))) rightLinePx++;
    }
    const leftRatio = leftLinePx / Math.max(1, (leftX2 - leftX1) / 2);
    const rightRatio = rightLinePx / Math.max(1, (rightX2 - rightX1) / 2);
    if (leftRatio >= 0.42 && rightRatio >= 0.42) {
      hits.push({ y, score: leftRatio + rightRatio });
    }
  }

  // Cluster adjacent rows and return top distinct Y centers
  const clusters = [];
  for (const h of hits) {
    const existing = clusters.find(cl => Math.abs(cl.y - h.y) <= 18);
    if (existing) {
      if (h.score > existing.score) { existing.y = h.y; existing.score = h.score; }
    } else {
      clusters.push({ ...h });
    }
  }
  clusters.sort((a, b) => b.score - a.score);
  return clusters.slice(0, 2).map(cl => cl.y);
}

/**
 * Runs targeted upscaled ROI OCR scans across a slide to pinpoint the source handle/logo with high precision.
 */
async function detectSourceBrandLocationsOnSlide(img, sourceUsername, worker, extraTerms = []) {
  const { createCanvas } = require('@napi-rs/canvas');
  const W = img.width;
  const H = img.height;

  // Targeted zones where Instagram news/carousel pages place their logos:
  // 0. Precision Divider-Line Strip (if flanking ──── lines exist in Y=38%..78%, isolate ONLY the center brand strip!)
  // 1. Top bar (corner watermarks on slides 2..N)
  // 2. Divider/headline band (outro slide centered brand without flanking lines)
  // 3. Bottom bar (bottom corner/footer watermarks)
  const zones = [];
  const dividerRows = findHorizontalDividerCandidateRows(img);
  for (const dy of dividerRows) {
    const stripH = Math.max(46, Math.round(H * 0.044));
    const sy = Math.max(0, dy - Math.round(stripH / 2));
    const sx = Math.round(W * 0.24);
    const sw = Math.round(W * 0.52);
    zones.push({ name: 'divider_line_strip', sx, sy, sw, sh: Math.min(H - sy, stripH), scale: 3.0, isolateBright: true });
  }

  zones.push(
    { name: 'top_right_corner', sx: Math.round(W * 0.54), sy: 0, sw: W - Math.round(W * 0.54), sh: Math.round(H * 0.11), scale: 3.0, isolateBright: true },
    { name: 'top_left_corner', sx: 0, sy: 0, sw: Math.round(W * 0.46), sh: Math.round(H * 0.11), scale: 3.0, isolateBright: true },
    { name: 'top_bar', sx: 0, sy: 0, sw: W, sh: Math.round(H * 0.13), scale: 2.5, isolateBright: true },
    { name: 'divider_band', sx: 0, sy: Math.round(H * 0.45), sw: W, sh: Math.round(H * 0.34), scale: 2.2, isolateBright: true },
    { name: 'bottom_bar', sx: 0, sy: Math.round(H * 0.85), sw: W, sh: H - Math.round(H * 0.85), scale: 2.5, isolateBright: true }
  );

  const allMatches = [];

  for (const z of zones) {
    if (z.sw < 20 || z.sh < 20) continue;
    const outW = Math.round(z.sw * z.scale);
    const outH = Math.round(z.sh * z.scale);
    const c = createCanvas(outW, outH);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, z.sx, z.sy, z.sw, z.sh, 0, 0, outW, outH);

    // Multi-pass contrast isolation for white text over BOTH dark AND bright beige/grey photo backgrounds!
    const variants = [c.toBuffer('image/png')];
    if (z.isolateBright) {
      // Pass 1: Standard bright-white isolation (dark/medium photo backgrounds)
      const c2 = createCanvas(outW, outH);
      const ctx2 = c2.getContext('2d');
      ctx2.drawImage(c, 0, 0);
      const id = ctx2.getImageData(0, 0, outW, outH);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
        const v = (luma > 205 && sat < 45) ? 0 : 255;
        d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
      }
      ctx2.putImageData(id, 0, 0);
      variants.push(c2.toBuffer('image/png'));

      // Pass 2: Strict pure-white isolation (separates white corner watermarks from bright beige/grey walls!)
      if (z.name.includes('corner') || z.name === 'top_bar' || z.name === 'bottom_bar') {
        const c3 = createCanvas(outW, outH);
        const ctx3 = c3.getContext('2d');
        ctx3.drawImage(c, 0, 0);
        const id3 = ctx3.getImageData(0, 0, outW, outH);
        const d3 = id3.data;
        for (let i = 0; i < d3.length; i += 4) {
          const luma = d3[i] * 0.299 + d3[i + 1] * 0.587 + d3[i + 2] * 0.114;
          const sat = Math.max(d3[i], d3[i + 1], d3[i + 2]) - Math.min(d3[i], d3[i + 1], d3[i + 2]);
          const v = (luma > 228 && sat < 32) ? 0 : 255;
          d3[i] = v; d3[i + 1] = v; d3[i + 2] = v; d3[i + 3] = 255;
        }
        ctx3.putImageData(id3, 0, 0);
        variants.push(c3.toBuffer('image/png'));
      }
    }

    for (const buf of variants) {
      try {
        const res = await worker.recognize(buf, {}, { blocks: true });
        const words = extractWordsFromTesseract(res.data);
        const found = matchCompetitorHandleWords(words, sourceUsername, extraTerms);
        for (const m of found) {
          const mapped = {
            zone: z.name,
            text: m.text,
            score: m.score,
            bbox: {
              x0: Math.round(z.sx + m.bbox.x0 / z.scale),
              y0: Math.round(z.sy + m.bbox.y0 / z.scale),
              x1: Math.round(z.sx + m.bbox.x1 / z.scale),
              y1: Math.round(z.sy + m.bbox.y1 / z.scale)
            }
          };
          // Skip giant headline text (brand watermarks are <= 8% of image height)
          const bh = mapped.bbox.y1 - mapped.bbox.y0;
          if (bh >= 8 && bh <= H * 0.085) {
            allMatches.push(mapped);
          }
        }
        if (found.length > 0) break; // Found in first variant of this zone
      } catch (_) {}
    }
  }

  // Deduplicate overlapping boxes (keep highest confidence/score)
  allMatches.sort((a, b) => b.score - a.score);
  const unique = [];
  for (const cand of allMatches) {
    const overlaps = unique.some(u => {
      const ix0 = Math.max(u.bbox.x0, cand.bbox.x0);
      const iy0 = Math.max(u.bbox.y0, cand.bbox.y0);
      const ix1 = Math.min(u.bbox.x1, cand.bbox.x1);
      const iy1 = Math.min(u.bbox.y1, cand.bbox.y1);
      return ix1 > ix0 && iy1 > iy0;
    });
    if (!overlaps) unique.push(cand);
  }

  return unique;
}

/**
 * Geometry-based fallback for editorial cover divider bars (──── [LOGO / ICON] ────):
 * Detects a symmetrical horizontal divider bar with a centered brand gap above a dark editorial headline zone,
 * even when the competitor uses a graphical icon, boxed badge (e.g. EVOLVING [AI]), or when sourceUsername is unknown.
 */
function detectStandaloneDividerBarLockup(imgData, W, H, dividerRows) {
  if (!Array.isArray(dividerRows) || dividerRows.length === 0) return null;

  const getLuma = (x, y) => {
    const ix = Math.max(0, Math.min(W - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(H - 1, Math.round(y)));
    const p = (iy * W + ix) * 4;
    return imgData[p] * 0.299 + imgData[p + 1] * 0.587 + imgData[p + 2] * 0.114;
  };

  for (const dy of dividerRows) {
    if (dy < H * 0.36 || dy > H * 0.84) continue;

    // Verify dark editorial headline backdrop below the divider row (avoids bright sunlit horizon lines in photos)
    let darkBelow = 0, sampleBelow = 0;
    const checkY1 = Math.min(H - 1, dy + Math.round(H * 0.22));
    for (let y = dy + 16; y < checkY1; y += 4) {
      for (let x = Math.round(W * 0.08); x < Math.round(W * 0.92); x += 8) {
        if (getLuma(x, y) < 55) darkBelow++;
        sampleBelow++;
      }
    }
    if (sampleBelow === 0 || (darkBelow / sampleBelow) < 0.38) continue;

    // Find left & right horizontal line extents on row dy (supports crisp white & subtle grey hairlines)
    const midX = Math.round(W / 2);
    let leftEnd = -1, leftStart = -1, leftRun = 0;
    for (let x = midX - Math.round(W * 0.04); x >= 10; x--) {
      const cL = getLuma(x, dy);
      const aL = getLuma(x, dy - 6);
      const bL = getLuma(x, dy + 6);
      const isLine = cL > 55 && ((cL - (aL + bL) * 0.5) > 13 || (cL - bL > 18 && cL - aL > 6));
      if (isLine) {
        if (leftEnd === -1) leftEnd = x;
        leftStart = x;
        leftRun++;
      } else if (leftRun > 0 && (leftStart - x) > 16) {
        break;
      }
    }

    let rightStart = -1, rightEnd = -1, rightRun = 0;
    for (let x = midX + Math.round(W * 0.04); x < W - 10; x++) {
      const cL = getLuma(x, dy);
      const aL = getLuma(x, dy - 6);
      const bL = getLuma(x, dy + 6);
      const isLine = cL > 55 && ((cL - (aL + bL) * 0.5) > 13 || (cL - bL > 18 && cL - aL > 6));
      if (isLine) {
        if (rightStart === -1) rightStart = x;
        rightEnd = x;
        rightRun++;
      } else if (rightRun > 0 && (x - rightEnd) > 16) {
        break;
      }
    }

    const gapW = rightStart - leftEnd;
    if (
      leftRun >= W * 0.08 &&
      rightRun >= W * 0.08 &&
      gapW >= W * 0.06 &&
      gapW <= W * 0.46 &&
      Math.abs(((leftEnd + rightStart) / 2) - midX) <= W * 0.10
    ) {
      // Confirm there is actual logo/text brightness inside the gap
      let brightInGap = 0;
      const halfH = Math.max(12, Math.round(H * 0.013));
      for (let y = Math.max(0, dy - halfH); y <= Math.min(H - 1, dy + halfH); y++) {
        for (let x = leftEnd + 4; x < rightStart - 4; x++) {
          if (getLuma(x, y) > 155) brightInGap++;
        }
      }
      if (brightInGap >= 45) {
        return {
          zone: 'divider_geometry_lockup',
          text: '[DIVIDER_BRAND_LOCKUP]',
          score: 0.92,
          bbox: {
            x0: leftEnd + 4,
            y0: Math.max(0, dy - halfH),
            x1: rightStart - 4,
            y1: Math.min(H - 1, dy + halfH)
          }
        };
      }
    }
  }
  return null;
}

/**
 * Groups stacked/adjacent corner detections (e.g. "Evolving" + "@evolving.ai" in top-right or top-left)
 * into ONE clean corner cluster so we never stamp our brand twice and always erase the full avatar + name + checkmark.
 */
function mergeCornerHeaderDetections(detections, W, H) {
  const cornerGroups = new Map();
  const nonCorner = [];

  for (const det of detections) {
    const b = det.bbox;
    const isTop = b.y1 <= H * 0.16;
    const isBot = b.y0 >= H * 0.85;
    if (!isTop && !isBot) {
      nonCorner.push(det);
      continue;
    }
    const cx = (b.x0 + b.x1) / 2;
    const horiz = cx >= W * 0.50 ? 'right' : 'left';
    const vert = isTop ? 'top' : 'bottom';
    const key = `${vert}_${horiz}`;
    if (!cornerGroups.has(key)) cornerGroups.set(key, []);
    cornerGroups.get(key).push(det);
  }

  const mergedCorners = [];
  for (const [key, list] of cornerGroups.entries()) {
    const minX = Math.min(...list.map(d => d.bbox.x0));
    const minY = Math.min(...list.map(d => d.bbox.y0));
    const maxX = Math.max(...list.map(d => d.bbox.x1));
    const maxY = Math.max(...list.map(d => d.bbox.y1));
    const hasAtHandle = list.some(d => /@/.test(String(d.text || '')));
    mergedCorners.push({
      zone: list[0].zone,
      cornerKey: key,
      text: list.map(d => d.text).join(' / '),
      score: Math.max(...list.map(d => d.score)),
      isCornerCluster: true,
      isProfileHeader: list.length >= 2 || hasAtHandle,
      subCount: list.length,
      bbox: { x0: minX, y0: minY, x1: maxX, y1: maxY }
    });
  }

  return [...nonCorner, ...mergedCorners];
}

/**
 * Pixel-accurate outward expansion from a corner text detection to capture the ENTIRE profile header cluster:
 * circular profile avatar logo (left), short second word like "AI", blue verified checkmark (right),
 * and full avatar ring / @handle line (top & bottom) — works cleanly in top-left, top-right, bottom-left, bottom-right.
 */
function expandCornerHeaderBounds(imgData, W, H, box, uiScale = 1.0) {
  const isTop = box.y1 <= H * 0.20;
  const maxBarY = isTop ? Math.round(H * 0.16) : H - 1;
  const minBarY = isTop ? 0 : Math.round(H * 0.84);

  // Sample local clean background color from a strip directly inside the corner bar away from the text
  const bgSampleY = isTop
    ? Math.min(maxBarY, box.y1 + Math.round(34 * uiScale))
    : Math.max(minBarY, box.y0 - Math.round(34 * uiScale));

  const bgRs = [], bgGs = [], bgBs = [];
  const sampleX0 = Math.max(0, box.x0 - Math.round(140 * uiScale));
  const sampleX1 = Math.min(W - 1, box.x1 + Math.round(140 * uiScale));
  for (let x = sampleX0; x <= sampleX1; x += 4) {
    const p = (bgSampleY * W + x) * 4;
    bgRs.push(imgData[p]);
    bgGs.push(imgData[p + 1]);
    bgBs.push(imgData[p + 2]);
  }
  bgRs.sort((a, b) => a - b);
  bgGs.sort((a, b) => a - b);
  bgBs.sort((a, b) => a - b);
  const mid = Math.floor(bgRs.length / 2);
  const bgR = bgRs[mid] ?? 0;
  const bgG = bgGs[mid] ?? 0;
  const bgB = bgBs[mid] ?? 0;

  const isForeground = (x, y) => {
    const ix = Math.max(0, Math.min(W - 1, x));
    const iy = Math.max(0, Math.min(H - 1, y));
    const p = (iy * W + ix) * 4;
    const dr = Math.abs(imgData[p] - bgR);
    const dg = Math.abs(imgData[p + 1] - bgG);
    const db = Math.abs(imgData[p + 2] - bgB);
    return (dr + dg + db) > 54; // Detects white text, circular avatar borders, [AI] boxes, blue verified checkmarks
  };

  // Vertical search band generous enough to catch circular avatars centered beside the text
  const scanY0 = Math.max(minBarY, box.y0 - Math.round(28 * uiScale));
  const scanY1 = Math.min(maxBarY, box.y1 + Math.round(34 * uiScale));
  const maxGapX = Math.max(22, Math.round(32 * uiScale));
  const maxHorizExpand = Math.round(W * 0.24);

  // Scan LEFT to swallow circular profile avatar logo
  let x0 = box.x0;
  let gap = 0;
  const minScanX = Math.max(0, box.x0 - maxHorizExpand);
  for (let x = box.x0 - 1; x >= minScanX; x--) {
    let colHits = 0;
    for (let y = scanY0; y <= scanY1; y += 2) {
      if (isForeground(x, y)) colHits++;
    }
    if (colHits >= 2) {
      x0 = x;
      gap = 0;
    } else {
      gap++;
      if (gap > maxGapX) break;
    }
  }

  // Scan RIGHT to swallow "AI", blue verified checkmark, or right-side avatar
  let x1 = box.x1;
  gap = 0;
  const maxScanX = Math.min(W - 1, box.x1 + maxHorizExpand);
  for (let x = box.x1 + 1; x <= maxScanX; x++) {
    let colHits = 0;
    for (let y = scanY0; y <= scanY1; y += 2) {
      if (isForeground(x, y)) colHits++;
    }
    if (colHits >= 2) {
      x1 = x;
      gap = 0;
    } else {
      gap++;
      if (gap > maxGapX) break;
    }
  }

  // Scan UP & DOWN across [x0..x1] to catch top/bottom circumference of circular avatar + @handle underneath
  let y0 = box.y0;
  gap = 0;
  const maxGapY = Math.max(8, Math.round(12 * uiScale));
  for (let y = box.y0 - 1; y >= Math.max(minBarY, box.y0 - Math.round(48 * uiScale)); y--) {
    let rowHits = 0;
    for (let x = x0; x <= x1; x += 2) {
      if (isForeground(x, y)) rowHits++;
    }
    if (rowHits >= 2) {
      y0 = y;
      gap = 0;
    } else {
      gap++;
      if (gap > maxGapY) break;
    }
  }

  let y1 = box.y1;
  gap = 0;
  for (let y = box.y1 + 1; y <= Math.min(maxBarY, box.y1 + Math.round(52 * uiScale)); y++) {
    let rowHits = 0;
    for (let x = x0; x <= x1; x += 2) {
      if (isForeground(x, y)) rowHits++;
    }
    if (rowHits >= 2) {
      y1 = y;
      gap = 0;
    } else {
      gap++;
      if (gap > maxGapY) break;
    }
  }

  // Pad MUST exceed the alpha-feather width so avatars & verified checkmarks sit 100% inside the opaque core!
  const pad = Math.round(24 * uiScale);
  return {
    x0: Math.max(0, x0 - pad),
    y0: Math.max(0, y0 - pad),
    x1: Math.min(W - 1, x1 + pad),
    y1: Math.min(H - 1, y1 + pad),
    expandedByAvatar: (box.x0 - x0) > Math.round(42 * uiScale) || (x1 - box.x1) > Math.round(42 * uiScale)
  };
}

/**
 * Erases a corner cluster cleanly onto a target canvas (either directly on a photo canvas OR as a soft-feathered
 * transparent PNG patch for video overlay) using smooth per-pixel perimeter interpolation — ZERO rectangular box seam!
 */
function buildSeamlessCornerErasePatch(srcData, W, H, bounds, uiScale = 1.0) {
  const x0 = Math.max(0, Math.floor(bounds.x0));
  const y0 = Math.max(0, Math.floor(bounds.y0));
  const x1 = Math.min(W - 1, Math.ceil(bounds.x1));
  const y1 = Math.min(H - 1, Math.ceil(bounds.y1));
  const rw = Math.max(1, x1 - x0 + 1);
  const rh = Math.max(1, y1 - y0 + 1);

  const { createCanvas } = require('@napi-rs/canvas');
  const patch = createCanvas(rw, rh);
  const pctx = patch.getContext('2d');
  const outImg = pctx.createImageData(rw, rh);
  const out = outImg.data;

  // Determine which perimeter sides are inside the image vs flush against frame edge
  const hasLeft = x0 > 6;
  const hasRight = x1 < W - 7;
  const hasTop = y0 > 6;
  const hasBot = y1 < H - 7;

  const leftSampleX = Math.max(0, x0 - 4);
  const rightSampleX = Math.min(W - 1, x1 + 4);
  const topSampleY = Math.max(0, y0 - 4);
  const botSampleY = Math.min(H - 1, y1 + 4);

  const sampleAvg = (cx, cy) => {
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const sx = Math.max(0, Math.min(W - 1, cx + dx));
        const sy = Math.max(0, Math.min(H - 1, cy + dy));
        const p = (sy * W + sx) * 4;
        r += srcData[p]; g += srcData[p + 1]; b += srcData[p + 2]; n++;
      }
    }
    return [r / n, g / n, b / n];
  };

  const feather = Math.max(8, Math.round(14 * uiScale));
  let lumaSum = 0;

  for (let ly = 0; ly < rh; ly++) {
    const gy = y0 + ly;
    const ty = rh > 1 ? ly / (rh - 1) : 0.5;
    const leftC = hasLeft ? sampleAvg(leftSampleX, gy) : null;
    const rightC = hasRight ? sampleAvg(rightSampleX, gy) : null;

    for (let lx = 0; lx < rw; lx++) {
      const gx = x0 + lx;
      const tx = rw > 1 ? lx / (rw - 1) : 0.5;
      const topC = hasTop ? sampleAvg(gx, topSampleY) : null;
      const botC = hasBot ? sampleAvg(gx, botSampleY) : null;

      // Inverse-distance weighted blend of every available clean perimeter edge -> follows diagonal gradients seamlessly!
      let rSum = 0, gSum = 0, bSum = 0, wSum = 0;
      if (leftC) { const w = 1 / Math.pow(tx + 0.08, 1.4); rSum += leftC[0] * w; gSum += leftC[1] * w; bSum += leftC[2] * w; wSum += w; }
      if (rightC) { const w = 1 / Math.pow((1 - tx) + 0.08, 1.4); rSum += rightC[0] * w; gSum += rightC[1] * w; bSum += rightC[2] * w; wSum += w; }
      if (topC) { const w = 1 / Math.pow(ty + 0.08, 1.4); rSum += topC[0] * w; gSum += topC[1] * w; bSum += topC[2] * w; wSum += w; }
      if (botC) { const w = 1 / Math.pow((1 - ty) + 0.08, 1.4); rSum += botC[0] * w; gSum += botC[1] * w; bSum += botC[2] * w; wSum += w; }

      const rr = wSum > 0 ? Math.round(rSum / wSum) : 0;
      const gg = wSum > 0 ? Math.round(gSum / wSum) : 0;
      const bb = wSum > 0 ? Math.round(bSum / wSum) : 0;
      lumaSum += rr * 0.299 + gg * 0.587 + bb * 0.114;

      // Soft alpha feather strictly on interior borders (edges flush with image boundary stay alpha=255)
      let alpha = 1.0;
      if (hasLeft && lx < feather) alpha = Math.min(alpha, (lx + 1) / (feather + 1));
      if (hasRight && (rw - 1 - lx) < feather) alpha = Math.min(alpha, (rw - lx) / (feather + 1));
      if (hasTop && ly < feather) alpha = Math.min(alpha, (ly + 1) / (feather + 1));
      if (hasBot && (rh - 1 - ly) < feather) alpha = Math.min(alpha, (rh - ly) / (feather + 1));

      const o = (ly * rw + lx) * 4;
      out[o] = rr;
      out[o + 1] = gg;
      out[o + 2] = bb;
      out[o + 3] = Math.round(alpha * 255);
    }
  }

  pctx.putImageData(outImg, 0, 0);
  return {
    patchCanvas: patch,
    x0,
    y0,
    rw,
    rh,
    meanLuma: lumaSum / Math.max(1, rw * rh)
  };
}

/**
 * Performs complete competitor-brand erasure and native destination-brand replacement on a single carousel/photo slide.
 */
async function brandSwapSingleSlide(imagePath, options = {}) {
  const {
    sourceUsername = '',
    page = {},
    worker = null,
    outputDir = null,
    extraCompetitorTerms = []
  } = options;

  const publicDir = path.join(__dirname, '..', '..', 'public');
  const absPath = (path.isAbsolute(imagePath) && fs.existsSync(imagePath))
    ? imagePath
    : path.join(publicDir, String(imagePath || '').replace(/^[/\\]+/, ''));

  if (!fs.existsSync(absPath)) {
    return { swapped: false, outputPath: imagePath, detections: [] };
  }

  const ext = path.extname(absPath).toLowerCase();
  if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
    return { swapped: false, outputPath: imagePath, detections: [] };
  }

  let localWorker = worker;
  let ownsWorker = false;
  try {
    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    if (!localWorker) {
      const Tesseract = require('tesseract.js');
      localWorker = await Tesseract.createWorker('eng');
      ownsWorker = true;
    }

    const img = await loadImage(absPath);
    const W = img.width;
    const H = img.height;

    const themeAccent = resolveThemeAccent(page, options.accentHex || null);
    const hasCompetitorTarget = Boolean(sourceUsername || (options.extraCompetitorTerms && options.extraCompetitorTerms.length > 0));
    const detections = hasCompetitorTarget
      ? await detectSourceBrandLocationsOnSlide(img, sourceUsername, localWorker, extraCompetitorTerms)
      : [];

    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, W, H);

    // Derive clean destination brand label (e.g., "CULT INFORMATION", "DAINIK NEWS 24")
    const rawBrandLabel = (
      options.brandText ||
      page.brand_display_name ||
      page.name ||
      (page.handle ? page.handle.replace(/^@+/, '').replace(/_/g, ' ') : 'CULT INFORMATION')
    ).trim().toUpperCase();

    const fullImgData = ctx.getImageData(0, 0, W, H).data;

    // Universal graphical divider-bar fallback: if OCR missed an icon/boxed logo (or no sourceUsername was given),
    // still catch symmetrical ──── [LOGO] ──── cover lockups automatically!
    if (detections.length === 0) {
      const dividerRows = findHorizontalDividerCandidateRows(img);
      const geomLockup = detectStandaloneDividerBarLockup(fullImgData, W, H, dividerRows);
      if (geomLockup) detections.push(geomLockup);
    }

    // Merge stacked/adjacent corner detections (e.g. "Evolving" + "@evolving.ai") into ONE clean profile-header cluster
    const mergedDetections = mergeCornerHeaderDetections(detections, W, H);
    const handleLabel = page.handle ? (page.handle.startsWith('@') ? page.handle : `@${page.handle}`) : '';

    let detectedDividerInfo = null;
    let detectedHeadlineAnchorY = null;

    for (const det of mergedDetections) {
      const box = det.bbox;
      const boxW = Math.max(20, box.x1 - box.x0);
      const boxH = Math.max(12, box.y1 - box.y0);
      const centerX = (box.x0 + box.x1) / 2;
      const centerY = (box.y0 + box.y1) / 2;
      const uiScale = Math.max(0.75, W / 1080);

      // Fast path for Corner Profile Headers / Watermarks (top-left, top-right, bottom-left, bottom-right):
      // - On 2-line profile headers (e.g. "[avatar] Evolving AI / @evolving.ai") OR uniform solid top/bottom bars:
      //   expand outward pixel-accurately to swallow circular avatars + "AI" + blue checkmarks with zero-seam feathering.
      // - On single-line wordmarks over detailed photographs (e.g. Slide 4 Netflix / Slide 9 Durov):
      //   stay strictly tight to the wordmark bbox so adjacent photo elements (logos, hair, faces) are 100% untouched!
      if (det.isCornerCluster) {
        const haloCheck = sampleHaloStats(fullImgData, W, H, box.x0, box.y0, box.x1, box.y1);
        const shouldExpandForAvatar = Boolean(det.isProfileHeader || haloCheck.isSolid);
        const expanded = shouldExpandForAvatar
          ? expandCornerHeaderBounds(fullImgData, W, H, box, uiScale)
          : {
              x0: Math.max(0, box.x0 - Math.round(10 * uiScale)),
              y0: Math.max(0, box.y0 - Math.round(7 * uiScale)),
              x1: Math.min(W - 1, box.x1 + Math.round(10 * uiScale)),
              y1: Math.min(H - 1, box.y1 + Math.round(7 * uiScale)),
              expandedByAvatar: false
            };

        let meanLuma = haloCheck.luma;
        if (shouldExpandForAvatar) {
          const erased = buildSeamlessCornerErasePatch(fullImgData, W, H, expanded, uiScale);
          ctx.drawImage(erased.patchCanvas, erased.x0, erased.y0);
          meanLuma = erased.meanLuma;
        } else {
          const tightBg = eraseRegionCleanly(ctx, W, H, expanded.x0, expanded.y0, expanded.x1, expanded.y1);
          meanLuma = tightBg.luma;
        }

        const isDarkBg = meanLuma < 175;
        const isRight = centerX >= W * 0.50;
        const useTwoLineHeader = Boolean(det.isProfileHeader && handleLabel);

        ctx.save();
        ctx.textAlign = isRight ? 'right' : 'left';
        ctx.textBaseline = 'middle';
        const anchorX = isRight
          ? Math.min(W - Math.round(18 * uiScale), Math.max(box.x1, Math.round(W * 0.97)))
          : Math.max(Math.round(18 * uiScale), box.x0);
        const midY = Math.round((expanded.y0 + expanded.y1) / 2);

        if (!haloCheck.isSolid) {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
          ctx.shadowBlur = Math.round(6 * uiScale);
          ctx.shadowOffsetY = Math.round(1 * uiScale);
        }

        if (useTwoLineHeader) {
          const titleSize = Math.round(25 * uiScale);
          const handleSize = Math.round(18 * uiScale);
          ctx.font = `900 ${titleSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
          ctx.fillStyle = isDarkBg ? '#FFFFFF' : '#111111';
          ctx.fillText(rawBrandLabel, anchorX, midY - Math.round(11 * uiScale));

          ctx.font = `700 ${handleSize}px "RobotoBold", "Segoe UI", Arial, sans-serif`;
          ctx.fillStyle = isDarkBg ? themeAccent.hex : '#333333';
          ctx.fillText(handleLabel, anchorX, midY + Math.round(15 * uiScale));
        } else {
          const fontSize = Math.max(Math.round(18 * uiScale), Math.min(Math.round(24 * uiScale), Math.round(boxH * 1.15)));
          const tracking = Math.max(1.6 * uiScale, Math.round(fontSize * 0.10));
          ctx.font = `900 ${fontSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
          ctx.fillStyle = isDarkBg ? '#FFFFFF' : '#111111';
          drawTrackedText(ctx, rawBrandLabel, anchorX, centerY, tracking, isRight ? 'right' : 'left');
        }
        ctx.restore();
        continue;
      }

      // Check for flanking horizontal divider bar (e.g. ────── TECHNOLOGY ────── or ────── EVOLVING [AI] ──────)
      const divider = detectDividerBarAroundBox(fullImgData, W, H, box);
      det.hasDivider = Boolean(divider.found);
      if (divider.found && !detectedDividerInfo) {
        detectedDividerInfo = divider;
      } else if (
        !detectedHeadlineAnchorY &&
        Math.abs(centerX - W / 2) < W * 0.16 &&
        box.y1 > H * 0.36 &&
        box.y1 < H * 0.86
      ) {
        // Centered brand wordmark sitting above an editorial outro/cover headline block (e.g. Slide 5)
        detectedHeadlineAnchorY = box.y1;
      }

      // Erase competitor wordmark + any adjacent boxed badge/icon cleanly across the entire divider center gap!
      const padX = Math.max(Math.round(10 * uiScale), Math.round(boxH * 0.45));
      const padY = Math.max(Math.round(8 * uiScale), Math.round(boxH * 0.42));

      let eraseX0 = box.x0 - padX;
      let eraseX1 = box.x1 + padX;
      let eraseY0 = box.y0 - padY;
      let eraseY1 = box.y1 + padY;

      if (divider.found) {
        const lineEraseHalfH = Math.max(5, Math.round(6 * uiScale));
        eraseRegionCleanly(ctx, W, H, divider.lineLeftX - Math.round(6 * uiScale), divider.lineY - lineEraseHalfH, divider.lineRightX + Math.round(6 * uiScale), divider.lineY + lineEraseHalfH);
        // Span strictly the tight horizontal center gap around divider.lineY (never stretches into upper photo or lower headline!)
        const tightHalfH = Math.round(16 * uiScale);
        eraseY0 = divider.lineY - tightHalfH;
        eraseY1 = divider.lineY + tightHalfH;
        if (typeof divider.gapLeftX === 'number' && typeof divider.gapRightX === 'number') {
          eraseX0 = Math.min(eraseX0, divider.gapLeftX - Math.round(6 * uiScale));
          eraseX1 = Math.max(eraseX1, divider.gapRightX + Math.round(6 * uiScale));
        }
      }
      const bgStats = eraseRegionCleanly(ctx, W, H, eraseX0, eraseY0, eraseX1, eraseY1);

      // Auto-contrast color (pure white on dark/photo backgrounds, deep charcoal on light backgrounds)
      const isDarkBg = bgStats.luma < 145;
      const textColor = isDarkBg ? '#FFFFFF' : '#111111';

      // Match original logo optical height cleanly (clamped cleanly on divider bars so loose OCR heights never bloat the label)
      const fontSize = divider.found
        ? Math.round(24 * uiScale)
        : Math.max(Math.round(18 * uiScale), Math.min(Math.round(32 * uiScale), Math.round(boxH * 1.15)));
      const tracking = Math.max(1.8 * uiScale, Math.round(fontSize * 0.10));

      ctx.save();
      ctx.font = `900 ${fontSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = textColor;
      ctx.textBaseline = 'middle';

      if (isDarkBg && !bgStats.isSolid) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = Math.round(8 * uiScale);
        ctx.shadowOffsetY = Math.round(2 * uiScale);
      }

      if (divider.found) {
        // Cover-Slide Divider-Bar Style: ────── OUR BRAND ────── (flanking bars tinted in our page's theme color!)
        const anchorX = Math.round(W / 2);
        const anchorY = divider.lineY;
        const measured = drawTrackedText(ctx, rawBrandLabel, anchorX, anchorY, tracking, 'center');

        // Redraw crisp flanking horizontal divider lines tailored cleanly to OUR brand width in theme accent color
        const barGap = Math.round(22 * uiScale);
        const leftEnd = Math.round(measured.leftX - barGap);
        const rightStart = Math.round(measured.rightX + barGap);

        ctx.shadowBlur = Math.round(6 * uiScale);
        ctx.strokeStyle = isDarkBg ? themeAccent.hex : textColor;
        ctx.lineWidth = Math.max(2.5, 3.0 * uiScale);
        ctx.lineCap = 'round';
        if (leftEnd > divider.lineLeftX + Math.round(12 * uiScale)) {
          ctx.beginPath();
          ctx.moveTo(divider.lineLeftX, anchorY);
          ctx.lineTo(leftEnd, anchorY);
          ctx.stroke();
        }
        if (divider.lineRightX > rightStart + Math.round(12 * uiScale)) {
          ctx.beginPath();
          ctx.moveTo(rightStart, anchorY);
          ctx.lineTo(divider.lineRightX, anchorY);
          ctx.stroke();
        }
      } else if (centerX > W * 0.65) {
        // Top-Right / Bottom-Right Corner Watermark Style (right-aligned cleanly to original right edge)
        const rightAnchor = Math.min(W - Math.round(18 * uiScale), Math.max(box.x1, Math.round(W * 0.97)));
        drawTrackedText(ctx, rawBrandLabel, rightAnchor, centerY, tracking, 'right');
      } else if (centerX < W * 0.35) {
        // Top-Left / Bottom-Left Corner Watermark Style (left-aligned cleanly to original left edge)
        const leftAnchor = Math.max(Math.round(18 * uiScale), box.x0);
        drawTrackedText(ctx, rawBrandLabel, leftAnchor, centerY, tracking, 'left');
      } else {
        // Centered Brand Wordmark (e.g. Outro slide centered above CTA copy)
        const centeredX = Math.abs(centerX - W / 2) < W * 0.10 ? Math.round(W / 2) : Math.round(centerX);
        drawTrackedText(ctx, rawBrandLabel, centeredX, centerY, tracking, 'center');
      }

      ctx.restore();
    }

    // Universal Theme Color Harmonizer:
    // Automatically transforms competitor headline highlight colors (e.g. @technology blue, @pubity gold, @wealth green)
    // into our destination page's signature theme color (e.g. Cult Electric Lime #CCFF00) on ANY editorial cover/photo post!
    let themeRecolor = { recolored: false, mode: 'disabled' };
    if (options.recolorHeadlineAccent !== false) {
      themeRecolor = await recolorEditorialHeadlineTheme(ctx, img, W, H, {
        dividerInfo: detectedDividerInfo,
        headlineAnchorY: detectedHeadlineAnchorY,
        worker: localWorker,
        page,
        themeAccent
      });
    }

    if (detections.length === 0 && !themeRecolor.recolored) {
      return { swapped: false, outputPath: absPath, detections: [], themeRecolor };
    }

    const dir = outputDir || path.dirname(absPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(absPath, ext);
    const slugTag = (page.slug || 'branded').replace(/[^a-z0-9_-]/gi, '');
    const outPath = path.join(dir, `${base}_${slugTag}_branded.jpg`);
    fs.writeFileSync(outPath, canvas.toBuffer('image/jpeg', 93));

    return {
      swapped: true,
      outputPath: outPath,
      themeAccent: themeAccent.hex,
      themeRecolor,
      detections: detections.map(d => ({ zone: d.zone, matchedText: d.text, score: +d.score.toFixed(2), hasDivider: Boolean(d.hasDivider), bbox: d.bbox }))
    };
  } catch (err) {
    console.warn(`[Carousel Brand Swapper] Slide swap warning (${path.basename(absPath)}): ${err.message}`);
    return { swapped: false, outputPath: absPath, detections: [], error: err.message };
  } finally {
    if (ownsWorker && localWorker) {
      try { await localWorker.terminate(); } catch (_) {}
    }
  }
}

const PROMO_OUTRO_PATTERNS = [
  { re: /\blink\s+in\s+(?:my\s+|our\s+|the\s+)?bio\b/i, weight: 4, label: 'link_in_bio' },
  { re: /\b(?:subscribe|sign\s*up|join)\s+(?:for\s+free|now|today|our)\b/i, weight: 4, label: 'subscribe_cta' },
  { re: /\b(?:ai\s+|daily\s+|weekly\s+|free\s+|#?1\s+)?newsletter\b/i, weight: 4, label: 'newsletter_promo' },
  { re: /\b(?:download|get|try)\s+(?:our|the)\s+app\b|\bapp\s+store\b|\bgoogle\s+play\b/i, weight: 4, label: 'app_download_promo' },
  { re: /\bfollow\s+(?:us|for\s+more|@\w+)\b|\bturn\s+on\s+(?:post\s+)?notifications\b/i, weight: 4, label: 'follow_us_outro' },
  { re: /\bwe\s+share\s+daily\b|\bdaily\s+updates\s+on\b|\bdaily\s+briefing\b/i, weight: 4, label: 'daily_updates_outro' },
  { re: /\bnever\s+miss\s+a\s+thing\b|\bkeeping\s+you\s+ahead\b/i, weight: 3, label: 'outro_tagline' },
  { re: /\balways\s+free\b|\b100%\s+free\b|\bfree\s+(?:guide|course|ebook|prompts|toolkit)\b/i, weight: 3, label: 'free_offer_promo' },
  { re: /\b\d[\d,.]*\+?\s*(?:k|m)?\s*(?:readers|subscribers|members|followers)\b/i, weight: 3, label: 'social_proof_count' },
  { re: /\b(?:save\s+this\s+post|share\s+with\s+a\s+friend|tag\s+a\s+friend|dm\s+(?:us|me)|comment\s+["']?\w+["']?\s+to\s+get)\b/i, weight: 3, label: 'engagement_cta' },
  { re: /\bjoin\s+(?:the\s+)?#?1\b|\bvisit\s+our\s+website\b|\bcheck\s+out\s+our\b|\benroll\s+now\b/i, weight: 3, label: 'join_cta' }
];

/**
 * Extracts a single frame from a video file at timestamp sec using FFmpeg for OCR/visual inspection.
 */
function extractSingleFrameFromVideo(videoPath, outImgPath, sec = 0.35) {
  const { spawnSync } = require('child_process');
  const res = spawnSync('ffmpeg', [
    '-y', '-ss', String(sec), '-i', videoPath, '-vframes', '1', '-q:v', '2', outImgPath
  ], { stdio: 'pipe', timeout: 20000 });
  if (res.status === 0 && fs.existsSync(outImgPath)) return outImgPath;
  if (sec > 0) {
    const res2 = spawnSync('ffmpeg', [
      '-y', '-i', videoPath, '-vframes', '1', '-q:v', '2', outImgPath
    ], { stdio: 'pipe', timeout: 20000 });
    return (res2.status === 0 && fs.existsSync(outImgPath)) ? outImgPath : null;
  }
  return null;
}

/**
 * Checks whether a horizontal band [y0..y1] is temporally static between two video frames
 * (e.g. a static editorial headline panel baked below a moving video clip on Slide 1).
 */
function isRegionTemporallyStatic(dataA, dataB, W, H, y0, y1) {
  if (!dataA || !dataB || dataA.length !== dataB.length) return true;
  const ry0 = Math.max(0, Math.floor(y0));
  const ry1 = Math.min(H, Math.ceil(y1));
  let diffSum = 0;
  let samples = 0;
  for (let y = ry0; y < ry1; y += 4) {
    for (let x = 0; x < W; x += 6) {
      const p = (y * W + x) * 4;
      diffSum += (Math.abs(dataA[p] - dataB[p]) + Math.abs(dataA[p + 1] - dataB[p + 1]) + Math.abs(dataA[p + 2] - dataB[p + 2])) / 3;
      samples++;
    }
  }
  return samples > 0 ? (diffSum / samples) < 14.0 : true;
}

/**
 * Universal Competitor Promo / Outro Slide Classifier.
 * Analyzes a carousel slide (typically trailing slides) via full-slide OCR + source brand frequency + visual CTA button detection
 * to distinguish genuine post content from competitor newsletter/app/follow-us promo ads (e.g. @evolving.ai Slide 19, @technology Slide 5).
 */
async function analyzeSlideForPromoOutro(slidePath, options = {}) {
  const { sourceUsername = '', worker = null, extraCompetitorTerms = [] } = options;
  const publicDir = path.join(__dirname, '..', '..', 'public');
  const absPath = (path.isAbsolute(slidePath) && fs.existsSync(slidePath))
    ? slidePath
    : path.join(publicDir, String(slidePath || '').replace(/^[/\\]+/, ''));

  if (!fs.existsSync(absPath)) {
    return { isPromoOutro: false, score: 0, reasons: [] };
  }

  const ext = path.extname(absPath).toLowerCase();
  const isVideo = ['.mp4', '.mov', '.webm', '.mkv'].includes(ext);
  let inspectPath = absPath;
  let tempFrame = null;

  if (isVideo) {
    const os = require('os');
    tempFrame = path.join(os.tmpdir(), `omni_outro_chk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`);
    inspectPath = extractSingleFrameFromVideo(absPath, tempFrame);
    if (!inspectPath) return { isPromoOutro: false, score: 0, reasons: [] };
  }

  let localWorker = worker;
  let ownsWorker = false;
  try {
    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    if (!localWorker) {
      const Tesseract = require('tesseract.js');
      localWorker = await Tesseract.createWorker('eng');
      ownsWorker = true;
    }

    const img = await loadImage(inspectPath);
    const scale = Math.min(1.0, 960 / Math.max(img.width, 1));
    const sw = Math.round(img.width * scale);
    const sh = Math.round(img.height * scale);

    // 1. Run OCR on downscaled slide (plus dark-inverted pass for white-on-black promo cards)
    const c = createCanvas(sw, sh);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, sw, sh);

    const cInv = createCanvas(sw, sh);
    const ctxInv = cInv.getContext('2d');
    ctxInv.drawImage(c, 0, 0);
    const invData = ctxInv.getImageData(0, 0, sw, sh);
    const d = invData.data;
    for (let i = 0; i < d.length; i += 4) {
      const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const v = luma > 135 ? 0 : 255;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    ctxInv.putImageData(invData, 0, 0);

    let fullText = '';
    try {
      const r1 = await localWorker.recognize(cInv.toBuffer('image/png'));
      fullText += ' ' + (r1.data?.text || '');
    } catch (_) {}
    try {
      const r2 = await localWorker.recognize(c.toBuffer('image/png'));
      fullText += ' ' + (r2.data?.text || '');
    } catch (_) {}

    const normText = fullText.replace(/\s+/g, ' ').trim();
    let score = 0;
    const reasons = [];

    for (const pat of PROMO_OUTRO_PATTERNS) {
      if (pat.re.test(normText)) {
        score += pat.weight;
        reasons.push(pat.label);
      }
    }

    // Check competitor brand / handle self-promotion density (e.g. "EVOLVING AI" appearing multiple times on promo card)
    const rawHandle = String(sourceUsername || '').toLowerCase().replace(/^@+/, '').trim();
    const brandVariants = new Set();
    if (rawHandle.length >= 4) {
      brandVariants.add(rawHandle.replace(/[^a-z0-9]/g, ''));
      const spaced = rawHandle.replace(/[._-]+/g, ' ').trim();
      if (spaced.length >= 4) brandVariants.add(spaced);
      const firstPart = rawHandle.split(/[._-]+/)[0];
      if (firstPart && firstPart.length >= 5) brandVariants.add(firstPart);
    }
    for (const ex of extraCompetitorTerms) {
      const cleanEx = String(ex || '').toLowerCase().trim();
      if (cleanEx.length >= 4) brandVariants.add(cleanEx);
    }

    const lowerNorm = normText.toLowerCase();
    let maxBrandHits = 0;
    for (const bv of brandVariants) {
      const esc = bv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = lowerNorm.match(new RegExp(esc, 'g'));
      if (m && m.length > maxBrandHits) maxBrandHits = m.length;
    }
    if (maxBrandHits >= 2 && score >= 3) {
      score += 3;
      reasons.push(`competitor_brand_repeated(x${maxBrandHits})`);
    } else if (maxBrandHits >= 1 && score >= 4) {
      score += 2;
      reasons.push('competitor_brand_with_cta');
    }

    // Visual CTA button check in bottom 24% of slide (bright solid pill button like "Subscribe for Free ->")
    const botY0 = Math.round(sh * 0.76);
    const rawImg = ctx.getImageData(0, 0, sw, sh).data;
    const botDom = findDominantHueInRegion(rawImg, sw, sh, 0, botY0, sw, sh);
    if (botDom.found && botDom.satRatio >= 0.035 && botDom.satRatio <= 0.30 && botDom.dominance >= 0.70 && score >= 2) {
      score += 2;
      reasons.push('visual_cta_button');
    }

    return {
      isPromoOutro: score >= 4,
      score,
      reasons,
      ocrSnippet: normText.slice(0, 220)
    };
  } catch (err) {
    console.warn(`[Carousel Brand Swapper] Promo outro check notice: ${err.message}`);
    return { isPromoOutro: false, score: 0, reasons: [], error: err.message };
  } finally {
    if (tempFrame && fs.existsSync(tempFrame)) {
      try { fs.unlinkSync(tempFrame); } catch (_) {}
    }
    if (ownsWorker && localWorker) {
      try { await localWorker.terminate(); } catch (_) {}
    }
  }
}

/**
 * Replaces competitor branding AND themes static editorial headlines on VIDEO slides (.mp4) inside carousels:
 * - Inner video slides (e.g. @evolving.ai Slides 2-18): swaps top/bottom corner profile headers -> OUR brand + handle
 * - Front/Cover video slides (Slide 1 = .mp4 with moving top video + static ──── BRAND ──── headline card below):
 *   replaces divider bar with ──── CULT INFORMATION ──── (#CCFF00 lines) AND recolors/highlights the static bottom
 *   headline into our page's theme color via a feathered transparent PNG overlay (100% original video motion + audio preserved!).
 */
async function brandSwapVideoSlide(videoPath, options = {}) {
  const {
    sourceUsername = '',
    page = {},
    worker = null,
    outputDir = null,
    brandText = null,
    isCoverSlide = false,
    extraCompetitorTerms = []
  } = options;
  const publicDir = path.join(__dirname, '..', '..', 'public');
  const absPath = (path.isAbsolute(videoPath) && fs.existsSync(videoPath))
    ? videoPath
    : path.join(publicDir, String(videoPath || '').replace(/^[/\\]+/, ''));

  if (!fs.existsSync(absPath)) {
    return { swapped: false, outputPath: videoPath, detections: [] };
  }

  const os = require('os');
  const { spawnSync } = require('child_process');
  const tmpId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const framePath = path.join(os.tmpdir(), `omni_vidslide1_${tmpId}.jpg`);
  const framePath2 = path.join(os.tmpdir(), `omni_vidslide2_${tmpId}.jpg`);
  const patchPath = path.join(os.tmpdir(), `omni_vidpatch_${tmpId}.png`);

  let localWorker = worker;
  let ownsWorker = false;

  try {
    const extracted = extractSingleFrameFromVideo(absPath, framePath, 0.35);
    if (!extracted) return { swapped: false, outputPath: absPath, detections: [] };
    const extracted2 = extractSingleFrameFromVideo(absPath, framePath2, 1.6);

    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    if (!localWorker) {
      const Tesseract = require('tesseract.js');
      localWorker = await Tesseract.createWorker('eng');
      ownsWorker = true;
    }

    const img = await loadImage(extracted);
    const W = img.width;
    const H = img.height;
    const uiScale = Math.max(0.65, W / 1080);

    const srcCanvas = createCanvas(W, H);
    const srcCtx = srcCanvas.getContext('2d');
    srcCtx.drawImage(img, 0, 0, W, H);
    const srcData = srcCtx.getImageData(0, 0, W, H).data;

    let frame2Data = null;
    if (extracted2 && fs.existsSync(extracted2)) {
      try {
        const img2 = await loadImage(extracted2);
        const c2 = createCanvas(W, H);
        const ctx2 = c2.getContext('2d');
        ctx2.drawImage(img2, 0, 0, W, H);
        frame2Data = ctx2.getImageData(0, 0, W, H).data;
      } catch (_) {}
    }

    const hasTarget = Boolean(sourceUsername || extraCompetitorTerms.length > 0);
    const detections = hasTarget
      ? await detectSourceBrandLocationsOnSlide(img, sourceUsername, localWorker, extraCompetitorTerms)
      : [];

    // Also check symmetrical divider-bar cover lockups on video cover slides (e.g. ──── EVOLVING [AI] ──── / ──── TECHNOLOGY ────)
    if (detections.length === 0 && isCoverSlide) {
      const dividerRows = findHorizontalDividerCandidateRows(img);
      const geomLockup = detectStandaloneDividerBarLockup(srcData, W, H, dividerRows);
      if (geomLockup) detections.push(geomLockup);
    }

    const cornerDets = detections.filter(d => d.bbox.y1 <= H * 0.16 || d.bbox.y0 >= H * 0.86);
    const midDets = detections.filter(d => d.bbox.y1 > H * 0.16 && d.bbox.y0 < H * 0.86);

    // Check if any mid-slide detection sits on an editorial cover divider bar
    let coverDivider = null;
    let coverDividerDet = null;
    for (const md of midDets) {
      const div = detectDividerBarAroundBox(srcData, W, H, md.bbox);
      if (div.found) {
        coverDivider = div;
        coverDividerDet = md;
        md.hasDivider = true;
        break;
      }
    }

    const patchCanvas = createCanvas(W, H);
    const pctx = patchCanvas.getContext('2d');
    const themeAccent = resolveThemeAccent(page, options.accentHex || null);
    const rawBrandLabel = (
      brandText ||
      page.brand_display_name ||
      page.name ||
      (page.handle ? page.handle.replace(/^@+/, '').replace(/_/g, ' ') : 'CULT INFORMATION')
    ).trim().toUpperCase();
    const handleLabel = page.handle ? (page.handle.startsWith('@') ? page.handle : `@${page.handle}`) : '';

    let madeVisualChange = false;
    let themeRecolor = { recolored: false, mode: 'none' };
    const appliedDets = [];

    // 1. Handle Cover-Video Divider Bar & Static Editorial Headline Panel (Slide 1 = .mp4!)
    if (coverDivider && coverDividerDet) {
      const workCanvas = createCanvas(W, H);
      const wctx = workCanvas.getContext('2d');
      wctx.drawImage(img, 0, 0, W, H);

      const lineEraseHalfH = Math.max(5, Math.round(6 * uiScale));
      eraseRegionCleanly(wctx, W, H, coverDivider.lineLeftX - Math.round(6 * uiScale), coverDivider.lineY - lineEraseHalfH, coverDivider.lineRightX + Math.round(6 * uiScale), coverDivider.lineY + lineEraseHalfH);
      const tightHalfH = Math.round(16 * uiScale);
      const eraseX0 = typeof coverDivider.gapLeftX === 'number'
        ? Math.min(coverDividerDet.bbox.x0 - Math.round(10 * uiScale), coverDivider.gapLeftX - Math.round(6 * uiScale))
        : coverDividerDet.bbox.x0 - Math.round(10 * uiScale);
      const eraseX1 = typeof coverDivider.gapRightX === 'number'
        ? Math.max(coverDividerDet.bbox.x1 + Math.round(10 * uiScale), coverDivider.gapRightX + Math.round(6 * uiScale))
        : coverDividerDet.bbox.x1 + Math.round(10 * uiScale);
      const bgStats = eraseRegionCleanly(wctx, W, H, eraseX0, coverDivider.lineY - tightHalfH, eraseX1, coverDivider.lineY + tightHalfH);

      const isDarkBg = bgStats.luma < 145;
      const textColor = isDarkBg ? '#FFFFFF' : '#111111';
      const fontSize = Math.round(24 * uiScale);
      const tracking = Math.max(1.8 * uiScale, Math.round(fontSize * 0.10));

      wctx.save();
      wctx.font = `900 ${fontSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
      wctx.fillStyle = textColor;
      wctx.textBaseline = 'middle';
      if (isDarkBg) {
        wctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        wctx.shadowBlur = Math.round(8 * uiScale);
        wctx.shadowOffsetY = Math.round(2 * uiScale);
      }

      const anchorX = Math.round(W / 2);
      const anchorY = coverDivider.lineY;
      const measured = drawTrackedText(wctx, rawBrandLabel, anchorX, anchorY, tracking, 'center');
      const barGap = Math.round(22 * uiScale);
      const leftEnd = Math.round(measured.leftX - barGap);
      const rightStart = Math.round(measured.rightX + barGap);

      wctx.shadowBlur = Math.round(6 * uiScale);
      wctx.strokeStyle = isDarkBg ? themeAccent.hex : textColor;
      wctx.lineWidth = Math.max(2.5, 3.0 * uiScale);
      wctx.lineCap = 'round';
      if (leftEnd > coverDivider.lineLeftX + Math.round(12 * uiScale)) {
        wctx.beginPath();
        wctx.moveTo(coverDivider.lineLeftX, anchorY);
        wctx.lineTo(leftEnd, anchorY);
        wctx.stroke();
      }
      if (coverDivider.lineRightX > rightStart + Math.round(12 * uiScale)) {
        wctx.beginPath();
        wctx.moveTo(rightStart, anchorY);
        wctx.lineTo(coverDivider.lineRightX, anchorY);
        wctx.stroke();
      }
      wctx.restore();

      const bottomIsStatic = isRegionTemporallyStatic(srcData, frame2Data, W, H, coverDivider.lineY + 12, H);
      if (bottomIsStatic && options.recolorHeadlineAccent !== false) {
        themeRecolor = await recolorEditorialHeadlineTheme(wctx, img, W, H, {
          dividerInfo: coverDivider,
          worker: localWorker,
          page,
          themeAccent
        });
      }

      // Copy ONLY the static bottom card (or tight divider strip if motion occurs below) onto transparent patchCanvas
      // with a clean top edge alpha feather so the moving video above plays 100% smoothly!
      const stripTop = Math.max(0, coverDivider.lineY - Math.round(22 * uiScale));
      const stripBot = bottomIsStatic ? H : Math.min(H, coverDivider.lineY + Math.round(22 * uiScale));
      const stripH = stripBot - stripTop;
      const stripImg = wctx.getImageData(0, stripTop, W, stripH);
      const sd = stripImg.data;
      const featherPx = Math.min(16, Math.round(14 * uiScale));
      for (let y = 0; y < featherPx && y < stripH; y++) {
        const a = Math.round(((y + 1) / (featherPx + 1)) * 255);
        for (let x = 0; x < W; x++) {
          sd[(y * W + x) * 4 + 3] = a;
        }
      }
      pctx.putImageData(stripImg, 0, stripTop);
      appliedDets.push(coverDividerDet);
      madeVisualChange = true;
    } else if (options.recolorHeadlineAccent !== false) {
      // ALL video slides (Cover AND Inner Slides 2..N!):
      // Automatically detect static bottom editorial headlines (e.g. @technology blue highlights or @evolving.ai all-white headlines
      // sitting below a framed moving video card!) and theme-recolor strictly that static headline block into our theme color (#CCFF00)!
      const workCanvas = createCanvas(W, H);
      const wctx = workCanvas.getContext('2d');
      wctx.drawImage(img, 0, 0, W, H);
      const candidateRecolor = await recolorEditorialHeadlineTheme(wctx, img, W, H, {
        worker: localWorker,
        page,
        themeAccent
      });
      if (candidateRecolor.recolored) {
        const blockTop = Math.max(Math.round(H * 0.50), (candidateRecolor.blockY0 || Math.round(H * 0.64)) - Math.round(8 * uiScale));
        // Only overlay if the detected headline block is temporally static (never freezes moving full-screen video!)
        if (isRegionTemporallyStatic(srcData, frame2Data, W, H, blockTop, H)) {
          themeRecolor = candidateRecolor;
          const stripH = H - blockTop;
          const stripImg = wctx.getImageData(0, blockTop, W, stripH);
          const sd = stripImg.data;
          const featherPx = Math.min(12, Math.round(10 * uiScale));
          for (let y = 0; y < featherPx && y < stripH; y++) {
            const a = Math.round(((y + 1) / (featherPx + 1)) * 255);
            for (let x = 0; x < W; x++) sd[(y * W + x) * 4 + 3] = a;
          }
          pctx.putImageData(stripImg, 0, blockTop);
          madeVisualChange = true;
        }
      }
    }

    // 2. Handle Corner Profile Headers / Watermarks (top-left, top-right, bottom-left, bottom-right)
    // Uses pixel-accurate outward expansion (swallows circular avatar + "AI" + blue checkmark)
    // AND zero-seam gradient-feathered patch so ZERO rectangular edit box appears over diagonal dark backgrounds!
    if (cornerDets.length > 0) {
      const mergedCorners = mergeCornerHeaderDetections(cornerDets, W, H);
      for (const mc of mergedCorners) {
        const haloCheck = sampleHaloStats(srcData, W, H, mc.bbox.x0, mc.bbox.y0, mc.bbox.x1, mc.bbox.y1);
        const shouldExpand = Boolean(mc.isProfileHeader || haloCheck.isSolid);
        const expanded = shouldExpand
          ? expandCornerHeaderBounds(srcData, W, H, mc.bbox, uiScale)
          : {
              x0: Math.max(0, mc.bbox.x0 - Math.round(10 * uiScale)),
              y0: Math.max(0, mc.bbox.y0 - Math.round(7 * uiScale)),
              x1: Math.min(W - 1, mc.bbox.x1 + Math.round(10 * uiScale)),
              y1: Math.min(H - 1, mc.bbox.y1 + Math.round(7 * uiScale)),
              expandedByAvatar: false
            };
        const erased = buildSeamlessCornerErasePatch(srcData, W, H, expanded, uiScale);
        pctx.drawImage(erased.patchCanvas, erased.x0, erased.y0);

        const isDarkBg = erased.meanLuma < 145;
        const centerX = (mc.bbox.x0 + mc.bbox.x1) / 2;
        const isRight = centerX >= W * 0.50;
        const isTwoLine = Boolean(mc.isProfileHeader && handleLabel);

        const anchorX = isRight
          ? Math.min(W - Math.round(20 * uiScale), expanded.x1 - Math.round(6 * uiScale))
          : Math.max(Math.round(20 * uiScale), expanded.x0 + Math.round(6 * uiScale));
        const midY = Math.round((expanded.y0 + expanded.y1) / 2);

        pctx.save();
        pctx.textAlign = isRight ? 'right' : 'left';
        pctx.textBaseline = 'middle';

        if (isTwoLine) {
          const titleSize = Math.round(24 * uiScale);
          const handleSize = Math.round(17 * uiScale);
          pctx.font = `900 ${titleSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
          pctx.fillStyle = isDarkBg ? '#FFFFFF' : '#111111';
          pctx.fillText(rawBrandLabel, anchorX, midY - Math.round(10 * uiScale));

          pctx.font = `700 ${handleSize}px "RobotoBold", "Segoe UI", Arial, sans-serif`;
          pctx.fillStyle = isDarkBg ? themeAccent.hex : '#333333';
          pctx.fillText(handleLabel, anchorX, midY + Math.round(14 * uiScale));
        } else {
          const fontSize = Math.round(21 * uiScale);
          const tracking = Math.max(1.5 * uiScale, Math.round(fontSize * 0.10));
          pctx.font = `900 ${fontSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
          pctx.fillStyle = isDarkBg ? '#FFFFFF' : '#111111';
          drawTrackedText(pctx, rawBrandLabel, anchorX, Math.round((mc.bbox.y0 + mc.bbox.y1) / 2), tracking, isRight ? 'right' : 'left');
        }
        pctx.restore();
      }

      appliedDets.push(...cornerDets);
      madeVisualChange = true;
    }

    if (!madeVisualChange) {
      return { swapped: false, isVideo: true, outputPath: absPath, detections: [], themeRecolor };
    }

    fs.writeFileSync(patchPath, patchCanvas.toBuffer('image/png'));

    const dir = outputDir || path.dirname(absPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(absPath, path.extname(absPath));
    const slugTag = (page.slug || 'branded').replace(/[^a-z0-9_-]/gi, '');
    const outPath = path.join(dir, `${base}_${slugTag}_branded.mp4`);

    const ff = spawnSync('ffmpeg', [
      '-y', '-i', absPath, '-i', patchPath,
      '-filter_complex', '[0:v][1:v]overlay=0:0:format=auto',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p',
      '-c:a', 'copy', '-movflags', '+faststart',
      outPath
    ], { stdio: 'pipe', timeout: 60000 });

    if (ff.status === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 2000) {
      return {
        swapped: true,
        isVideo: true,
        outputPath: outPath,
        themeAccent: themeAccent.hex,
        themeRecolor,
        detections: appliedDets.map(d => ({ zone: d.zone, matchedText: d.text, score: +d.score.toFixed(2), hasDivider: Boolean(d.hasDivider), bbox: d.bbox }))
      };
    }
    return { swapped: false, isVideo: true, outputPath: absPath, detections: [], themeRecolor };
  } catch (err) {
    console.warn(`[Carousel Brand Swapper] Video slide swap notice (${path.basename(absPath)}): ${err.message}`);
    return { swapped: false, isVideo: true, outputPath: absPath, detections: [], error: err.message };
  } finally {
    if (fs.existsSync(framePath)) { try { fs.unlinkSync(framePath); } catch (_) {} }
    if (fs.existsSync(framePath2)) { try { fs.unlinkSync(framePath2); } catch (_) {} }
    if (fs.existsSync(patchPath)) { try { fs.unlinkSync(patchPath); } catch (_) {} }
    if (ownsWorker && localWorker) {
      try { await localWorker.terminate(); } catch (_) {}
    }
  }
}

/**
 * Processes ALL slides of an Instagram carousel (or single photo post) in one fast pass:
 * 1. Automatically detects & DROPS trailing competitor promo/newsletter/app/follow-us outro slides (e.g. @evolving.ai Slide 19, @technology Slide 5)
 * 2. Replaces the source page's handle/logo/divider-bar across photo AND video slides with OUR destination page's brand
 * 3. Universally transforms competitor headline colors (or all-white headlines) into OUR destination page's theme color (#CCFF00, etc.)
 */
async function brandSwapCarouselSlides(mediaPaths = [], options = {}) {
  if (!Array.isArray(mediaPaths) || mediaPaths.length === 0) {
    return { mediaPaths: [], swappedCount: 0, recoloredCount: 0, droppedPromoSlides: [], slideReports: [] };
  }

  const {
    sourceUsername = '',
    page = {},
    outputDir = null,
    brandText = null,
    dropPromoOutros = true,
    maxSlides = 10
  } = options;
  const themeAccent = resolveThemeAccent(page, options.accentHex || null);

  let worker = null;
  const updatedPaths = [];
  const slideReports = [];
  const droppedPromoSlides = [];
  let swappedCount = 0;
  let recoloredCount = 0;

  try {
    const Tesseract = require('tesseract.js');
    worker = await Tesseract.createWorker('eng');

    // Step 1: Universal Trailing Promo/Outro Slide Filter (walks backward from last slide, NEVER drops Slide 1!)
    let activePaths = [...mediaPaths];
    if (dropPromoOutros && activePaths.length >= 2) {
      while (activePaths.length >= 2) {
        const lastIdx = activePaths.length - 1;
        const lastPath = activePaths[lastIdx];
        const promoChk = await analyzeSlideForPromoOutro(lastPath, {
          sourceUsername,
          worker,
          extraCompetitorTerms: options.extraCompetitorTerms || []
        });
        if (promoChk.isPromoOutro) {
          console.log(`[Carousel Brand Swapper] 🚫 Slide ${lastIdx + 1}/${mediaPaths.length} DROPPED — Competitor Promo/Outro detected (score=${promoChk.score}: ${promoChk.reasons.join(', ')})`);
          droppedPromoSlides.push({
            slideIndex: lastIdx + 1,
            originalPath: lastPath,
            score: promoChk.score,
            reasons: promoChk.reasons,
            ocrSnippet: promoChk.ocrSnippet
          });
          activePaths.pop();
        } else {
          break; // Stop immediately on the first genuine content slide
        }
      }
    }

    // Respect Instagram's 10-item carousel publishing cap so we don't waste compute on slides 11..18
    if (typeof maxSlides === 'number' && maxSlides > 0 && activePaths.length > maxSlides) {
      console.log(`[Carousel Brand Swapper] ✂️ Capping carousel to first ${maxSlides} publishable slides (from ${activePaths.length} content slides).`);
      activePaths = activePaths.slice(0, maxSlides);
    }

    console.log(`[Carousel Brand Swapper] 🔍 Scanning ${activePaths.length} slide(s)${sourceUsername ? ` from @${sourceUsername}` : ''} -> Rebranding for ${page.name || page.handle || 'Destination Page'} (Theme Accent: ${themeAccent.hex})...`);

    for (let i = 0; i < activePaths.length; i++) {
      const slidePath = activePaths[i];
      const isVidSlide = /\.(mp4|mov|webm|mkv)$/i.test(String(slidePath || ''));

      const res = isVidSlide
        ? await brandSwapVideoSlide(slidePath, {
            sourceUsername,
            page,
            worker,
            outputDir,
            brandText,
            isCoverSlide: i === 0,
            accentHex: options.accentHex || null,
            recolorHeadlineAccent: options.recolorHeadlineAccent,
            extraCompetitorTerms: options.extraCompetitorTerms || []
          })
        : await brandSwapSingleSlide(slidePath, {
            sourceUsername,
            page,
            worker,
            outputDir,
            brandText,
            accentHex: options.accentHex || null,
            recolorHeadlineAccent: options.recolorHeadlineAccent,
            extraCompetitorTerms: options.extraCompetitorTerms || []
          });

      if (res.swapped) {
        swappedCount++;
        const recolorTag = res.themeRecolor?.recolored
          ? ` + Headline themed ${res.themeRecolor.sourceHue !== null ? `${res.themeRecolor.sourceHue}°` : 'white'} -> ${res.themeRecolor.targetHex} (${res.themeRecolor.mode})`
          : '';
        if (res.themeRecolor?.recolored) recoloredCount++;
        console.log(`[Carousel Brand Swapper] ✅ Slide ${i + 1}/${activePaths.length}: Replaced ${res.detections.length} competitor mark(s) [${res.detections.map(d => `${d.matchedText}@${d.zone}`).join(', ')}]${recolorTag}`);
      } else {
        console.log(`[Carousel Brand Swapper] ℹ️ Slide ${i + 1}/${activePaths.length}: Clean slide (no competitor mark or colored headline found).`);
      }

      updatedPaths.push(res.outputPath || slidePath);
      slideReports.push({ slideIndex: i + 1, ...res });
    }
  } catch (err) {
    console.warn(`[Carousel Brand Swapper] Pipeline notice: ${err.message}`);
    return { mediaPaths: [...mediaPaths], swappedCount, recoloredCount, droppedPromoSlides, slideReports };
  } finally {
    if (worker) {
      try { await worker.terminate(); } catch (_) {}
    }
  }

  return {
    mediaPaths: updatedPaths,
    swappedCount,
    recoloredCount,
    droppedPromoSlides,
    themeAccent: themeAccent.hex,
    slideReports
  };
}

module.exports = {
  brandSwapCarouselSlides,
  brandSwapSingleSlide,
  brandSwapVideoSlide,
  analyzeSlideForPromoOutro,
  matchCompetitorHandleWords,
  detectDividerBarAroundBox,
  eraseRegionCleanly,
  resolveThemeAccent,
  recolorEditorialHeadlineTheme,
  selectEditorialPowerWords,
  rgbToHsl,
  hslToRgb
};
