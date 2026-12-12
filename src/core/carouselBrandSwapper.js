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
    informative_cult: { hex: '#CCFF00', label: 'Cult Electric Lime' },
    clubbing: { hex: '#39FF14', label: 'Clubbing Cult Neon Green' },
    nightlife_party: { hex: '#FF007F', label: 'Electric Hot Pink' },
    movies: { hex: '#FFB703', label: 'Cinematic Gold' },
    fashion_editorial: { hex: '#D4AF37', label: 'Champagne Gold' },
    wealth_crypto: { hex: '#10B981', label: 'Emerald Mint' },
    psychology_depth: { hex: '#8B5CF6', label: 'Royal Violet' },
    ai_showcase: { hex: '#7C5CFF', label: 'Electric Indigo' },
    fitness_beast: { hex: '#EF4444', label: 'Crimson Red' },
    travel_cinema: { hex: '#F97316', label: 'Sunset Tangerine' },
    organizing_home: { hex: '#84A98C', label: 'Sage Green' },
    concert_tag: { hex: '#FFD23F', label: 'Stage Gold' },
    news_broadcast: { hex: '#FF1E2D', label: 'Broadcast Crimson' },
    gta6: { hex: '#F72585', label: 'Vice City Magenta' },
    cherry: { hex: '#FF3366', label: 'Cherry Rose' }
  };

  const explicitThemeKey = String(
    page.theme_style || page.brand_theme || page.niche_theme || page.template_preset || ''
  ).toLowerCase().trim();

  let theme = THEME_PALETTE[explicitThemeKey] ? explicitThemeKey : 'video_essay';
  if (!THEME_PALETTE[explicitThemeKey]) {
    try {
      const { resolvePageTheme } = require('../utils/ffmpegHelper');
      if (typeof resolvePageTheme === 'function') {
        theme = resolvePageTheme(page);
      }
    } catch (_) {}
  }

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
function remapHueInBox(data, W, H, x0, y0, x1, y1, sourceHue, targetAccent, hueTolerance = 52, opts = {}) {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(W, Math.ceil(x1));
  const ry1 = Math.min(H, Math.ceil(y1));
  const strictTextOnly = Boolean(opts && opts.strictTextOnly);
  let recoloredPx = 0;

  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const p = (y * W + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      if (chroma < (strictTextOnly ? 34 : 10)) continue;

      const luma = r * 0.299 + g * 0.587 + b * 0.114;
      if (strictTextOnly && (max < 115 || luma < 58)) continue;

      const hsl = rgbToHsl(r, g, b);
      if (hsl.s < (strictTextOnly ? 0.25 : 0.08)) continue;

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
  'BREAKING', 'SHOCKS', 'WARNS', 'WARNED', 'WARNING', 'LEAKED', 'LAUNCHED', 'REVEALED', 'REPLACES', 'EXPOSED',
  'CRYPTO', 'BITCOIN', 'STOCKS', 'MONEY', 'WEALTH', 'RICH', 'MILLIONAIRE', 'TECH', 'ANIME', 'CODING',
  'ENCRYPTION', 'BREAKTHROUGH', 'BREAKTHROUGHS', 'QUANTUM', 'SECURITY', 'UPGRADES', 'COMPANIES', 'BIGGEST',
  'CHIP', 'CHIPS', 'MODEL', 'MODELS', 'STARTUP', 'STARTUPS', 'DATA', 'CYBER', 'HACK', 'HACKED', 'PRIVACY',
  'GOVERNMENT', 'URGENT', 'CRITICAL', 'DISCOVERY', 'DISCOVERIES', 'REVOLUTION', 'SUPERINTELLIGENCE',
  'AUTONOMOUS', 'DRONE', 'DRONES', 'AIRCRAFT', 'SPACE', 'NUCLEAR', 'ENERGY', 'BATTERY', 'SEMICONDUCTOR'
]);

/**
 * Selects an aesthetically balanced ~32-36% ratio of high-impact keywords from an all-white editorial headline
 * (2-3 words for short headlines, 4-5 words for longer multi-line headlines, distributed evenly across lines
 * so top, middle, and punchline lines all breathe visually without clumping!).
 */
function selectEditorialPowerWords(words) {
  if (!Array.isArray(words) || words.length < 3) return [];

  // Assign visual line index to each word using vertical bbox positions so highlights spread cleanly across lines
  const avgH = words.reduce((s, w) => s + Math.max(12, (w.bbox?.y1 || 0) - (w.bbox?.y0 || 0)), 0) / words.length;
  const lineCenters = [];
  const lineOf = words.map(w => {
    const cy = w.bbox ? (w.bbox.y0 + w.bbox.y1) / 2 : 0;
    let found = -1;
    for (let li = 0; li < lineCenters.length; li++) {
      if (Math.abs(cy - lineCenters[li]) <= Math.max(18, avgH * 0.65)) {
        found = li;
        break;
      }
    }
    if (found === -1) {
      found = lineCenters.length;
      lineCenters.push(cy);
    }
    return found;
  });
  const totalLines = Math.max(1, lineCenters.length);
  const lineWordCounts = new Array(totalLines).fill(0);
  for (const li of lineOf) lineWordCounts[li]++;

  const scored = words.map((w, idx) => {
    const orig = String(w.text || '').trim();
    const raw = orig.toUpperCase();
    const clean = raw.replace(/[^A-Z0-9$%]/g, '');
    // Rescue OCR "Al" (sans-serif capital I misread as lowercase l) -> "AI"
    const alpha = /^Al[.,!?:'"]?$/.test(orig) ? 'AI' : raw.replace(/[^A-Z]/g, '');
    let score = 0;

    if (!clean || HEADLINE_STOP_WORDS.has(alpha)) {
      score = 0;
    } else if (/[$€£₹%]|\d/.test(clean)) {
      // Currency ($2,000), numbers (7, 3D, 100%, 8)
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

    // Slight boost for punchline words on the final line (e.g. "BREAKTHROUGHS")
    if (score >= 3 && totalLines >= 3 && lineOf[idx] === totalLines - 1) {
      score += 1;
    }

    return { ...w, idx, lineIdx: lineOf[idx], clean, alpha, score };
  });

  // Boost adjacent pairs of strong words on the SAME line (e.g. "ELON MUSK", "AI AGENTS", "TECH COMPANIES", "AI BREAKTHROUGHS")
  for (let i = 0; i < scored.length - 1; i++) {
    if (scored[i].score >= 4 && scored[i + 1].score >= 3 && scored[i].lineIdx === scored[i + 1].lineIdx) {
      scored[i].score += 1;
      scored[i + 1].score += 1;
    }
  }

  // Proportional aesthetic target count (~33% ratio):
  // 3-5 words -> 2 | 6-8 words -> 3 | 9-11 words -> 4 | 12-16 words -> 5 | 17+ words -> up to 6
  const n = words.length;
  let targetCount;
  if (n <= 5) targetCount = 2;
  else if (n <= 8) targetCount = 3;
  else if (n <= 11) targetCount = 4;
  else if (n <= 16) targetCount = 5;
  else targetCount = Math.min(6, Math.round(n * 0.32));

  const ranked = [...scored]
    .filter(w => w.score >= 2)
    .sort((a, b) => (b.score - a.score) || (a.idx - b.idx));

  const pickedIdx = new Set();
  const pickedPerLine = new Array(totalLines).fill(0);
  const selected = [];

  const canPick = (cand) => {
    if (pickedIdx.has(cand.idx)) return false;
    // Never create a run > 2 consecutive highlighted words
    let runLen = 1;
    for (let k = cand.idx - 1; pickedIdx.has(k); k--) runLen++;
    for (let k = cand.idx + 1; pickedIdx.has(k); k++) runLen++;
    if (runLen > 2) return false;
    // Keep per-line ratio clean: max 2 words on multi-word lines (and don't turn an entire 3+ word line neon)
    const lw = lineWordCounts[cand.lineIdx] || 1;
    const maxOnLine = lw <= 2 ? 1 : Math.min(2, Math.floor(lw * 0.67));
    if (pickedPerLine[cand.lineIdx] >= maxOnLine) return false;
    return true;
  };

  // Pass 1 (Line-Balanced Visual Rhythm): Pick 1 strongest power word per line first across multi-line headlines
  // so highlights flow cleanly from top -> middle -> bottom punchline instead of clumping on top lines!
  if (totalLines >= 3) {
    for (const cand of ranked) {
      if (selected.length >= targetCount) break;
      if (pickedPerLine[cand.lineIdx] > 0) continue;
      if (!canPick(cand)) continue;
      pickedIdx.add(cand.idx);
      pickedPerLine[cand.lineIdx]++;
      selected.push(cand);
    }
  }

  // Pass 2: Fill remaining slots up to targetCount with highest-scoring power words (preserving <=2 run & per-line cap)
  for (const cand of ranked) {
    if (selected.length >= targetCount) break;
    if (!canPick(cand)) continue;
    pickedIdx.add(cand.idx);
    pickedPerLine[cand.lineIdx]++;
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
 * Detects & highlights power words inside an all-white editorial headline region (e.g. @evolving.ai, news summary cards)
 * into our destination page's signature theme color while preserving exact font typography & anti-aliasing.
 * STRICTLY verifies per-word dark backdrop halo so black text on white/cream paper cards (like tweets/articles)
 * is NEVER tinted!
 */
async function tintAllWhiteHeadlineRegion(data, img, W, H, hy0, hy1, worker, themeAccent, preferredKeywords = []) {
  if (!worker || (hy1 - hy0) < 60) return { recolored: false };

  // Verify dark editorial backdrop (median dark pixels in region >= 38%) so we never tint white clouds/shirts in bright photos
  let darkPx = 0, samplePx = 0;
  for (let y = hy0; y < hy1; y += 3) {
    for (let x = 0; x < W; x += 3) {
      const p = (y * W + x) * 4;
      const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
      if (luma < 55) darkPx++;
      samplePx++;
    }
  }
  if (samplePx === 0 || (darkPx / samplePx) < 0.38) return { recolored: false };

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
  const maxHeadlineH = Math.round(H * 0.14);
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
      if (!(w.clean.length >= 1 && bh >= minHeadlineH && bh <= maxHeadlineH && bw >= 12 && w.confidence >= 45)) {
        return false;
      }
      // CRITICAL WHITE-CARD GUARD: Verify THIS word sits on a dark background (white letters on dark card),
      // NOT black letters printed on a white/cream card (e.g. Substack/Twitter article card "Frontier, Part 2")!
      const halo = sampleHaloStats(data, W, H, w.bbox.x0, w.bbox.y0, w.bbox.x1, w.bbox.y1);
      if (halo.luma >= 82) return false;

      let darkInBox = 0, brightInBox = 0, totInBox = 0;
      for (let y = Math.max(0, w.bbox.y0); y < Math.min(H, w.bbox.y1); y++) {
        for (let x = Math.max(0, w.bbox.x0); x < Math.min(W, w.bbox.x1); x++) {
          const p = (y * W + x) * 4;
          const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
          totInBox++;
          if (luma < 65) darkInBox++;
          else if (luma > 160) brightInBox++;
        }
      }
      if (totInBox === 0) return false;
      const darkRatio = darkInBox / totInBox;
      const brightRatio = brightInBox / totInBox;
      return darkRatio >= 0.18 && brightRatio >= 0.12 && brightRatio <= 0.78;
    });

  if (candidates.length < 3) return { recolored: false };

  // Filter out tiny footer CTA lines (e.g. "SWIPE FOR MORE", "STEAL THE 10 PROMPTS ->") by comparing against headline height
  const heights = candidates.map(w => w.bbox.y1 - w.bbox.y0).sort((a, b) => b - a);
  const topQuartileH = heights[Math.floor(heights.length * 0.25)] || heights[0];
  const headlineWords = candidates.filter(w => (w.bbox.y1 - w.bbox.y0) >= topQuartileH * 0.60);

  if (headlineWords.length < 3) return { recolored: false };

  // Honor Gemini Vision preferredKeywords if provided, falling back to deterministic selectEditorialPowerWords
  let selected = [];
  if (Array.isArray(preferredKeywords) && preferredKeywords.length > 0) {
    const prefSet = new Set(
      preferredKeywords
        .flatMap(k => String(k || '').toUpperCase().split(/\s+/))
        .map(t => t.replace(/[^A-Z0-9$%]/g, ''))
        .filter(t => t.length >= 2)
    );
    selected = headlineWords.filter(w => prefSet.has(w.clean.toUpperCase()));
  }
  if (selected.length < 2) {
    selected = selectEditorialPowerWords(headlineWords);
  }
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
      recoloredBoxes: selected.map(sw => ({
        x0: Math.max(0, sw.bbox.x0 - 4),
        y0: Math.max(0, sw.bbox.y0 - 4),
        x1: Math.min(W, sw.bbox.x1 + 4),
        y1: Math.min(H, sw.bbox.y1 + 4)
      })),
      words: selected.map(w => w.text)
    };
  }
  return { recolored: false };
}

/**
 * Scans a confirmed editorial headline line's horizontal strip [scanX0..scanX1, lineY0..lineY1] for
 * isolated colored glyph clusters (e.g. short blue digits "41", "22", "30" or bright-wall words like "AMAZON")
 * that OCR may have missed, verifying vertical text-boundedness so continuous blue shirts/walls are NEVER touched!
 */
function findTextBoundedHueClustersOnLine(data, W, H, lineY0, lineY1, scanX0, scanX1, targetHue, hueTol = 38) {
  const y0 = Math.max(0, Math.floor(lineY0));
  const y1 = Math.min(H, Math.ceil(lineY1));
  const x0 = Math.max(0, Math.floor(scanX0));
  const x1 = Math.min(W, Math.ceil(scanX1));
  const lh = y1 - y0;
  if (lh < 14 || x1 - x0 < 12) return [];

  const isVividTarget = (x, y) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return false;
    const p = (y * W + x) * 4;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    if (max < 130 || chroma < 58) return false;
    const hsl = rgbToHsl(r, g, b);
    return hsl.s >= 0.44 && hueDistance(hsl.h, targetHue) <= hueTol;
  };

  // Build per-column vivid-pixel count inside the text band
  const colCounts = new Int32Array(x1 - x0);
  for (let x = x0; x < x1; x++) {
    let cnt = 0;
    for (let y = y0; y < y1; y++) {
      if (isVividTarget(x, y)) cnt++;
    }
    colCounts[x - x0] = cnt;
  }

  // Group horizontal runs separated by small letter gaps (<= 0.42 * lh)
  const maxLetterGap = Math.max(8, Math.round(lh * 0.42));
  const clusters = [];
  let inRun = false;
  let runStart = 0;
  let lastActive = 0;

  for (let i = 0; i < colCounts.length; i++) {
    if (colCounts[i] >= Math.max(3, Math.round(lh * 0.12))) {
      if (!inRun) {
        inRun = true;
        runStart = i;
      }
      lastActive = i;
    } else if (inRun && (i - lastActive) > maxLetterGap) {
      clusters.push({ x0: x0 + runStart, x1: x0 + lastActive + 1 });
      inRun = false;
    }
  }
  if (inRun) clusters.push({ x0: x0 + runStart, x1: x0 + lastActive + 1 });

  const verified = [];
  for (const cl of clusters) {
    const cw = cl.x1 - cl.x0;
    if (cw < Math.max(12, Math.round(lh * 0.35)) || cw > W * 0.65) continue;

    // Extract the primary contiguous vertical text band inside [y0..y1] so disconnected background
    // glow below/above a line (e.g. bright window reflection under "ELON") never inflates the box or border!
    const rowCounts = new Int32Array(lh);
    for (let y = y0; y < y1; y++) {
      let rCnt = 0;
      for (let x = cl.x0; x < cl.x1; x++) {
        if (isVividTarget(x, y)) rCnt++;
      }
      rowCounts[y - y0] = rCnt;
    }
    const minRowPx = Math.max(2, Math.round(cw * 0.03));
    let bestBand = null;
    let curStart = -1;
    let curEnd = -1;
    let curHits = 0;
    let emptyGap = 0;
    const flushBand = () => {
      if (curStart >= 0 && curHits > (bestBand ? bestBand.hits : 0)) {
        bestBand = { y0: y0 + curStart, y1: y0 + curEnd + 1, hits: curHits };
      }
      curStart = -1;
      curEnd = -1;
      curHits = 0;
      emptyGap = 0;
    };
    for (let ry = 0; ry < lh; ry++) {
      if (rowCounts[ry] >= minRowPx) {
        if (curStart < 0) curStart = ry;
        curEnd = ry;
        curHits += rowCounts[ry];
        emptyGap = 0;
      } else if (curStart >= 0) {
        emptyGap++;
        if (emptyGap >= 4) flushBand();
      }
    }
    flushBand();
    if (!bestBand) continue;

    const bandY0 = bestBand.y0;
    const bandY1 = bestBand.y1;
    const bandH = Math.max(1, bandY1 - bandY0);
    const insideHits = bestBand.hits;
    const insideDensity = insideHits / Math.max(1, cw * bandH);
    if (insideHits < 35 || insideDensity < 0.08 || bandH < 12) continue;

    // Check tight margin strips immediately above (bandY0-12..bandY0-2) and below (bandY1+2..bandY1+12):
    // Real headline glyphs sit in an isolated horizontal band (aboveDensity & belowDensity near zero),
    // whereas continuous blue walls/shirts continue smoothly both above AND below the band!
    let aboveHits = 0, aboveTotal = 0;
    let belowHits = 0, belowTotal = 0;
    const marginH = Math.max(10, Math.min(24, Math.round(bandH * 0.34)));
    const aboveY0 = Math.max(0, bandY0 - marginH - 2);
    const aboveY1 = Math.max(0, bandY0 - 2);
    const belowY0 = Math.min(H, bandY1 + 2);
    const belowY1 = Math.min(H, bandY1 + marginH + 2);
    for (let x = cl.x0; x < cl.x1; x += 2) {
      for (let y = aboveY0; y < aboveY1; y += 2) {
        aboveTotal++;
        if (isVividTarget(x, y)) aboveHits++;
      }
      for (let y = belowY0; y < belowY1; y += 2) {
        belowTotal++;
        if (isVividTarget(x, y)) belowHits++;
      }
    }
    const aboveDensity = aboveTotal > 0 ? (aboveHits / aboveTotal) : 0;
    const belowDensity = belowTotal > 0 ? (belowHits / belowTotal) : 0;
    const avgBorderDensity = (aboveDensity + belowDensity) / 2;
    const minBorderDensity = Math.min(aboveDensity, belowDensity);
    if (minBorderDensity > 0.14) continue;
    if (avgBorderDensity > insideDensity * 0.55 && avgBorderDensity > 0.16 && minBorderDensity > 0.05) continue;

    verified.push({
      x0: cl.x0,
      y0: Math.max(y0, bandY0 - 2),
      x1: cl.x1,
      y1: Math.min(y1, bandY1 + 2)
    });
  }
  return verified;
}

/**
 * Universally detects & recolors editorial headline highlight words (e.g. @technology blue, @pubity gold,
 * @wealth green, @raptv orange) OR smartly highlights power words in all-white headlines (e.g. @evolving.ai)
 * into our destination page's signature theme color (e.g. Cult Electric Lime #CCFF00).
 * Safe on ALL posts: never alters upper photographs, jackets, skies, product logos, tweets, or normal photos.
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
  // OR a centered brand wordmark sitting directly above the lower black headline card!)
  const anchorY = (dividerInfo && dividerInfo.found)
    ? Math.round(dividerInfo.lineY + 12)
    : (typeof headlineAnchorY === 'number' && headlineAnchorY > H * 0.35 && headlineAnchorY < H * 0.88)
      ? Math.round(headlineAnchorY + 8)
      : null;

  if (anchorY !== null) {
    const hy0 = Math.min(H - 30, anchorY);
    const hy1 = H;
    if (hy1 - hy0 >= 60) {
      // Verify dark editorial headline card below the divider so Mode 1 never spills across a bright photo
      let darkBelow = 0, sampleBelow = 0;
      for (let y = hy0; y < hy1; y += 3) {
        for (let x = 0; x < W; x += 4) {
          const p = (y * W + x) * 4;
          const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
          if (luma < 65) darkBelow++;
          sampleBelow++;
        }
      }
      const isDarkCardBelow = sampleBelow > 0 && (darkBelow / sampleBelow) >= 0.40;

      const dom = findDominantHueInRegion(data, W, H, 0, hy0, W, hy1);
      if (
        isDarkCardBelow &&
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
            recoloredPx: px,
            blockY0: hy0,
            blockY1: hy1,
            recoloredBoxes: [{ x0: 0, y0: hy0, x1: W, y1: hy1 }]
          };
        }
      }

      // MODE 1B: All-White Editorial Headline below divider bar (e.g. @evolving.ai) -> Smart keyword highlighting!
      if (!dom.found || dom.satRatio < 0.006) {
        const whiteRes = await tintAllWhiteHeadlineRegion(
          data, img, W, H, hy0, hy1, worker, themeAccent, options.preferredKeywords || []
        );
        if (whiteRes.recolored) {
          ctx.putImageData(imgObj, 0, 0);
          return whiteRes;
        }
      }
    }
    if (dividerInfo && dividerInfo.found) {
      return { recolored: false, mode: 'anchored_headline_band' };
    }
  }

  // MODE 1C: Universal Dark-Card Full-Slide Theme Harmonizer (Y = 14%..98%)
  // Catches colored headings, subheadings & swipe arrows ANYWHERE on TRUE flat dark graphic/infographic cards
  // (e.g. @theaifocus orange upper heading "1. P VS NP" + ">>>" arrows), while STRICTLY protecting live photos & human faces!
  const earlySlideRole = options.slideRole || 'editorial_news_card';
  if (earlySlideRole !== 'tweet_or_meme_screenshot' && earlySlideRole !== 'text_document_prompt') {
    const bodyY0 = Math.round(H * 0.14);
    const bodyY1 = Math.round(H * 0.98);
    const upperY1 = Math.round(H * 0.48);
    let bodyDarkPx = 0, bodyTotalPx = 0;
    let upperDarkPx = 0, upperTotalPx = 0;
    for (let y = bodyY0; y < bodyY1; y += 4) {
      const rowOff = y * W * 4;
      const inUpper = y < upperY1;
      for (let x = Math.round(W * 0.04); x < Math.round(W * 0.96); x += 4) {
        const p = rowOff + x * 4;
        const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
        const isDeepBlack = luma < 38;
        if (isDeepBlack) bodyDarkPx++;
        bodyTotalPx++;
        if (inUpper) {
          if (isDeepBlack) upperDarkPx++;
          upperTotalPx++;
        }
      }
    }
    const bodyDarkFrac = bodyTotalPx > 0 ? (bodyDarkPx / bodyTotalPx) : 0;
    const upperDarkFrac = upperTotalPx > 0 ? (upperDarkPx / upperTotalPx) : 0;
    // True flat dark infographic/text cards are >=72% deep-black overall AND >=68% deep-black in the upper half
    // (rejects live portrait photos like dark-suit politicians/interviews where faces fill the upper half!)
    const isSolidDarkEditorialCard = bodyDarkFrac >= 0.72 && upperDarkFrac >= 0.68;

    if (isSolidDarkEditorialCard) {
      const darkAccentRows = [];
      for (let y = bodyY0; y < bodyY1; y += 2) {
        let accentPx = 0, darkPx = 0, rowTotal = 0;
        const rowOff = y * W * 4;
        for (let x = Math.round(W * 0.02); x < Math.round(W * 0.98); x += 2) {
          const p = rowOff + x * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const maxCh = Math.max(r, g, b);
          const minCh = Math.min(r, g, b);
          const chroma = maxCh - minCh;
          const luma = r * 0.299 + g * 0.587 + b * 0.114;
          rowTotal++;
          if (luma < 45) darkPx++;
          else if (chroma >= 52 && maxCh >= 115) {
            const hsl = rgbToHsl(r, g, b);
            if (hsl.s >= 0.42 && hueDistance(hsl.h, themeAccent.h) >= 18) {
              accentPx++;
            }
          }
        }
        const aFrac = accentPx / Math.max(1, rowTotal);
        const dFrac = darkPx / Math.max(1, rowTotal);
        // True graphic text/arrows on dark cards have high black spacing (>=55% dark per row)
        if ((aFrac >= 0.028 && dFrac >= 0.52) || (aFrac >= 0.008 && dFrac >= 0.78)) {
          darkAccentRows.push(y);
        }
      }

      const darkSpans = [];
      for (const y of darkAccentRows) {
        const prev = darkSpans[darkSpans.length - 1];
        if (prev && y - prev.y1 <= 24) prev.y1 = y;
        else darkSpans.push({ y0: y, y1: y });
      }

      let dcRecoloredPx = 0;
      let dcLastHue = null;
      const dcBoxes = [];
      let dcMinY = H, dcMaxY = 0;
      for (const sp of darkSpans) {
        const sh = sp.y1 - sp.y0;
        if (sh < 10 || sh > Math.round(H * 0.22)) continue;
        const rx0 = Math.round(W * 0.01);
        const ry0 = Math.max(bodyY0, sp.y0 - 6);
        const rx1 = Math.round(W * 0.99);
        const ry1 = Math.min(H, sp.y1 + 6);
        // Reject any band containing a solid bright photo/face blob (must have >=56% dark background around text strokes!)
        const spanDark = computeDarkPixelRatio(data, W, H, rx0, ry0, rx1, ry1);
        if (spanDark < 0.56) continue;
        const bandDom = findDominantHueInRegion(data, W, H, rx0, ry0, rx1, ry1);
        if (!bandDom.found || bandDom.dominance < 0.56 || hueDistance(bandDom.hue, themeAccent.h) < 18) continue;
        // Never blindly remap warm muted skin tones (only ultra-vivid graphic orange/gold headings!)
        const isWarmRange = bandDom.hue >= 10 && bandDom.hue <= 44;
        if (isWarmRange && bandDom.dominance < 0.68) continue;
        const px = remapHueInBox(data, W, H, rx0, ry0, rx1, ry1, bandDom.hue, themeAccent, 50, { strictTextOnly: true });
        if (px >= 50) {
          dcRecoloredPx += px;
          dcLastHue = Math.round(bandDom.hue);
          dcBoxes.push({ x0: rx0, y0: ry0, x1: rx1, y1: ry1 });
          dcMinY = Math.min(dcMinY, ry0);
          dcMaxY = Math.max(dcMaxY, ry1);
        }
      }

      if (dcRecoloredPx >= 100) {
        ctx.putImageData(imgObj, 0, 0);
        return {
          recolored: true,
          mode: 'dark_card_full_slide_theme',
          sourceHue: dcLastHue,
          targetHex: themeAccent.hex,
          recoloredPx: dcRecoloredPx,
          blockY0: dcMinY < H ? dcMinY : bodyY0,
          blockY1: dcMaxY > 0 ? dcMaxY : bodyY1,
          recoloredBoxes: dcBoxes,
          words: ['[DARK_CARD_HEADING]']
        };
      }
    }
  }

  // MODE 2: Universal Multi-Panel / Non-Divider Editorial Slide (works on 2-panel split screens, 3-panel collages, cover cards & single photos!)
  // Scans overlapping vertical bands covering the FULL slide (6%..100%, ZERO mid-slide blind spots!),
  // groups words into tight headline lines/blocks, and remaps STRICTLY inside each confirmed colored word's tight box!
  if (!worker) return { recolored: false, mode: 'none' };

  const { createCanvas } = require('@napi-rs/canvas');
  const candidateBands = [
    { name: 'top_strip', sy: Math.round(H * 0.06), sh: Math.round(H * 0.18) },
    { name: 'panel1_strip', sy: Math.round(H * 0.21), sh: Math.round(H * 0.15) },
    { name: 'mid_split_strip', sy: Math.round(H * 0.34), sh: Math.round(H * 0.23) },
    { name: 'panel2_strip', sy: Math.round(H * 0.54), sh: Math.round(H * 0.175) },
    { name: 'lower_headline_strip', sy: Math.round(H * 0.68), sh: Math.round(H * 0.20) },
    { name: 'lower_strip', sy: Math.round(H * 0.62), sh: H - Math.round(H * 0.62) }
  ];

  const minWordH = Math.max(20, Math.round(H * 0.017));
  const maxWordH = Math.round(H * 0.115);
  const allBigWords = [];

  const pushUniqueWord = (cand) => {
    const cx = (cand.bbox.x0 + cand.bbox.x1) / 2;
    const cy = (cand.bbox.y0 + cand.bbox.y1) / 2;
    for (let i = 0; i < allBigWords.length; i++) {
      const ex = allBigWords[i];
      const ix0 = Math.max(ex.bbox.x0, cand.bbox.x0);
      const iy0 = Math.max(ex.bbox.y0, cand.bbox.y0);
      const ix1 = Math.min(ex.bbox.x1, cand.bbox.x1);
      const iy1 = Math.min(ex.bbox.y1, cand.bbox.y1);
      if (ix1 > ix0 && iy1 > iy0) {
        const inter = (ix1 - ix0) * (iy1 - iy0);
        const areaA = Math.max(1, (ex.bbox.x1 - ex.bbox.x0) * (ex.bbox.y1 - ex.bbox.y0));
        const areaB = Math.max(1, (cand.bbox.x1 - cand.bbox.x0) * (cand.bbox.y1 - cand.bbox.y0));
        if (inter / Math.min(areaA, areaB) >= 0.45) {
          if (cand.confidence > ex.confidence) allBigWords[i] = cand;
          return;
        }
      } else if (Math.abs(cx - (ex.bbox.x0 + ex.bbox.x1) / 2) < 10 && Math.abs(cy - (ex.bbox.y0 + ex.bbox.y1) / 2) < 10) {
        if (cand.confidence > ex.confidence) allBigWords[i] = cand;
        return;
      }
    }
    allBigWords.push(cand);
  };

  for (const band of candidateBands) {
    if (band.sh < 80) continue;

    // Fast pre-check: skip band only if there are virtually zero saturated pixels anywhere in the band
    const bandDom = findDominantHueInRegion(data, W, H, 0, band.sy, W, band.sy + band.sh);
    if (!bandDom.found || bandDom.satRatio < 0.002) continue;

    // Pass A: High-contrast bright-text binarization (crisp white + colored text over dark gradients/strips)
    const cA = createCanvas(W, band.sh);
    const ctxA = cA.getContext('2d');
    ctxA.drawImage(img, 0, band.sy, W, band.sh, 0, 0, W, band.sh);
    const imgA = ctxA.getImageData(0, 0, W, band.sh);
    const dA = imgA.data;

    // Pass B: Selective PURE-WHITE + HIGH-SATURATION ACCENT binarization
    // Turns pure white headlines & vivid blue/gold/neon highlight words into crisp black ink while turning
    // 100% of human skin/faces, beige walls, computers, and suits into pure white paper (ZERO face hallucinations!)
    const cB = createCanvas(W, band.sh);
    const ctxB = cB.getContext('2d');
    const imgB = ctxB.createImageData(W, band.sh);
    const dB = imgB.data;

    for (let i = 0; i < dA.length; i += 4) {
      const r = dA[i], g = dA[i + 1], b = dA[i + 2];
      const maxCh = Math.max(r, g, b);
      const minCh = Math.min(r, g, b);
      const chroma = maxCh - minCh;
      const hsl = chroma >= 55 ? rgbToHsl(r, g, b) : null;

      const vA = maxCh >= 160 ? 0 : 255;
      dA[i] = vA; dA[i + 1] = vA; dA[i + 2] = vA; dA[i + 3] = 255;

      const isPureWhite = maxCh >= 224 && chroma <= 30;
      const isVividAccent = Boolean(hsl && chroma >= 72 && maxCh >= 140 && hsl.s >= 0.50);
      const vB = (isPureWhite || isVividAccent) ? 0 : 255;
      dB[i] = vB; dB[i + 1] = vB; dB[i + 2] = vB; dB[i + 3] = 255;
    }

    // Row-Density Photo-Blob Cleaner: erase solid bright walls / vivid blue sky (>74% ink per row)
    // so Tesseract's page segmenter sees ONLY crisp black headline letters on clean white paper!
    for (const bufData of [dA, dB]) {
      for (let y = 0; y < band.sh; y++) {
        let ink = 0;
        const rowOff = y * W * 4;
        for (let x = 0; x < W; x++) {
          if (bufData[rowOff + x * 4] === 0) ink++;
        }
        if (ink / W > 0.74) {
          for (let x = 0; x < W; x++) {
            const p = rowOff + x * 4;
            bufData[p] = 255; bufData[p + 1] = 255; bufData[p + 2] = 255;
          }
        }
      }
    }

    ctxA.putImageData(imgA, 0, 0);
    ctxB.putImageData(imgB, 0, 0);

    // Add 24px pure-white vertical padding so Tesseract NEVER clips or merges letters near a strip edge!
    const ocrPadY = 24;
    const padCanvas = (srcCanvas) => {
      const pc = createCanvas(W, band.sh + ocrPadY * 2);
      const pctx = pc.getContext('2d');
      pctx.fillStyle = '#FFFFFF';
      pctx.fillRect(0, 0, W, band.sh + ocrPadY * 2);
      pctx.drawImage(srcCanvas, 0, ocrPadY);
      return pc.toBuffer('image/png');
    };

    // Run Pass B FIRST (cleanest, zero face/wall noise!), then Pass A as secondary recall
    for (const buf of [padCanvas(cB), padCanvas(cA)]) {
      let words = [];
      try {
        const res = await worker.recognize(buf, {}, { blocks: true });
        words = extractWordsFromTesseract(res.data);
      } catch (_) {
        continue;
      }

      for (const w of words) {
        const rawText = String(w.text || '').trim();
        // Reject OCR garbage containing brackets/pipes/strange symbols (hallucinated on faces/textures)
        if (!rawText || /[\[\]{}|\\~`^<>_=*“”‘’]/.test(rawText)) continue;

        const clean = rawText.replace(/[^a-z0-9$€£₹%+.,:-]/gi, '');
        const alphaClean = clean.replace(/[^a-z0-9]/gi, '');
        const bbox = {
          x0: w.bbox.x0,
          y0: Math.max(0, band.sy + w.bbox.y0 - ocrPadY),
          x1: w.bbox.x1,
          y1: Math.min(H, band.sy + w.bbox.y1 - ocrPadY)
        };
        const bh = bbox.y1 - bbox.y0;
        const bw = bbox.x1 - bbox.x0;
        const conf = w.confidence || 0;
        if (bh < minWordH || bh > maxWordH || bw < 14) continue;
        // Skip top-corner watermark strip (y < 6% of height) so brand logos never mix with headline text
        if (bbox.y1 <= H * 0.06) continue;
        // Reject absurd aspect ratios (tall thin hair/collar artifacts)
        if (bh > bw * 2.6 && alphaClean.length > 1) continue;

        const isAlphaWord = alphaClean.length >= 2 && /^[a-z0-9'-]+$/i.test(rawText.replace(/[.,:!?$%]+$/g, '')) && /[a-z]/i.test(alphaClean) && conf >= 52 && bw >= 18;
        const isNumberToken = /^[$€£₹]?\d[\d,.]*[kmb%+]?$/i.test(clean) && conf >= (/^[$€£₹]/.test(clean) ? 18 : 30) && bw >= 12;
        if (!isAlphaWord && !isNumberToken) continue;

        pushUniqueWord({
          text: rawText,
          clean: alphaClean,
          confidence: conf,
          bbox,
          cx: (bbox.x0 + bbox.x1) / 2,
          cy: (bbox.y0 + bbox.y1) / 2,
          bh,
          bw
        });
      }
    }
  }

  // Classify every detected headline word strictly inside its own tight bounding box
  // Includes strict dark-stroke contrast & editorial saturation guards so human skin/faces are NEVER misclassified!
  const classifiedWords = [];
  for (const w of allBigWords) {
    const { x0, y0, x1, y1 } = w.bbox;
    let brightPx = 0, satBrightPx = 0, darkContrastPx = 0, totalPx = 0;
    const wordDom = findDominantHueInRegion(data, W, H, x0, y0, x1, y1);

    for (let y = Math.max(0, y0 - 2); y < Math.min(H, y1 + 2); y++) {
      for (let x = Math.max(0, x0 - 2); x < Math.min(W, x1 + 2); x++) {
        const p = (y * W + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const maxCh = Math.max(r, g, b);
        const luma = r * 0.299 + g * 0.587 + b * 0.114;
        totalPx++;
        if (luma < 72) darkContrastPx++;
        if (y < y0 || y >= y1 || x < x0 || x >= x1) continue;
        if (maxCh < 125) continue;
        brightPx++;
        const chroma = maxCh - Math.min(r, g, b);
        const hsl = rgbToHsl(r, g, b);
        // Editorial highlight words are vivid (chroma >= 55, S >= 0.44); rejects muted beige/skin tones!
        if (chroma >= 55 && hsl.s >= 0.44) satBrightPx++;
      }
    }

    const minBright = Math.max(18, Math.round(w.bw * w.bh * 0.08));
    if (brightPx < minBright) continue;
    const coloredRatio = satBrightPx / brightPx;
    const isWarmSkinHue = wordDom.found && wordDom.hue >= 10 && wordDom.hue <= 44;
    const isVividNonSkin = Boolean(wordDom.found && !isWarmSkinHue && coloredRatio >= 0.34 && wordDom.dominance >= 0.56);
    // Real headline letters have crisp dark spacing/drop-shadow around strokes (rejects smooth bright faces/walls!),
    // while vivid non-skin blue/cyan/purple text over bright white walls (e.g. ELON / GREG BROCKMAN) only needs a thin shadow (>=0.03)!
    const darkRatio = totalPx > 0 ? (darkContrastPx / totalPx) : 0;
    if (darkRatio < (isVividNonSkin ? 0.03 : 0.14)) continue;

    if (coloredRatio < 0.14) {
      classifiedWords.push({ ...w, kind: 'neutral', coloredRatio });
    } else if (
      coloredRatio >= 0.24 &&
      wordDom.found &&
      wordDom.dominance >= 0.58 &&
      hueDistance(wordDom.hue, themeAccent.h) >= 18
    ) {
      // Strictly reject warm skin-tone range (10..44 deg) on short/lowercase OCR hallucinations (prevents green faces!)
      const isUppercaseRealWord = w.clean.length >= 3 && w.text === w.text.toUpperCase() && /[A-Z]{2,}/.test(w.text);
      if (isWarmSkinHue && (!isUppercaseRealWord || coloredRatio < 0.68 || darkRatio < 0.25)) continue;
      classifiedWords.push({ ...w, kind: 'colored', hue: wordDom.hue, coloredRatio });
    }
  }

  // Group classified words into horizontal lines
  classifiedWords.sort((a, b) => a.cy - b.cy || a.bbox.x0 - b.bbox.x0);
  const lines = [];
  for (const w of classifiedWords) {
    let placed = false;
    for (const ln of lines) {
      const tol = Math.max(ln.avgH, w.bh) * 0.65;
      if (Math.abs(w.cy - ln.cy) <= tol) {
        ln.words.push(w);
        ln.y0 = Math.min(ln.y0, w.bbox.y0);
        ln.y1 = Math.max(ln.y1, w.bbox.y1);
        ln.x0 = Math.min(ln.x0, w.bbox.x0);
        ln.x1 = Math.max(ln.x1, w.bbox.x1);
        ln.avgH = ln.words.reduce((s, item) => s + item.bh, 0) / ln.words.length;
        ln.cy = (ln.y0 + ln.y1) / 2;
        placed = true;
        break;
      }
    }
    if (!placed) {
      lines.push({
        words: [w],
        x0: w.bbox.x0,
        y0: w.bbox.y0,
        x1: w.bbox.x1,
        y1: w.bbox.y1,
        avgH: w.bh,
        cy: w.cy
      });
    }
  }
  for (const ln of lines) ln.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);

  // Cluster adjacent lines into tight headline BLOCKS (vertical gap <= 1.25 * avgH keeps multi-line headlines together,
  // while keeping Panel 1 / Panel 2 / Panel 3 on 3-panel collages — separated by ~5x avgH — 100% separate!)
  lines.sort((a, b) => a.y0 - b.y0);
  const blocks = [];
  for (const ln of lines) {
    const prev = blocks[blocks.length - 1];
    if (prev && (ln.y0 - prev.y1) <= Math.max(prev.avgH, ln.avgH) * 1.25) {
      prev.lines.push(ln);
      prev.words.push(...ln.words);
      prev.y1 = Math.max(prev.y1, ln.y1);
      prev.x0 = Math.min(prev.x0, ln.x0);
      prev.x1 = Math.max(prev.x1, ln.x1);
      prev.avgH = prev.words.reduce((s, item) => s + item.bh, 0) / prev.words.length;
    } else {
      blocks.push({
        lines: [ln],
        words: [...ln.words],
        x0: ln.x0,
        y0: ln.y0,
        x1: ln.x1,
        y1: ln.y1,
        avgH: ln.avgH
      });
    }
  }

  // Establish slide-wide consensus highlight hue across all qualifying two-tone editorial blocks
  const allColoredCandidates = [];
  for (const blk of blocks) {
    const neutrals = blk.words.filter(w => w.kind === 'neutral');
    const coloreds = blk.words.filter(w => w.kind === 'colored');
    if (blk.words.length >= 2 && neutrals.length >= 1 && coloreds.length >= 1) {
      allColoredCandidates.push(...coloreds);
    }
  }

  let slidePrimaryHue = null;
  if (allColoredCandidates.length > 0) {
    let sinS = 0, cosS = 0;
    for (const cw of allColoredCandidates) {
      const rad = (cw.hue * Math.PI) / 180;
      sinS += Math.sin(rad);
      cosS += Math.cos(rad);
    }
    slidePrimaryHue = ((Math.atan2(sinS, cosS) * 180) / Math.PI + 360) % 360;
  }

  let totalRecoloredPx = 0;
  let lastSourceHue = slidePrimaryHue !== null ? Math.round(slidePrimaryHue) : null;
  const matchedWords = [];
  const recoloredBoxes = [];
  let minBlockY0 = H;
  let maxBlockY1 = 0;

  const remapTightWordBox = (bbox, hueToMap, label) => {
    const padX = 5;
    const padY = 5;
    const rx0 = Math.max(0, Math.floor(bbox.x0 - padX));
    const ry0 = Math.max(0, Math.floor(bbox.y0 - padY));
    const rx1 = Math.min(W, Math.ceil(bbox.x1 + padX));
    const ry1 = Math.min(H, Math.ceil(bbox.y1 + padY));
    const px = remapHueInBox(data, W, H, rx0, ry0, rx1, ry1, hueToMap, themeAccent, 50, { strictTextOnly: true });
    if (px >= 18) {
      totalRecoloredPx += px;
      lastSourceHue = Math.round(hueToMap);
      if (label) matchedWords.push(label);
      recoloredBoxes.push({ x0: rx0, y0: ry0, x1: rx1, y1: ry1 });
      minBlockY0 = Math.min(minBlockY0, ry0);
      maxBlockY1 = Math.max(maxBlockY1, ry1);
    }
  };

  for (const blk of blocks) {
    const neutrals = blk.words.filter(w => w.kind === 'neutral');
    const coloreds = blk.words.filter(w => w.kind === 'colored');
    if (blk.words.length < 2 || neutrals.length < 1) continue;

    // 1. Remap every confirmed Colored Highlight word STRICTLY inside its own tight bbox (ZERO photo bleed!)
    let blkPrimaryHue = coloreds.length > 0
      ? (slidePrimaryHue !== null && hueDistance(coloreds[0].hue, slidePrimaryHue) <= 45 ? slidePrimaryHue : coloreds[0].hue)
      : slidePrimaryHue;

    // If OCR read >= 2 crisp neutral white words on this headline line (e.g. "BILLIONAIRE AT" or "ANNUAL SALARY")
    // but missed the adjacent colored word ("$1", "41", "GOOGLE"), discover its vivid hue right on the line!
    // Require real >=3-char words to avoid 2-letter OCR face noise like "re" triggering skin-hue remaps!
    const realNeutralWords = neutrals.filter(w => w.clean.length >= 3 && /[A-Za-z]{2,}/.test(w.text));
    if (blkPrimaryHue === null && realNeutralWords.length >= 2) {
      const scanX0 = Math.max(0, Math.round(blk.x0 - blk.avgH * 6.5));
      const scanX1 = Math.min(W, Math.round(blk.x1 + blk.avgH * 6.5));
      const lineDom = findDominantHueInRegion(data, W, H, scanX0, Math.max(0, blk.y0 - 2), scanX1, Math.min(H, blk.y1 + 2));
      const isWarmMutedSkin = lineDom.hue >= 10 && lineDom.hue <= 44;
      if (
        lineDom.found &&
        lineDom.dominance >= 0.55 &&
        lineDom.satRatio >= 0.012 &&
        hueDistance(lineDom.hue, themeAccent.h) >= 18 &&
        !isWarmMutedSkin
      ) {
        blkPrimaryHue = lineDom.hue;
      }
    }

    const alreadyCovered = [];
    for (const cw of coloreds) {
      // Reject thin edge/border slivers that don't match the line's headline typography height
      if (cw.bh < blk.avgH * 0.58) continue;
      // Convert EVERY confirmed vivid editorial theme hue (blue, cyan, orange, gold, red, purple, pink, teal)
      // that differs from our Cult Electric Lime theme (#CCFF00)!
      const targetWordHue = hueDistance(cw.hue, themeAccent.h) >= 18 ? cw.hue : null;
      if (targetWordHue !== null) {
        remapTightWordBox(cw.bbox, targetWordHue, cw.text);
        alreadyCovered.push(cw.bbox);
      }
    }

    // 2. Baseline Tail & Gap Glyph Scanner: catches short colored symbols/digits ("$1", "41", "22", "30") or bright-wall words
    //    ("AMAZON", "GOOGLE", "SAM ALTMAN", "ELON MUSK") sitting on ANY line of a confirmed headline block!
    //    Runs per-line hue discovery when blkPrimaryHue is already our theme hue (e.g. multi-color headlines or "$1" beside already-lime words).
    const blockHasNonThemeHue = blkPrimaryHue !== null && hueDistance(blkPrimaryHue, themeAccent.h) >= 18;
    for (const ln of blk.lines) {
      const lnNeutrals = ln.words.filter(w => w.kind === 'neutral');
      if (lnNeutrals.length < 1 && ln.words.length < 1) continue;

      const scanX0 = Math.max(0, Math.min(blk.x0 - 20, Math.round(ln.x0 - ln.avgH * 6.5)));
      const scanX1 = Math.min(W, Math.max(blk.x1 + 20, Math.round(ln.x1 + ln.avgH * 6.5)));

      let targetLineHue = blockHasNonThemeHue ? blkPrimaryHue : null;
      if (targetLineHue === null) {
        const realLnNeutrals = lnNeutrals.filter(w => w.clean.length >= 3 && /[A-Za-z]{2,}/.test(w.text));
        if (realLnNeutrals.length >= 1) {
          const lnDom = findDominantHueInRegion(data, W, H, scanX0, Math.max(0, ln.y0 - 2), scanX1, Math.min(H, ln.y1 + 2));
          const isWarmSkin = lnDom.hue >= 10 && lnDom.hue <= 44;
          if (
            lnDom.found &&
            lnDom.dominance >= 0.45 &&
            lnDom.satRatio >= 0.015 &&
            hueDistance(lnDom.hue, themeAccent.h) >= 22 &&
            !isWarmSkin
          ) {
            targetLineHue = lnDom.hue;
          }
        }
      }
      if (targetLineHue === null) continue;

      const lineClusters = findTextBoundedHueClustersOnLine(
        data, W, H, ln.y0 - 4, ln.y1 + 4, scanX0, scanX1, targetLineHue, 42
      );
      for (const cl of lineClusters) {
        // Skip if already covered by an OCR colored word box
        const dup = alreadyCovered.some(b => {
          const ix0 = Math.max(b.x0, cl.x0);
          const ix1 = Math.min(b.x1, cl.x1);
          const iy0 = Math.max(b.y0, cl.y0);
          const iy1 = Math.min(b.y1, cl.y1);
          return (ix1 > ix0 && iy1 > iy0) && ((ix1 - ix0) >= (cl.x1 - cl.x0) * 0.5);
        });
        if (!dup) {
          remapTightWordBox(cl, targetLineHue, '[GLYPH]');
          alreadyCovered.push(cl);
        }
      }
    }
  }

  if (totalRecoloredPx >= 100) {
    ctx.putImageData(imgObj, 0, 0);
    return {
      recolored: true,
      mode: 'ocr_headline_tight_words',
      sourceHue: lastSourceHue,
      targetHex: themeAccent.hex,
      recoloredPx: totalRecoloredPx,
      blockY0: minBlockY0 < H ? minBlockY0 : Math.round(H * 0.62),
      blockY1: maxBlockY1 > 0 ? maxBlockY1 : H,
      recoloredBoxes,
      words: matchedWords
    };
  }

  // MODE 2A-Fallback: Universal Two-Tone & Stacked-Accent Headline Row Scanner
  // Catches BOTH:
  //   (a) mixed white + colored words on the same line (e.g. "AMAZON IS TAKING THE AI CHIP"), AND
  //   (b) full-width all-colored headline lines sandwiched next to white headline/subtext lines on dark cards
  //       (e.g. "8 GPUS. ONE" [white] / "SUPERCOMPUTER" [all-blue textured] / "THE NVIDIA DGX..." [white])!
  const slideRole = options.slideRole || 'editorial_news_card';
  if (slideRole !== 'tweet_or_meme_screenshot' && slideRole !== 'text_document_prompt') {
    const scanTop = Math.round(H * 0.50);
    const scanBot = Math.round(H * 0.96);
    const twoToneRows = [];
    const solidAccentRows = [];
    const whiteTextRows = [];
    const rowStats = new Map();

    for (let y = scanTop; y < scanBot; y += 2) {
      let whitePx = 0, accentPx = 0, darkPx = 0, rowTotal = 0;
      const rowOff = y * W * 4;
      for (let x = Math.round(W * 0.02); x < Math.round(W * 0.98); x += 2) {
        const p = rowOff + x * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const maxCh = Math.max(r, g, b);
        const minCh = Math.min(r, g, b);
        const chroma = maxCh - minCh;
        const luma = r * 0.299 + g * 0.587 + b * 0.114;
        rowTotal++;
        if (luma < 58) darkPx++;
        else if (maxCh >= 215 && chroma <= 34) whitePx++;
        else if (chroma >= 52 && maxCh >= 120) {
          const hsl = rgbToHsl(r, g, b);
          // Allow vivid editorial orange/gold/red/blue/cyan/purple highlights while rejecting muted skin tones!
          const isMutedWarmSkin = hsl.h >= 10 && hsl.h <= 36 && (chroma < 82 || hsl.s < 0.72);
          if (hsl.s >= 0.38 && hueDistance(hsl.h, themeAccent.h) >= 18 && !isMutedWarmSkin) {
            accentPx++;
          }
        }
      }
      const wFrac = whitePx / Math.max(1, rowTotal);
      const aFrac = accentPx / Math.max(1, rowTotal);
      const dFrac = darkPx / Math.max(1, rowTotal);
      rowStats.set(y, { wFrac, aFrac, dFrac });

      if (wFrac >= 0.08 && aFrac >= 0.05 && dFrac >= 0.14) {
        twoToneRows.push(y);
      } else if (aFrac >= 0.12 && dFrac >= 0.22 && wFrac < 0.08) {
        solidAccentRows.push(y);
      }
      if (wFrac >= 0.08 && dFrac >= 0.14) {
        whiteTextRows.push(y);
      }
    }

    const groupRows = (rows, maxGap = 10) => {
      const spans = [];
      for (const y of rows) {
        const prev = spans[spans.length - 1];
        if (prev && y - prev.y1 <= maxGap) prev.y1 = y;
        else spans.push({ y0: y, y1: y });
      }
      return spans;
    };

    // (a) Mixed white + colored rows on same line
    const rowSpans = groupRows(twoToneRows, 10);
    for (const sp of rowSpans) {
      const sh = sp.y1 - sp.y0;
      if (sh < 24 || sh > Math.round(H * 0.145)) continue;
      const bandDom = findDominantHueInRegion(data, W, H, Math.round(W * 0.02), sp.y0, Math.round(W * 0.98), sp.y1);
      if (!bandDom.found || bandDom.dominance < 0.55 || hueDistance(bandDom.hue, themeAccent.h) < 18) continue;
      const clusters = findTextBoundedHueClustersOnLine(
        data, W, H, Math.max(0, sp.y0 - 4), Math.min(H, sp.y1 + 4), Math.round(W * 0.01), Math.round(W * 0.99), bandDom.hue, 44
      );
      for (const cl of clusters) {
        remapTightWordBox(cl, bandDom.hue, '[ROW_ACCENT]');
      }
    }

    // (b) Full-line solid colored headline spans (e.g. giant all-blue "SUPERCOMPUTER" stacked between white lines!)
    // Strictly requires dark editorial backdrop + clean dark moat above/below + adjacent white headline/subtext line!
    const whiteSpans = groupRows(whiteTextRows, 12).filter(ws => (ws.y1 - ws.y0) >= 16);
    const solidSpans = groupRows(solidAccentRows, 12);
    for (const sp of solidSpans) {
      const sh = sp.y1 - sp.y0;
      if (sh < 26 || sh > Math.round(H * 0.15)) continue;

      // Verify adjacent white editorial text line within +/-11% of H above or below
      const maxNeighborGap = Math.round(H * 0.11);
      const hasAdjacentWhiteLine = whiteSpans.some(ws => {
        const gapAbove = sp.y0 - ws.y1;
        const gapBelow = ws.y0 - sp.y1;
        return (gapAbove >= 2 && gapAbove <= maxNeighborGap) || (gapBelow >= 2 && gapBelow <= maxNeighborGap);
      });
      if (!hasAdjacentWhiteLine) continue;

      // Verify clean dark editorial moat immediately above and below the colored text line (blocks blue shirts/skies!)
      const checkDarkMargin = (my0, my1) => {
        let darkSamples = 0, accentSamples = 0, tot = 0;
        for (let y = Math.max(0, my0); y <= Math.min(H - 1, my1); y += 2) {
          const st = rowStats.get(y - (y % 2));
          if (st) {
            darkSamples += st.dFrac;
            accentSamples += st.aFrac;
            tot++;
          }
        }
        return tot > 0 && (darkSamples / tot) >= 0.42 && (accentSamples / tot) <= 0.05;
      };
      const cleanTopMoat = checkDarkMargin(sp.y0 - 16, sp.y0 - 4);
      const cleanBotMoat = checkDarkMargin(sp.y1 + 4, sp.y1 + 16);
      if (!cleanTopMoat && !cleanBotMoat) continue;

      const bandDom = findDominantHueInRegion(data, W, H, Math.round(W * 0.01), sp.y0, Math.round(W * 0.99), sp.y1);
      if (!bandDom.found || bandDom.dominance < 0.55 || hueDistance(bandDom.hue, themeAccent.h) < 18) continue;

      // Remap full confirmed stacked headline line with strictTextOnly=false so textured/icy blue fills
      // convert 100% cleanly into #CCFF00 with zero blue anti-aliased fringes!
      const rx0 = Math.max(0, Math.round(W * 0.01));
      const ry0 = Math.max(0, sp.y0 - 6);
      const rx1 = Math.min(W, Math.round(W * 0.99));
      const ry1 = Math.min(H, sp.y1 + 6);
      const px = remapHueInBox(data, W, H, rx0, ry0, rx1, ry1, bandDom.hue, themeAccent, 54, { strictTextOnly: false });
      if (px >= 120) {
        totalRecoloredPx += px;
        lastSourceHue = Math.round(bandDom.hue);
        matchedWords.push('[STACKED_ACCENT_LINE]');
        recoloredBoxes.push({ x0: rx0, y0: ry0, x1: rx1, y1: ry1 });
        minBlockY0 = Math.min(minBlockY0, ry0);
        maxBlockY1 = Math.max(maxBlockY1, ry1);
      }
    }

    if (totalRecoloredPx >= 120) {
      ctx.putImageData(imgObj, 0, 0);
      return {
        recolored: true,
        mode: 'two_tone_headline_row',
        sourceHue: lastSourceHue,
        targetHex: themeAccent.hex,
        recoloredPx: totalRecoloredPx,
        blockY0: minBlockY0 < H ? minBlockY0 : scanTop,
        blockY1: maxBlockY1 > 0 ? maxBlockY1 : scanBot,
        recoloredBoxes,
        words: matchedWords
      };
    }
  }

  // MODE 2B: Universal Blind All-White Editorial Headline (no divider bar & no competitor highlight color,
  // e.g. Slide 2 dark news summary card: "Anthropic has delayed pretraining its next AI model...")
  // NEVER runs on tweet screenshots or full-page plain text prompts!
  if (slideRole !== 'tweet_or_meme_screenshot' && slideRole !== 'text_document_prompt') {
    // Dynamically locate the solid dark bottom text card by scanning upward from 93% to 58%,
    // so bright colored objects ABOVE the text card (e.g. a yellow calendar) never block highlighting!
    let darkCardTop = Math.round(H * 0.93);
    const minCardTop = Math.round(H * 0.58);
    let consecutiveLightRows = 0;
    for (let y = Math.round(H * 0.92); y >= minCardTop; y -= 3) {
      let darkInRow = 0;
      let totalInRow = 0;
      for (let x = Math.round(W * 0.06); x < Math.round(W * 0.94); x += 6) {
        const p = (y * W + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const luma = r * 0.299 + g * 0.587 + b * 0.114;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (luma < 45 && chroma < 26) darkInRow++;
        totalInRow++;
      }
      const rowDarkRatio = totalInRow > 0 ? (darkInRow / totalInRow) : 0;
      if (rowDarkRatio >= 0.45) {
        darkCardTop = y;
        consecutiveLightRows = 0;
      } else {
        consecutiveLightRows++;
        if (consecutiveLightRows >= 4) break;
      }
    }

    const cardY0 = Math.max(Math.round(H * 0.60), darkCardTop);
    const cardY1 = Math.round(H * 0.94);
    if (cardY1 - cardY0 >= 90) {
      const cardDom = findDominantHueInRegion(data, W, H, 0, cardY0, W, cardY1);
      if (!cardDom.found || cardDom.satRatio < 0.015) {
        const blindWhite = await tintAllWhiteHeadlineRegion(
          data, img, W, H, cardY0, cardY1, worker, themeAccent, options.preferredKeywords || []
        );
        if (blindWhite.recolored && Array.isArray(blindWhite.words) && blindWhite.words.length >= 2) {
          ctx.putImageData(imgObj, 0, 0);
          return { ...blindWhite, mode: 'blind_all_white_keyword_highlight' };
        }
      }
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
      // STRICT thin hairline check: BOTH above (y-6) AND below (y+6) must be significantly darker than row y!
      // Prevents thick white meme text ("FROM MAKING DANGEROUS AI") or text paragraphs from hallucinating divider lines!
      if (cL > 60 && (cL - aL) >= 18 && (cL - bL) >= 18) leftLinePx++;
    }
    for (let x = rightX1; x <= rightX2; x += 2) {
      const cL = getLuma(x, y);
      const aL = getLuma(x, y - 6);
      const bL = getLuma(x, y + 6);
      if (cL > 60 && (cL - aL) >= 18 && (cL - bL) >= 18) rightLinePx++;
    }
    const leftRatio = leftLinePx / Math.max(1, (leftX2 - leftX1) / 2);
    const rightRatio = rightLinePx / Math.max(1, (rightX2 - rightX1) / 2);
    if (leftRatio >= 0.55 && rightRatio >= 0.55) {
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
 * Locates the top Y edge of a bold white/bright editorial headline block in the lower half (Y = 48%..85%)
 * so we can crop a tight un-stretched crown strip strictly ABOVE the headline (catches small centered
 * wide-stretched brand wordmarks like @technology's tiny italic "TECHNOLOGY" sitting directly atop headlines).
 */
function findGiantHeadlineTopY(img) {
  const { createCanvas } = require('@napi-rs/canvas');
  const W = img.width;
  const H = img.height;
  const c = createCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, W, H);
  const fd = ctx.getImageData(0, 0, W, H).data;

  const x0 = Math.round(W * 0.05);
  const x1 = Math.round(W * 0.95);
  const spanCount = Math.max(1, (x1 - x0) / 2);

  const rowWhiteFrac = (y) => {
    if (y < 0 || y >= H) return 0;
    let whiteCols = 0;
    const rowOff = y * W * 4;
    for (let x = x0; x < x1; x += 2) {
      const p = rowOff + x * 4;
      const r = fd[p], g = fd[p + 1], b = fd[p + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max >= 210 && (max - min) <= 45) whiteCols++;
    }
    return whiteCols / spanCount;
  };

  for (let y = Math.round(H * 0.48); y < Math.round(H * 0.85); y += 2) {
    if (rowWhiteFrac(y) >= 0.24) {
      // Confirm sustained >= 24px tall bold headline block (not a thin 2px border)
      let sustained = true;
      for (let dy = 6; dy <= 24; dy += 6) {
        if (rowWhiteFrac(y + dy) < 0.18) {
          sustained = false;
          break;
        }
      }
      if (sustained) return y;
    }
  }
  return -1;
}

/**
 * Detects tweet timestamps / UI chrome ("3:01 PM", "Nov 28", "1.6M Views", "Made with Grok", "imgflip.com")
 * so we NEVER mistake tweet metadata for a competitor Instagram watermark!
 */
function isTweetOrMetadataNoise(text) {
  const s = String(text || '').trim();
  if (!s) return true;
  if (/\b\d{1,2}:\d{2}\s*(?:am|pm)\b/i.test(s)) return true;
  if (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s*\d{1,2}\b/i.test(s)) return true;
  if (/\b\d+(?:\.\d+)?[km]?\s*views?\b/i.test(s)) return true;
  if (/\b(?:made\s+with|grok|imgflip|repost|quote|likes|bookmarks)\b/i.test(s)) return true;
  return false;
}

/**
 * Guards against false-positive brand matches on normal lowercase English prose words inside
 * articles/letters/documents (e.g. "importance of our technology", "When American technology sets...").
 * A genuine competitor watermark is standalone (not embedded mid-sentence surrounded by body prose).
 */
function isEmbeddedProseWord(cand, allWords, zoneName, W, H, scale, sx, sy) {
  const rawText = String(cand.text || '').trim();
  if (!rawText) return true;
  // Explicit @handles are never prose words
  if (/^@[a-z0-9._]{3,}/i.test(rawText)) return false;

  const lettersOnly = rawText.replace(/[^a-zA-Z]/g, '');
  const upperCount = (lettersOnly.match(/[A-Z]/g) || []).length;
  const upperRatio = lettersOnly.length > 0 ? upperCount / lettersOnly.length : 0;
  const isAllLowercase = lettersOnly.length >= 4 && upperCount === 0;

  const cb = cand.bbox;
  const candCy = (cb.y0 + cb.y1) / 2;
  const candH = Math.max(6, cb.y1 - cb.y0);
  const mappedCx = sx + ((cb.x0 + cb.x1) / 2) / scale;
  const mappedY0 = sy + cb.y0 / scale;

  // Count unrelated prose words sitting on the exact same horizontal line
  const brandStopWords = new Set(['ai', 'al', 'a1', 'tech', 'technology', 'evolving', 'official', 'news', 'daily', 'media', 'tv', 'hq', 'lab', 'labs', 'focus', 'the']);
  let sameLineProseCount = 0;
  for (const w of (allWords || [])) {
    if (!w || !w.bbox) continue;
    const wb = w.bbox;
    // Skip words overlapping the candidate itself
    const overlapsX = Math.min(wb.x1, cb.x1 + 4) > Math.max(wb.x0, cb.x0 - 4);
    const wCy = (wb.y0 + wb.y1) / 2;
    if (overlapsX && Math.abs(wCy - candCy) <= candH * 0.7) continue;

    if (Math.abs(wCy - candCy) <= candH * 0.85) {
      const cleanW = String(w.text || '').replace(/[^a-zA-Z0-9@]/g, '');
      if (cleanW.length >= 2 && !/^@/.test(cleanW) && !brandStopWords.has(cleanW.toLowerCase())) {
        sameLineProseCount++;
      }
    }
  }

  // 1. Embedded mid-sentence prose word (2+ unrelated words on the same horizontal text line) -> NEVER a logo!
  if (sameLineProseCount >= 2) return true;

  // 2. Single adjacent prose word + all-lowercase generic word (e.g. "our technology", "technology proved") -> prose!
  if (isAllLowercase && sameLineProseCount >= 1) return true;

  // 3. In divider_band (mid-slide scan), a genuine editorial divider logo is ALWAYS centered & mostly uppercase
  if (zoneName === 'divider_band') {
    const isCentered = Math.abs(mappedCx - W / 2) <= W * 0.18;
    if (!isCentered || upperRatio < 0.6) return true;
  }

  // 4. In corner zones, an all-lowercase dictionary word below the top 6% header margin is document body text
  if (zoneName.includes('corner') && isAllLowercase && mappedY0 >= H * 0.058) return true;

  return false;
}

/**
 * Geometry-based detector for stylized/hollow/embossed corner watermarks (e.g. @technology's white-on-white
 * drop-shadowed logo in the extreme top-right or top-left header margin of clean document/card slides)
 * where stylized connected letterforms evade standard OCR.
 * Strictly requires a uniform solid margin background AND a clean empty moat separating the corner mark
 * from the slide body — guaranteeing ZERO false positives on photos, headlines, or body paragraphs.
 */
function detectIsolatedCornerMarginWatermark(img, W, H) {
  const { createCanvas } = require('@napi-rs/canvas');
  const maxScanH = Math.min(H, Math.round(H * 0.10));
  if (W < 300 || maxScanH < 40) return [];

  const c = createCanvas(W, maxScanH);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, W, maxScanH, 0, 0, W, maxScanH);
  const d = ctx.getImageData(0, 0, W, maxScanH).data;

  // 1. Verify the top margin has a uniform solid background (sample center strip x=38%..62%, y=0.8%..4.8%)
  const refY0 = Math.max(2, Math.round(H * 0.008));
  const refY1 = Math.min(maxScanH - 2, Math.round(H * 0.048));
  const refX0 = Math.round(W * 0.38);
  const refX1 = Math.round(W * 0.62);
  let rSum = 0, gSum = 0, bSum = 0, n = 0;
  const samples = [];
  for (let y = refY0; y <= refY1; y += 2) {
    for (let x = refX0; x <= refX1; x += 4) {
      const p = (y * W + x) * 4;
      rSum += d[p]; gSum += d[p + 1]; bSum += d[p + 2]; n++;
      samples.push([d[p], d[p + 1], d[p + 2]]);
    }
  }
  if (n < 30) return [];
  const bgR = rSum / n, bgG = gSum / n, bgB = bSum / n;

  // Reject photographic / textured / gradient headers: >= 94% of center margin must match the solid bg closely
  let closeCnt = 0;
  for (const [r, g, b] of samples) {
    if (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) <= 22) closeCnt++;
  }
  if (closeCnt / n < 0.94) return [];

  const bgLuma = bgR * 0.299 + bgG * 0.587 + bgB * 0.114;
  // Detect foreground strokes (sensitive enough for faint grey drop-shadows on pure white paper!)
  const fgThresh = bgLuma > 220 ? 28 : 44;
  const isFg = (x, y) => {
    const p = (y * W + x) * 4;
    return (Math.abs(d[p] - bgR) + Math.abs(d[p + 1] - bgG) + Math.abs(d[p + 2] - bgB)) > fgThresh;
  };

  const results = [];
  const corners = [
    { name: 'top_right_corner', x0: Math.round(W * 0.64), x1: W - 2, isRight: true },
    { name: 'top_left_corner', x0: 2, x1: Math.round(W * 0.36), isRight: false }
  ];
  const headerMaxY = Math.min(maxScanH - 20, Math.round(H * 0.056));

  for (const corner of corners) {
    let minX = W, minY = maxScanH, maxX = -1, maxY = -1, fgCount = 0;
    for (let y = 2; y <= headerMaxY; y++) {
      for (let x = corner.x0; x <= corner.x1; x++) {
        if (isFg(x, y)) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          fgCount++;
        }
      }
    }

    if (fgCount < 45 || maxX <= minX || maxY <= minY) continue;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const aspect = bw / Math.max(1, bh);

    // Must be a clean horizontal brand watermark (e.g. 80..380px wide, 10..62px tall, aspect >= 2.2)
    if (bw < W * 0.065 || bw > W * 0.36 || bh < 10 || bh > H * 0.052 || aspect < 2.2) continue;

    // Verify clean empty moat BELOW the watermark (>= 14px of pure uniform background)
    let belowDirty = 0, belowTotal = 0;
    const moatY0 = Math.min(maxScanH - 1, maxY + 3);
    const moatY1 = Math.min(maxScanH - 1, maxY + 18);
    for (let y = moatY0; y <= moatY1; y += 2) {
      for (let x = Math.max(0, minX - 8); x <= Math.min(W - 1, maxX + 8); x += 3) {
        if (isFg(x, y)) belowDirty++;
        belowTotal++;
      }
    }
    if (belowTotal < 10 || (belowDirty / belowTotal) > 0.02) continue;

    // Verify clean empty moat INWARD toward the center of the slide (>= 40px of pure background)
    let inwardDirty = 0, inwardTotal = 0;
    const inX0 = corner.isRight ? Math.max(0, minX - 48) : Math.min(W - 1, maxX + 4);
    const inX1 = corner.isRight ? Math.max(0, minX - 4) : Math.min(W - 1, maxX + 48);
    for (let y = Math.max(0, minY - 4); y <= Math.min(maxScanH - 1, maxY + 4); y += 2) {
      for (let x = inX0; x <= inX1; x += 2) {
        if (isFg(x, y)) inwardDirty++;
        inwardTotal++;
      }
    }
    if (inwardTotal < 10 || (inwardDirty / inwardTotal) > 0.02) continue;

    results.push({
      zone: corner.name,
      text: '[HEADER_CORNER_WATERMARK]',
      score: 0.90,
      bbox: { x0: minX, y0: minY, x1: maxX, y1: maxY }
    });
  }

  return results;
}

/**
 * Runs targeted upscaled ROI OCR scans across a slide to pinpoint the source handle/logo with high precision.
 * Supports ANY AI/tech Instagram page (matching sourceUsername, extraTerms, AND explicit corner @handles)
 * while strictly shielding tweet authors, timestamps, and body-text prose sentences.
 */
async function detectSourceBrandLocationsOnSlide(img, sourceUsername, worker, extraTerms = [], opts = {}) {
  const { createCanvas } = require('@napi-rs/canvas');
  const W = img.width;
  const H = img.height;
  const isCoverSlide = opts.isCoverSlide !== false;
  const isLastSlide = Boolean(opts.isLastSlide);
  const scanCenteredDivider = isCoverSlide || isLastSlide;
  const scanInnerDividerText = opts.scanAllSlidesForCenteredBrand !== false;
  const ownHandleClean = String(opts.ownHandle || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  // Targeted zones where Instagram news/carousel pages place their logos:
  const zones = [];
  if (scanCenteredDivider) {
    const dividerRows = findHorizontalDividerCandidateRows(img);
    for (const dy of dividerRows) {
      const stripH = Math.max(46, Math.round(H * 0.044));
      const sy = Math.max(0, dy - Math.round(stripH / 2));
      const sx = Math.round(W * 0.24);
      const sw = Math.round(W * 0.52);
      zones.push({ name: 'divider_line_strip', sx, sy, sw, sh: Math.min(H - sy, stripH), scale: 3.0, isolateBright: true });
    }
  }

  zones.push(
    { name: 'top_right_edge_strip', sx: Math.round(W * 0.52), sy: 0, sw: W - Math.round(W * 0.52), sh: Math.max(46, Math.round(H * 0.052)), scale: 2.8, scaleX: 2.0, scaleY: 3.6, padY: 18, isolateBright: true },
    { name: 'top_left_edge_strip', sx: 0, sy: 0, sw: Math.round(W * 0.48), sh: Math.max(46, Math.round(H * 0.052)), scale: 2.8, scaleX: 2.0, scaleY: 3.6, padY: 18, isolateBright: true },
    { name: 'top_right_corner', sx: Math.round(W * 0.54), sy: 0, sw: W - Math.round(W * 0.54), sh: Math.round(H * 0.11), scale: 3.0, isolateBright: true },
    { name: 'top_left_corner', sx: 0, sy: 0, sw: Math.round(W * 0.46), sh: Math.round(H * 0.11), scale: 3.0, isolateBright: true },
    { name: 'top_center_strip', sx: Math.round(W * 0.18), sy: 0, sw: Math.round(W * 0.64), sh: Math.round(H * 0.085), scale: 2.6, scaleX: 2.2, scaleY: 3.5, padY: 16, isolateBright: true },
    { name: 'top_bar', sx: 0, sy: 0, sw: W, sh: Math.round(H * 0.13), scale: 2.5, isolateBright: true },
    { name: 'bottom_bar', sx: 0, sy: Math.round(H * 0.88), sw: W, sh: H - Math.round(H * 0.88), scale: 2.8, isolateBright: true }
  );
  // Tight un-stretched headline-crown strip strictly ABOVE any giant editorial headline (catches small centered
  // wide-stretched italic logos like @technology's tiny "TECHNOLOGY" above headlines even with no divider bar!)
  const giantHeadTopY = findGiantHeadlineTopY(img);
  if (giantHeadTopY > Math.round(H * 0.48)) {
    const crownH = Math.max(44, Math.round(H * 0.046));
    const crownSy = Math.max(0, giantHeadTopY - crownH - 4);
    zones.push({
      name: 'headline_crown_strip',
      sx: Math.round(W * 0.20),
      sy: crownSy,
      sw: Math.round(W * 0.60),
      sh: Math.min(H - crownSy, crownH),
      scale: 2.8,
      scaleX: 2.0,
      scaleY: 3.6,
      padY: 18,
      isolateBright: true
    });
  }
  // Scan centered mid-slide band on EVERY editorial slide (strictly shielded by isEmbeddedProseWord so
  // lowercase/body prose is never touched, while any centered uppercase competitor brand mark on ANY slide is caught!)
  if (scanCenteredDivider || scanInnerDividerText) {
    zones.push({ name: 'divider_band', sx: 0, sy: Math.round(H * 0.45), sw: W, sh: Math.round(H * 0.34), scale: 2.2, isolateBright: true });
  }

  const allMatches = [];

  for (const z of zones) {
    if (z.sw < 20 || z.sh < 20) continue;
    const scaleX = z.scaleX || z.scale;
    const scaleY = z.scaleY || z.scale;
    const padY = z.padY || 0;
    const outW = Math.round(z.sw * scaleX);
    const outH = Math.round(z.sh * scaleY) + padY * 2;
    const c = createCanvas(outW, outH);
    const ctx = c.getContext('2d');
    if (padY > 0) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, outW, outH);
    }
    ctx.drawImage(img, z.sx, z.sy, z.sw, z.sh, 0, padY, outW, outH - padY * 2);

    const variants = [c.toBuffer('image/png')];
    if (z.isolateBright) {
      // Check average brightness of the zone so bright/white document corners get dedicated shadow extraction
      // (catches embossed white-with-grey-shadow watermarks like @technology on pure white paper!)
      const rawId = ctx.getImageData(0, 0, outW, outH);
      const rawD = rawId.data;
      const contentY0 = Math.max(0, padY);
      const contentY1 = Math.max(contentY0 + 1, outH - padY);
      const sampleX0 = z.name.includes('right') ? Math.round(outW * 0.45) : 0;
      const sampleX1 = z.name.includes('left') ? Math.round(outW * 0.55) : outW;
      let lumaSum = 0;
      let lumaSamples = 0;
      for (let y = contentY0; y < contentY1; y += 2) {
        for (let x = sampleX0; x < sampleX1; x += 2) {
          const p = (y * outW + x) * 4;
          lumaSum += rawD[p] * 0.299 + rawD[p + 1] * 0.587 + rawD[p + 2] * 0.114;
          lumaSamples++;
        }
      }
      const zoneAvgLuma = lumaSamples > 0 ? lumaSum / lumaSamples : 0;

      if (zoneAvgLuma > 160 && (z.name.includes('corner') || z.name.includes('edge_strip') || z.name === 'top_bar' || z.name === 'bottom_bar')) {
        // High-contrast dark-shadow booster + 1px dilation for faint white-on-white embossed corner logos
        // (catches white-outlined TECHNOLOGY over bright white windows, lampshades, skies, and flags!)
        const cShadow = createCanvas(outW, outH);
        const ctxS = cShadow.getContext('2d');
        const idS = ctxS.createImageData(outW, outH);
        const dS = idS.data;
        const shadowThresh = Math.min(240, Math.max(175, Math.round(zoneAvgLuma - 12)));
        const mask = new Uint8Array(outW * outH);
        for (let y = contentY0; y < contentY1; y++) {
          for (let x = 0; x < outW; x++) {
            const p = (y * outW + x) * 4;
            const luma = rawD[p] * 0.299 + rawD[p + 1] * 0.587 + rawD[p + 2] * 0.114;
            if (luma < shadowThresh) mask[y * outW + x] = 1;
          }
        }
        // Dilate shadow pixels by 1px strictly inside contentY0..contentY1 (keep padY pure white!)
        for (let y = 0; y < outH; y++) {
          for (let x = 0; x < outW; x++) {
            let hit = 0;
            if (y >= contentY0 && y < contentY1) {
              hit = mask[y * outW + x];
              if (!hit) {
                if (x > 0 && mask[y * outW + x - 1]) hit = 1;
                else if (x + 1 < outW && mask[y * outW + x + 1]) hit = 1;
                else if (y > contentY0 && mask[(y - 1) * outW + x]) hit = 1;
                else if (y + 1 < contentY1 && mask[(y + 1) * outW + x]) hit = 1;
              }
            }
            const v = hit ? 0 : 255;
            const o = (y * outW + x) * 4;
            dS[o] = v; dS[o + 1] = v; dS[o + 2] = v; dS[o + 3] = 255;
          }
        }
        ctxS.putImageData(idS, 0, 0);
        // Prioritize shadow-boosted variant FIRST on bright white corners!
        variants.unshift(cShadow.toBuffer('image/png'));
      }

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

      if (z.name.includes('corner') || z.name.includes('edge_strip') || z.name === 'top_bar' || z.name === 'bottom_bar') {
        const c3 = createCanvas(outW, outH);
        const ctx3 = c3.getContext('2d');
        ctx3.drawImage(c, 0, 0);
        const id3 = ctx3.getImageData(0, 0, outW, outH);
        const d3 = id3.data;
        for (let i = 0; i < d3.length; i += 4) {
          const minCh = Math.min(d3[i], d3[i + 1], d3[i + 2]);
          const luma = d3[i] * 0.299 + d3[i + 1] * 0.587 + d3[i + 2] * 0.114;
          const sat = Math.max(d3[i], d3[i + 1], d3[i + 2]) - minCh;
          // Catches crisp white logos even over vivid red/orange/blue magazine borders!
          const v = ((luma > 228 && sat < 32) || minCh > 165) ? 0 : 255;
          d3[i] = v; d3[i + 1] = v; d3[i + 2] = v; d3[i + 3] = 255;
        }
        ctx3.putImageData(id3, 0, 0);
        variants.push(c3.toBuffer('image/png'));

        const c4 = createCanvas(outW, outH);
        const ctx4 = c4.getContext('2d');
        ctx4.drawImage(c, 0, 0);
        const id4 = ctx4.getImageData(0, 0, outW, outH);
        const d4 = id4.data;
        for (let i = 0; i < d4.length; i += 4) {
          const luma = d4[i] * 0.299 + d4[i + 1] * 0.587 + d4[i + 2] * 0.114;
          const sat = Math.max(d4[i], d4[i + 1], d4[i + 2]) - Math.min(d4[i], d4[i + 1], d4[i + 2]);
          const v = (luma > 182 && sat < 42) ? 0 : 255;
          d4[i] = v; d4[i + 1] = v; d4[i + 2] = v; d4[i + 3] = 255;
        }
        ctx4.putImageData(id4, 0, 0);
        variants.push(c4.toBuffer('image/png'));
      }
    }

    for (const buf of variants) {
      try {
        const res = await worker.recognize(buf, {}, { blocks: true });
        const words = extractWordsFromTesseract(res.data);
        const lineText = words.map(w => w.text).join(' ');
        if (z.name === 'bottom_bar' && isTweetOrMetadataNoise(lineText) && !sourceUsername) continue;

        const found = matchCompetitorHandleWords(words, sourceUsername, extraTerms);

        // Universal ANY-AI-page corner @handle detector: catches "@theaireport", "@ainews", "@futuretools"
        // strictly in outer corner margins even when sourceUsername wasn't provided or differs from display name!
        if (z.name.includes('corner') || z.name === 'bottom_bar') {
          const hasTweetAgeBeside = /\b\d+[mhds]\b/i.test(lineText);
          if (!hasTweetAgeBeside) {
            for (const w of words) {
              const rawT = String(w.text || '').trim();
              if (!/^@[a-z0-9._]{3,28}$/i.test(rawT)) continue;
              const cleanAt = rawT.toLowerCase().replace(/[^a-z0-9]/g, '');
              if (ownHandleClean && (cleanAt === ownHandleClean || cleanAt.includes(ownHandleClean))) continue;
              const mappedY0 = Math.round(z.sy + w.bbox.y0 / z.scale);
              const mappedY1 = Math.round(z.sy + w.bbox.y1 / z.scale);
              const mappedCx = Math.round(z.sx + ((w.bbox.x0 + w.bbox.x1) / 2) / z.scale);
              const inStrictCorner = (mappedY1 <= H * 0.085 || mappedY0 >= H * 0.905) && (mappedCx <= W * 0.36 || mappedCx >= W * 0.64);
              if (inStrictCorner && (w.confidence || 0) >= 58) {
                found.push({ text: rawT, score: 0.92, bbox: { ...w.bbox } });
              }
            }
          }
        }

        let acceptedInVariant = 0;
        for (const m of found) {
          if (isTweetOrMetadataNoise(m.text)) continue;
          if (isEmbeddedProseWord(m, words, z.name, W, H, scaleX, z.sx, z.sy)) continue;
          const mapped = {
            zone: z.name,
            text: m.text,
            score: m.score,
            bbox: {
              x0: Math.max(0, Math.round(z.sx + m.bbox.x0 / scaleX)),
              y0: Math.max(0, Math.round(z.sy + Math.max(0, m.bbox.y0 - padY) / scaleY)),
              x1: Math.min(W, Math.round(z.sx + m.bbox.x1 / scaleX)),
              y1: Math.min(H, Math.round(z.sy + Math.max(0, m.bbox.y1 - padY) / scaleY))
            }
          };
          const bh = mapped.bbox.y1 - mapped.bbox.y0;
          if (bh >= 8 && bh <= H * 0.085) {
            allMatches.push(mapped);
            acceptedInVariant++;
          }
        }
        if (acceptedInVariant > 0) break;
      } catch (_) {}
    }
  }

  // Fallback geometry detection for stylized/hollow corner watermarks on solid white/dark document margins
  // (e.g. @technology's white-with-shadow embossed corner logo on white pages)
  const isolatedCorners = detectIsolatedCornerMarginWatermark(img, W, H);
  for (const ic of isolatedCorners) {
    allMatches.push(ic);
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

    // Find left & right horizontal line extents on row dy (STRICT thin continuous hairline: darker BOTH above & below!)
    const midX = Math.round(W / 2);
    let leftEnd = -1, leftStart = -1, leftRun = 0;
    for (let x = midX - Math.round(W * 0.04); x >= 10; x--) {
      const cL = getLuma(x, dy);
      const aL = getLuma(x, dy - 6);
      const bL = getLuma(x, dy + 6);
      const isLine = cL > 60 && (cL - aL) >= 18 && (cL - bL) >= 18;
      if (isLine) {
        if (leftEnd === -1) leftEnd = x;
        leftStart = x;
        leftRun++;
      } else if (leftRun > 0 && (leftStart - x) > 14) {
        break;
      }
    }

    let rightStart = -1, rightEnd = -1, rightRun = 0;
    for (let x = midX + Math.round(W * 0.04); x < W - 10; x++) {
      const cL = getLuma(x, dy);
      const aL = getLuma(x, dy - 6);
      const bL = getLuma(x, dy + 6);
      const isLine = cL > 60 && (cL - aL) >= 18 && (cL - bL) >= 18;
      if (isLine) {
        if (rightStart === -1) rightStart = x;
        rightEnd = x;
        rightRun++;
      } else if (rightRun > 0 && (x - rightEnd) > 14) {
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

  // Vertical search band tight enough to catch adjacent circular avatars without smearing extra photo background
  const scanY0 = Math.max(minBarY, box.y0 - Math.round(22 * uiScale));
  const scanY1 = Math.min(maxBarY, box.y1 + Math.round(26 * uiScale));
  const maxGapX = Math.max(16, Math.round(22 * uiScale));
  const maxHorizExpand = Math.round(W * 0.18);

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

  // Tight surgical padding (strictly > feather=5px so text/avatars sit 100% inside opaque core with ZERO excess blur!)
  const pad = Math.round(9 * uiScale);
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

  const feather = Math.max(4, Math.round(5 * uiScale));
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
 * Pixel-guided tight tail extension: scans outward from a corner detection strictly for actual remaining
 * letter/icon pixels (e.g. a trailing "Y" in "TECHNOLOGY"), stopping immediately once clean background resumes
 * so we NEVER over-blur or smear surrounding background imagery!
 */
function extendCornerTailBounds(bounds, origBox, W, H, uiScale = 1.0, imgData = null) {
  const centerX = (origBox.x0 + origBox.x1) / 2;
  const isRight = centerX >= W * 0.50;
  let { x0, y0, x1, y1 } = bounds;

  if (imgData) {
    const halo = sampleHaloStats(imgData, W, H, origBox.x0, origBox.y0, origBox.x1, origBox.y1);
    const isFgPx = (x, y) => {
      const ix = Math.max(0, Math.min(W - 1, x));
      const iy = Math.max(0, Math.min(H - 1, y));
      const p = (iy * W + ix) * 4;
      const diff = Math.abs(imgData[p] - halo.r) + Math.abs(imgData[p + 1] - halo.g) + Math.abs(imgData[p + 2] - halo.b);
      const luma = imgData[p] * 0.299 + imgData[p + 1] * 0.587 + imgData[p + 2] * 0.114;
      return diff > 68 || (halo.luma < 150 && luma > 210);
    };
    const maxTail = Math.round(32 * uiScale);
    const stopGap = Math.max(5, Math.round(7 * uiScale));

    if (isRight && origBox.x1 >= W * 0.74) {
      let gap = 0;
      let farX = origBox.x1;
      for (let x = origBox.x1 + 1; x <= Math.min(W - 1, origBox.x1 + maxTail); x++) {
        let hits = 0;
        for (let y = origBox.y0; y <= origBox.y1; y += 2) {
          if (isFgPx(x, y)) hits++;
        }
        if (hits >= 2) { farX = x; gap = 0; }
        else { gap++; if (gap > stopGap) break; }
      }
      x1 = Math.min(W - 1, Math.max(x1, farX + Math.round(7 * uiScale)));
      x0 = Math.max(0, Math.min(x0, origBox.x0 - Math.round(7 * uiScale)));
    } else if (!isRight && origBox.x0 <= W * 0.26) {
      let gap = 0;
      let farX = origBox.x0;
      for (let x = origBox.x0 - 1; x >= Math.max(0, origBox.x0 - maxTail); x--) {
        let hits = 0;
        for (let y = origBox.y0; y <= origBox.y1; y += 2) {
          if (isFgPx(x, y)) hits++;
        }
        if (hits >= 2) { farX = x; gap = 0; }
        else { gap++; if (gap > stopGap) break; }
      }
      x0 = Math.max(0, Math.min(x0, farX - Math.round(7 * uiScale)));
      x1 = Math.min(W - 1, Math.max(x1, origBox.x1 + Math.round(7 * uiScale)));
    }
  } else {
    if (isRight && origBox.x1 >= W * 0.76) {
      x1 = Math.min(W - 1, Math.max(x1, origBox.x1 + Math.round(14 * uiScale)));
      x0 = Math.max(0, Math.min(x0, origBox.x0 - Math.round(8 * uiScale)));
    } else if (!isRight && origBox.x0 <= W * 0.24) {
      x0 = Math.max(0, Math.min(x0, origBox.x0 - Math.round(12 * uiScale)));
      x1 = Math.min(W - 1, Math.max(x1, origBox.x1 + Math.round(12 * uiScale)));
    }
  }

  y0 = Math.max(0, Math.min(y0, origBox.y0 - Math.round(6 * uiScale)));
  y1 = Math.min(H - 1, Math.max(y1, origBox.y1 + Math.round(6 * uiScale)));
  return { ...bounds, x0, y0, x1, y1 };
}

/**
 * Draws the studio-grade destination corner brand lockup:
 * - Always displays Brand Name (e.g. "CULT INFORMATION") on Line 1 + Instagram Handle (e.g. "@cult_information")
 *   in the page's signature theme accent color (#CCFF00) directly underneath whenever handleLabel is available!
 * - On dark backgrounds: clean borderless lockup with crisp dark drop shadow.
 * - On bright/noisy photo corners (e.g. white walls or bright red photos): sleek translucent dark glass pill
 *   so BOTH white brand name AND Electric Lime handle pop with 100% readability.
 */
function drawCornerBrandLockup(ctx, W, H, opts) {
  const {
    rawBrandLabel,
    handleLabel,
    themeAccent,
    box,
    expanded,
    meanLuma,
    isSolidBg,
    isProfileHeader,
    compactSingleLine = false,
    uiScale = 1.0
  } = opts;

  const centerX = (box.x0 + box.x1) / 2;
  const isRight = centerX >= W * 0.50;
  const isTop = box.y1 <= H * 0.20;
  const showHandle = !compactSingleLine && Boolean(handleLabel);

  const titleSize = compactSingleLine
    ? Math.max(13, Math.min(Math.round(17 * uiScale), Math.round((box.y1 - box.y0) * 1.15)))
    : Math.round((isProfileHeader ? 24 : 21) * uiScale);
  const handleSize = Math.round((isProfileHeader ? 17 : 15.5) * uiScale);
  const tracking = Math.max(1.2 * uiScale, Math.round(titleSize * 0.07));
  const lineGap = Math.round((isProfileHeader ? 24 : 21) * uiScale);

  ctx.save();
  ctx.font = `900 ${titleSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
  const titleChars = Array.from(rawBrandLabel);
  const titleW = titleChars.reduce((s, ch) => s + ctx.measureText(ch).width, 0) + Math.max(0, titleChars.length - 1) * tracking;

  let handleW = 0;
  if (showHandle) {
    ctx.font = `700 ${handleSize}px "RobotoBold", "Segoe UI", Arial, sans-serif`;
    handleW = ctx.measureText(handleLabel).width;
  }

  const contentW = Math.max(titleW, handleW);
  const contentH = showHandle ? (titleSize + handleSize + Math.round(6 * uiScale)) : titleSize;

  // Bright or noisy photo corners get a subtle dark-glass badge pill so white + #CCFF00 always pop cleanly
  const needsDarkGlassPill = meanLuma >= 118;
  const pillPadX = Math.round(12 * uiScale);
  const pillPadY = Math.round(7 * uiScale);
  const edgeMargin = Math.round(18 * uiScale);

  const anchorX = compactSingleLine
    ? (isRight ? Math.min(W - edgeMargin, box.x1) : Math.max(edgeMargin, box.x0))
    : (isRight
      ? Math.min(W - edgeMargin - (needsDarkGlassPill ? pillPadX : 0), Math.max(box.x1, Math.round(W * 0.972)))
      : Math.max(edgeMargin + (needsDarkGlassPill ? pillPadX : 0), box.x0));

  // Anchor vertically near the erased watermark without clipping top or bottom frame edges
  let blockCenterY = Math.round((expanded.y0 + expanded.y1) / 2);
  if (compactSingleLine) {
    // Stay strictly centered on the original thin-border logo Y band so we never cross into artwork below!
    blockCenterY = Math.round((box.y0 + box.y1) / 2);
  } else {
    const halfBlockH = Math.round(contentH / 2) + (needsDarkGlassPill ? pillPadY : 0);
    const minCenterY = Math.round(14 * uiScale) + halfBlockH;
    const maxCenterY = H - Math.round(14 * uiScale) - halfBlockH;
    if (isTop) {
      blockCenterY = Math.max(minCenterY, Math.min(blockCenterY + Math.round(4 * uiScale), Math.round(H * 0.075)));
    } else {
      blockCenterY = Math.min(maxCenterY, Math.max(blockCenterY, Math.round(H * 0.92)));
    }
  }

  if (needsDarkGlassPill) {
    const pillW = Math.round(contentW + pillPadX * 2);
    const pillH = Math.round(contentH + pillPadY * 2);
    const pillX = isRight ? Math.round(anchorX - contentW - pillPadX) : Math.round(anchorX - pillPadX);
    const pillY = Math.round(blockCenterY - pillH / 2);
    const radius = Math.round(10 * uiScale);

    ctx.save();
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(pillX, pillY, pillW, pillH, radius);
    } else {
      ctx.rect(pillX, pillY, pillW, pillH);
    }
    ctx.fillStyle = 'rgba(10, 12, 16, 0.80)';
    ctx.fill();
    ctx.lineWidth = Math.max(1, 1.2 * uiScale);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.stroke();
    ctx.restore();
  }

  ctx.textBaseline = 'middle';
  ctx.textAlign = isRight ? 'right' : 'left';
  if (!needsDarkGlassPill && !isSolidBg) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.88)';
    ctx.shadowBlur = Math.round(7 * uiScale);
    ctx.shadowOffsetY = Math.round(1.5 * uiScale);
  }

  const titleY = showHandle ? Math.round(blockCenterY - lineGap * 0.44) : blockCenterY;
  const handleY = Math.round(blockCenterY + lineGap * 0.56);

  // Line 1: Destination Brand Name in crisp pure white
  ctx.font = `900 ${titleSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = '#FFFFFF';
  drawTrackedText(ctx, rawBrandLabel, anchorX, titleY, tracking, isRight ? 'right' : 'left');

  // Line 2: Destination Instagram Handle in signature theme accent (#CCFF00) directly underneath!
  if (showHandle) {
    ctx.font = `700 ${handleSize}px "RobotoBold", "Segoe UI", Arial, sans-serif`;
    ctx.fillStyle = themeAccent.hex;
    ctx.fillText(handleLabel, anchorX, handleY);
  }

  ctx.restore();
}

/**
 * Safe 4x high-zoom OCR verification on a sibling carousel corner ROI:
 * NEVER blindly overwrites tweet timestamps ("3:01 PM · Nov 28 · 1.6M Views")!
 * Only confirms a corner watermark when zoomed OCR matches sourceUsername, extraTerms, or an explicit non-tweet @handle.
 */
async function verifySiblingCornerByHighZoomOcr(img, W, H, normHint, sourceUsername, extraTerms, worker, ownHandle = '') {
  if (
    !normHint || !worker ||
    !Number.isFinite(normHint.nx0) || !Number.isFinite(normHint.ny0) ||
    !Number.isFinite(normHint.nx1) || !Number.isFinite(normHint.ny1)
  ) return null;
  const padX = Math.round(W * 0.03);
  const padY = Math.round(H * 0.015);
  const sx = Math.max(0, Math.floor(normHint.nx0 * W) - padX);
  const sy = Math.max(0, Math.floor(normHint.ny0 * H) - padY);
  const ex = Math.min(W, Math.ceil(normHint.nx1 * W) + padX);
  const ey = Math.min(H, Math.ceil(normHint.ny1 * H) + padY);
  const sw = ex - sx;
  const sh = ey - sy;
  if (sw < 24 || sh < 10) return null;

  const { createCanvas } = require('@napi-rs/canvas');
  const scale = 4.0;
  const outW = Math.round(sw * scale);
  const outH = Math.round(sh * scale);
  const c = createCanvas(outW, outH);
  const ctx = c.getContext('2d');
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

  // Build crisp bright-isolated pass for noisy corners
  const cIso = createCanvas(outW, outH);
  const ctxIso = cIso.getContext('2d');
  ctxIso.drawImage(c, 0, 0);
  const id = ctxIso.getImageData(0, 0, outW, outH);
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
    const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
    const v = (luma > 195 && sat < 45) ? 0 : 255;
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  ctxIso.putImageData(id, 0, 0);

  // Also build un-stretched shadow-boosted variant for faint white-on-white sky/flag corner logos (e.g. TECHNOLOGY over white sky!)
  const sxScale = 2.4, syScale = 4.2, unPadY = 16;
  const uW = Math.round(sw * sxScale);
  const uH = Math.round(sh * syScale) + unPadY * 2;
  const cUn = createCanvas(uW, uH);
  const ctxUn = cUn.getContext('2d');
  ctxUn.fillStyle = '#FFFFFF';
  ctxUn.fillRect(0, 0, uW, uH);
  ctxUn.drawImage(img, sx, sy, sw, sh, 0, unPadY, uW, uH - unPadY * 2);
  const idUn = ctxUn.getImageData(0, 0, uW, uH);
  const dUn = idUn.data;
  let brightLumaSum = 0, brightSamples = 0, edgeCount = 0;
  for (let i = 0; i < dUn.length; i += 16) {
    brightLumaSum += dUn[i] * 0.299 + dUn[i + 1] * 0.587 + dUn[i + 2] * 0.114;
    brightSamples++;
  }
  const avgRoiLuma = brightSamples > 0 ? (brightLumaSum / brightSamples) : 128;
  for (let y = unPadY + 1; y < uH - unPadY - 1; y += 2) {
    for (let x = 1; x < uW - 1; x += 2) {
      const p = (y * uW + x) * 4;
      const pR = p + 4;
      const pD = ((y + 1) * uW + x) * 4;
      const diff = Math.abs(dUn[p] - dUn[pR]) + Math.abs(dUn[p] - dUn[pD]);
      if (diff >= 18) edgeCount++;
    }
  }
  // Shadow/edge isolate for bright white-on-white corners
  for (let i = 0; i < dUn.length; i += 4) {
    const luma = dUn[i] * 0.299 + dUn[i + 1] * 0.587 + dUn[i + 2] * 0.114;
    const v = avgRoiLuma > 180 ? (luma < 238 ? 0 : 255) : (luma > 185 ? 0 : 255);
    dUn[i] = v; dUn[i + 1] = v; dUn[i + 2] = v; dUn[i + 3] = 255;
  }
  ctxUn.putImageData(idUn, 0, 0);

  const ownClean = String(ownHandle || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const ocrCandidates = [
    { buf: c.toBuffer('image/png'), mx: scale, my: scale, py: 0 },
    { buf: cIso.toBuffer('image/png'), mx: scale, my: scale, py: 0 },
    { buf: cUn.toBuffer('image/png'), mx: sxScale, my: syScale, py: unPadY }
  ];

  for (const cand of ocrCandidates) {
    try {
      const res = await worker.recognize(cand.buf, {}, { blocks: true });
      const words = extractWordsFromTesseract(res.data);
      const joined = words.map(w => w.text).join(' ');
      if (isTweetOrMetadataNoise(joined)) return null;

      const matched = matchCompetitorHandleWords(words, sourceUsername, extraTerms);
      if (matched.length > 0) {
        const m = matched[0];
        return {
          zone: normHint.zone || 'sibling_verified_corner',
          text: m.text,
          score: m.score,
          bbox: {
            x0: Math.round(sx + m.bbox.x0 / cand.mx),
            y0: Math.round(sy + Math.max(0, m.bbox.y0 - cand.py) / cand.my),
            x1: Math.round(sx + m.bbox.x1 / cand.mx),
            y1: Math.round(sy + Math.max(1, m.bbox.y1 - cand.py) / cand.my)
          }
        };
      }

      for (const w of words) {
        const t = String(w.text || '').trim();
        if (/^@[a-z0-9._]{3,28}$/i.test(t) && (w.confidence || 0) >= 58) {
          const cleanAt = t.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (ownClean && (cleanAt === ownClean || cleanAt.includes(ownClean))) continue;
          return {
            zone: normHint.zone || 'sibling_verified_corner',
            text: t,
            score: 0.90,
            bbox: {
              x0: Math.round(sx + w.bbox.x0 / cand.mx),
              y0: Math.round(sy + Math.max(0, w.bbox.y0 - cand.py) / cand.my),
              x1: Math.round(sx + w.bbox.x1 / cand.mx),
              y1: Math.round(sy + Math.max(1, w.bbox.y1 - cand.py) / cand.my)
            }
          };
        }
      }
    } catch (_) {}
  }

  // Strong Sibling Corner Consensus Fallback (for faint white-on-white sky/window/flag logos where OCR fails):
  // If >= 3 sibling slides in this EXACT carousel confirmed the competitor logo at this exact corner coordinate
  // AND there is visible edge/shadow activity inside the corner ROI, apply the verified consensus swap!
  if ((normHint.confirmCount || 0) >= 3 && edgeCount >= 40) {
    return {
      zone: normHint.zone || 'sibling_verified_corner',
      text: '[SIBLING_CONSENSUS_CORNER]',
      score: 0.88,
      bbox: {
        x0: Math.max(0, Math.floor(normHint.nx0 * W)),
        y0: Math.max(0, Math.floor(normHint.ny0 * H)),
        x1: Math.min(W - 1, Math.ceil(normHint.nx1 * W)),
        y1: Math.min(H - 1, Math.ceil(normHint.ny1 * H))
      }
    };
  }
  return null;
}

/**
 * Fast local deterministic slide role classifier (offline fallback when Gemini Vision is unavailable).
 * Distinguishes tweet/meme screenshots & full-page plain text prompts from editorial news cards.
 */
async function classifySlideLocally(img, W, H, worker, isCoverSlide = false) {
  if (!worker) return isCoverSlide ? 'editorial_cover' : 'editorial_news_card';
  const { createCanvas } = require('@napi-rs/canvas');

  try {
    // Quick top-30% + bottom-15% check for X/Twitter chrome ("<- Post", "@user · 2h", "Views", "Made with Grok")
    const scale = Math.min(1.0, 720 / Math.max(W, 1));
    const sw = Math.round(W * scale);
    const sh = Math.round(H * scale);
    const c = createCanvas(sw, sh);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, sw, sh);

    // Invert dark screens cleanly so white-on-black tweets & prompts read crisply
    const id = ctx.getImageData(0, 0, sw, sh);
    const d = id.data;
    let darkPx = 0;
    for (let i = 0; i < d.length; i += 4) {
      const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      if (luma < 50) darkPx++;
    }
    const isMostlyDark = darkPx / Math.max(1, sw * sh) >= 0.55;
    if (isMostlyDark) {
      for (let i = 0; i < d.length; i += 4) {
        const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        const v = luma > 130 ? 0 : 255;
        d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
      }
      ctx.putImageData(id, 0, 0);
    }

    const res = await worker.recognize(c.toBuffer('image/png'), {}, { blocks: true });
    const text = String(res.data?.text || '');
    const words = extractWordsFromTesseract(res.data);

    // Tweet / X screenshot signature
    const hasTweetHeader = /@[a-z0-9_]{2,}\s*[·•.-]\s*\d+\s*[smhd]\b/i.test(text) || /\b\d{1,2}:\d{2}\s*(?:am|pm)\b.*\bviews?\b/i.test(text);
    const hasMemeChrome = /\b(?:made\s+with\s+grok|imgflip\.com)\b/i.test(text);
    if (hasTweetHeader || hasMemeChrome) {
      return 'tweet_or_meme_screenshot';
    }

    // Plain full-page text prompt / document signature (many small-font body words >= 55 words)
    const smallBodyWords = words.filter(w => {
      const bh = (w.bbox.y1 - w.bbox.y0) / scale;
      return bh >= 10 && bh <= H * 0.028 && (w.confidence || 0) >= 50;
    });
    if (!isCoverSlide && smallBodyWords.length >= 55) {
      return 'text_document_prompt';
    }
  } catch (_) {}

  return isCoverSlide ? 'editorial_cover' : 'editorial_news_card';
}

/**
 * Stage 3 (Deterministic Self-Review Visual QA):
 * Inspects edited pixel data vs original pixel data BEFORE finalizing any slide:
 * - Catches white-paper/card neon bleed (e.g. black text on white card accidentally tinted #CCFF00)
 * - Catches non-cover divider bar collisions
 * - Reports exact QA pass/fail flags so bad edits are auto-reverted before publishing!
 */
function reviewEditedSlideQuality(origData, editedData, W, H, themeAccent, meta = {}) {
  const issues = [];
  let whitePaperBleedPx = 0;

  // Sample every 2nd pixel across slide to detect white-paper-turned-neon-accent bleed
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const p = (y * W + x) * 4;
      const or = origData[p], og = origData[p + 1], ob = origData[p + 2];
      const er = editedData[p], eg = editedData[p + 1], eb = editedData[p + 2];
      if (Math.abs(er - or) + Math.abs(eg - og) + Math.abs(eb - ob) < 45) continue;

      const origLuma = or * 0.299 + og * 0.587 + ob * 0.114;
      const origChroma = Math.max(or, og, ob) - Math.min(or, og, ob);
      const editHsl = rgbToHsl(er, eg, eb);

      // Ignore legitimate corner lockup pill area (top 9% / bottom 9% corners)
      const inCornerMargin = (y <= H * 0.09 || y >= H * 0.90) && (x <= W * 0.35 || x >= W * 0.65);
      if (inCornerMargin) continue;

      // White/cream paper background pixel suddenly turned vivid theme accent?
      if (origLuma >= 180 && origChroma <= 35 && editHsl.s >= 0.48 && hueDistance(editHsl.h, themeAccent.h) <= 36) {
        // Distinguish real white-letter-on-black-card tinting from white-paper-card tinting:
        // Sample a 7x7 local grid (+/-36px, step 12) in the ORIGINAL image.
        // On a real white/cream paper card, >=72% of the local patch is bright paper and <=14% is dark backdrop.
        // On tightly stacked bold white headlines over black, dark gaps between strokes & lines are 30-60%!
        let brightLocal = 0;
        let darkLocal = 0;
        let totalLocal = 0;
        for (let dy = -36; dy <= 36; dy += 12) {
          const ny = Math.max(0, Math.min(H - 1, y + dy));
          for (let dx = -36; dx <= 36; dx += 12) {
            const nx = Math.max(0, Math.min(W - 1, x + dx));
            const np = (ny * W + nx) * 4;
            const nLuma = origData[np] * 0.299 + origData[np + 1] * 0.587 + origData[np + 2] * 0.114;
            const nChroma = Math.max(origData[np], origData[np + 1], origData[np + 2]) - Math.min(origData[np], origData[np + 1], origData[np + 2]);
            totalLocal++;
            if (nLuma >= 185 && nChroma <= 38) brightLocal++;
            else if (nLuma < 60) darkLocal++;
          }
        }
        const brightFrac = brightLocal / Math.max(1, totalLocal);
        const darkFrac = darkLocal / Math.max(1, totalLocal);
        if (brightFrac >= 0.72 && darkFrac <= 0.14) whitePaperBleedPx += 4;
      }
    }
  }

  let shouldRevertRecolor = false;
  let shouldRevertBrandOverlay = false;

  if (whitePaperBleedPx >= 180) {
    issues.push(`white_card_bleed(${whitePaperBleedPx}px)`);
    shouldRevertRecolor = true;
  }

  if (meta.isCoverSlide === false && meta.drewDividerBar) {
    issues.push('non_cover_divider_collision');
    shouldRevertBrandOverlay = true;
  }

  return {
    approved: issues.length === 0,
    issues,
    whitePaperBleedPx,
    shouldRevertRecolor,
    shouldRevertBrandOverlay
  };
}

/**
 * Performs 3-stage Analyze -> Execute -> Self-Review QA brand swap & theme recoloring on a single carousel/photo slide.
 */
async function brandSwapSingleSlide(imagePath, options = {}) {
  const {
    sourceUsername = '',
    page = {},
    worker = null,
    outputDir = null,
    extraCompetitorTerms = [],
    siblingCornerHint = null,
    isCoverSlide = true,
    slideIndex = 0,
    totalSlides = 1,
    useAiVision = true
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
    const {
      analyzeSlideWithGeminiVision,
      reviewEditedSlideWithGeminiVision
    } = require('./slideVisionArchitect');

    if (!localWorker) {
      const Tesseract = require('tesseract.js');
      localWorker = await Tesseract.createWorker('eng');
      ownsWorker = true;
    }

    const img = await loadImage(absPath);
    const W = img.width;
    const H = img.height;

    const themeAccent = resolveThemeAccent(page, options.accentHex || null);
    const handleLabel = page.handle ? (page.handle.startsWith('@') ? page.handle : `@${page.handle}`) : '';
    const rawBrandLabel = (
      options.brandText ||
      page.middle_brand_name ||
      page.brand_display_name ||
      page.name ||
      (page.handle ? page.handle.replace(/^@+/, '').replace(/_/g, ' ') : 'CULT INFORMATION')
    ).trim().toUpperCase();

    // ── STAGE 1: SMART PER-SLIDE VISUAL ANALYSIS (Gemini Vision when available + Local Vision Classifier) ──
    let visionPlan = null;
    if (useAiVision) {
      visionPlan = await analyzeSlideWithGeminiVision(absPath, {
        sourceUsername,
        slideIndex,
        totalSlides,
        destinationHandle: handleLabel || '@cult_information'
      });
    }

    const slideRole = visionPlan?.slideRole || await classifySlideLocally(img, W, H, localWorker, isCoverSlide);
    const mergedExtraTerms = [...extraCompetitorTerms];
    if (visionPlan?.sourceBrandNameDetected && visionPlan.sourceBrandNameDetected.length >= 3) {
      mergedExtraTerms.push(visionPlan.sourceBrandNameDetected);
    }

    const isLastSlide = Boolean(options.isLastSlide) || (
      typeof options.slideIndex === 'number' &&
      typeof options.totalSlides === 'number' &&
      options.totalSlides > 1 &&
      options.slideIndex === options.totalSlides - 1
    );

    const detections = await detectSourceBrandLocationsOnSlide(img, sourceUsername, localWorker, mergedExtraTerms, {
      isCoverSlide: isCoverSlide && slideRole !== 'tweet_or_meme_screenshot' && slideRole !== 'text_document_prompt',
      isLastSlide: isLastSlide && slideRole !== 'tweet_or_meme_screenshot' && slideRole !== 'text_document_prompt',
      scanAllSlidesForCenteredBrand: slideRole !== 'tweet_or_meme_screenshot' && slideRole !== 'text_document_prompt',
      ownHandle: handleLabel
    });

    // Merge tight Gemini Vision competitor mark detections (enables universal ANY-AI-page tracking!)
    if (visionPlan && Array.isArray(visionPlan.competitorMarks)) {
      for (const gm of visionPlan.competitorMarks) {
        if (gm.kind === 'divider_bar_logo' && !isCoverSlide) continue;
        if (isTweetOrMetadataNoise(gm.text)) continue;
        const [ymin, xmin, ymax, xmax] = gm.box_1000;
        const gBox = {
          x0: Math.max(0, Math.round((xmin / 1000) * W)),
          y0: Math.max(0, Math.round((ymin / 1000) * H)),
          x1: Math.min(W - 1, Math.round((xmax / 1000) * W)),
          y1: Math.min(H - 1, Math.round((ymax / 1000) * H))
        };
        const gw = gBox.x1 - gBox.x0;
        const gh = gBox.y1 - gBox.y0;
        if (gw < 16 || gh < 8 || gh > H * 0.10) continue;
        const alreadyFound = detections.some(d => {
          const ix0 = Math.max(d.bbox.x0, gBox.x0);
          const iy0 = Math.max(d.bbox.y0, gBox.y0);
          const ix1 = Math.min(d.bbox.x1, gBox.x1);
          const iy1 = Math.min(d.bbox.y1, gBox.y1);
          return ix1 > ix0 && iy1 > iy0;
        });
        if (!alreadyFound) {
          detections.push({
            zone: gm.kind === 'divider_bar_logo' ? 'vision_divider_logo' : 'vision_corner_mark',
            text: gm.text || '[VISION_BRAND]',
            score: 0.94,
            bbox: gBox
          });
        }
      }
    }

    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, W, H);
    const origImgDataCopy = new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
    const fullImgData = origImgDataCopy;

    // Cover-Slide ONLY graphical divider-bar fallback (NEVER runs on inner/last slides, tweets, or text documents!)
    if (
      detections.length === 0 &&
      isCoverSlide &&
      slideRole !== 'tweet_or_meme_screenshot' &&
      slideRole !== 'text_document_prompt'
    ) {
      const dividerRows = findHorizontalDividerCandidateRows(img);
      const geomLockup = detectStandaloneDividerBarLockup(fullImgData, W, H, dividerRows);
      if (geomLockup) detections.push(geomLockup);
    }

    // Safe 4x High-Zoom OCR Sibling Corner Verification (NEVER blindly overwrites tweet timestamps!)
    const hasDetectedCorner = detections.some(d => d.bbox.y1 <= H * 0.16 || d.bbox.y0 >= H * 0.85);
    if (!hasDetectedCorner && siblingCornerHint && slideRole !== 'tweet_or_meme_screenshot') {
      const verifiedSibling = await verifySiblingCornerByHighZoomOcr(
        img, W, H, siblingCornerHint, sourceUsername, mergedExtraTerms, localWorker, handleLabel
      );
      if (verifiedSibling) detections.push(verifiedSibling);
    }

    // Merge stacked/adjacent corner detections (e.g. "Evolving" + "@evolving.ai") into ONE clean profile-header cluster
    const mergedDetections = mergeCornerHeaderDetections(detections, W, H);

    let detectedDividerInfo = null;
    let detectedHeadlineAnchorY = null;
    let drewDividerBar = false;

    // ── STAGE 2: SURGICAL BRAND ERASURE & REPLACEMENT ──
    for (const det of mergedDetections) {
      const box = det.bbox;
      const boxW = Math.max(20, box.x1 - box.x0);
      const boxH = Math.max(12, box.y1 - box.y0);
      const centerX = (box.x0 + box.x1) / 2;
      const centerY = (box.y0 + box.y1) / 2;
      const uiScale = Math.max(0.75, W / 1080);

      if (det.isCornerCluster) {
        const haloCheck = sampleHaloStats(fullImgData, W, H, box.x0, box.y0, box.x1, box.y1);
        // Detect ultra-thin framed top borders (e.g. TIME magazine 44px red border with white inner frame right below)
        // by checking for a sharp horizontal color seam 6..24px below box.y1 — avoids affecting normal open dark corners!
        let hasHorizontalBorderSeamBelow = false;
        if (!det.isProfileHeader && haloCheck.isSolid && box.y1 <= Math.round(H * 0.038) && boxH <= Math.round(H * 0.022)) {
          const refY = Math.max(0, Math.min(H - 1, Math.round((box.y0 + box.y1) / 2)));
          const refX = Math.max(0, box.x0 - 12);
          const rp = (refY * W + refX) * 4;
          const bR = fullImgData[rp], bG = fullImgData[rp + 1], bB = fullImgData[rp + 2];
          let seamHits = 0;
          const probeXs = [box.x0, Math.round((box.x0 + box.x1) / 2), Math.min(W - 1, box.x1 - 4)];
          for (let dy = 6; dy <= 24; dy += 3) {
            const py = Math.min(H - 1, box.y1 + dy);
            let rowDiffs = 0;
            for (const px of probeXs) {
              const q = (py * W + px) * 4;
              const dist = Math.abs(fullImgData[q] - bR) + Math.abs(fullImgData[q + 1] - bG) + Math.abs(fullImgData[q + 2] - bB);
              if (dist >= 120) rowDiffs++;
            }
            if (rowDiffs >= 2) seamHits++;
          }
          hasHorizontalBorderSeamBelow = seamHits >= 2;
        }
        const isThinTopBorderMark = hasHorizontalBorderSeamBelow;
        const shouldExpandForAvatar = !isThinTopBorderMark && Boolean(det.isProfileHeader || haloCheck.isSolid);
        const baseBounds = shouldExpandForAvatar
          ? expandCornerHeaderBounds(fullImgData, W, H, box, uiScale)
          : {
              x0: Math.max(0, box.x0 - Math.round((isThinTopBorderMark ? 10 : 8) * uiScale)),
              y0: Math.max(0, box.y0 - Math.round((isThinTopBorderMark ? 5 : 6) * uiScale)),
              x1: Math.min(W - 1, box.x1 + Math.round((isThinTopBorderMark ? 10 : 8) * uiScale)),
              y1: Math.min(H - 1, box.y1 + Math.round((isThinTopBorderMark ? 5 : 6) * uiScale)),
              expandedByAvatar: false
            };
        const expanded = isThinTopBorderMark
          ? baseBounds
          : extendCornerTailBounds(baseBounds, box, W, H, uiScale, fullImgData);

        let meanLuma = haloCheck.luma;
        if (isThinTopBorderMark && haloCheck.isSolid) {
          // Sample solid border color strictly to the LEFT of the logo (same Y band) for a 100% spotless fill!
          const sampleX0 = Math.max(0, expanded.x0 - 24);
          const sampleX1 = Math.max(sampleX0 + 1, expanded.x0 - 2);
          let rS = 0, gS = 0, bS = 0, cntS = 0;
          for (let sy = expanded.y0; sy <= expanded.y1; sy++) {
            for (let sx = sampleX0; sx < sampleX1; sx++) {
              const p = (sy * W + sx) * 4;
              rS += fullImgData[p];
              gS += fullImgData[p + 1];
              bS += fullImgData[p + 2];
              cntS++;
            }
          }
          if (cntS > 0) {
            const mr = Math.round(rS / cntS);
            const mg = Math.round(gS / cntS);
            const mb = Math.round(bS / cntS);
            ctx.fillStyle = `rgb(${mr}, ${mg}, ${mb})`;
            ctx.fillRect(expanded.x0, expanded.y0, expanded.x1 - expanded.x0 + 1, expanded.y1 - expanded.y0 + 1);
            meanLuma = mr * 0.299 + mg * 0.587 + mb * 0.114;
          } else {
            const tightBg = eraseRegionCleanly(ctx, W, H, expanded.x0, expanded.y0, expanded.x1, expanded.y1);
            meanLuma = tightBg.luma;
          }
        } else if (shouldExpandForAvatar) {
          const erased = buildSeamlessCornerErasePatch(fullImgData, W, H, expanded, uiScale);
          ctx.drawImage(erased.patchCanvas, erased.x0, erased.y0);
          meanLuma = erased.meanLuma;
        } else {
          const tightBg = eraseRegionCleanly(ctx, W, H, expanded.x0, expanded.y0, expanded.x1, expanded.y1);
          meanLuma = tightBg.luma;
        }

        drawCornerBrandLockup(ctx, W, H, {
          rawBrandLabel,
          handleLabel,
          themeAccent,
          box,
          expanded,
          meanLuma,
          isSolidBg: haloCheck.isSolid,
          isProfileHeader: Boolean(det.isProfileHeader),
          compactSingleLine: isThinTopBorderMark,
          uiScale
        });
        continue;
      }

      // Check for flanking horizontal divider bar (ONLY allowed on cover slides!)
      const divider = isCoverSlide ? detectDividerBarAroundBox(fullImgData, W, H, box) : { found: false };
      det.hasDivider = Boolean(divider.found);
      if (divider.found) {
        drewDividerBar = true;
        if (!detectedDividerInfo) detectedDividerInfo = divider;
      } else if (
        !detectedHeadlineAnchorY &&
        Math.abs(centerX - W / 2) < W * 0.16 &&
        box.y1 > H * 0.36 &&
        box.y1 < H * 0.86
      ) {
        detectedHeadlineAnchorY = box.y1;
      }

      const padX = Math.max(Math.round(8 * uiScale), Math.round(boxH * 0.35));
      const padY = Math.max(Math.round(6 * uiScale), Math.round(boxH * 0.35));

      let eraseX0 = box.x0 - padX;
      let eraseX1 = box.x1 + padX;
      let eraseY0 = box.y0 - padY;
      let eraseY1 = box.y1 + padY;

      if (divider.found) {
        const lineEraseHalfH = Math.max(5, Math.round(6 * uiScale));
        eraseRegionCleanly(ctx, W, H, divider.lineLeftX - Math.round(6 * uiScale), divider.lineY - lineEraseHalfH, divider.lineRightX + Math.round(6 * uiScale), divider.lineY + lineEraseHalfH);
        let topHalfH = Math.round(18 * uiScale);
        let botHalfH = Math.round(18 * uiScale);

        // Detect circular/square center emblem/avatar sitting on the divider line (e.g. @theaifocus round logo)
        // by scanning +/-58px above & below divider.lineY inside the center logo gap for bright ring/emblem pixels!
        const cxMid = Math.round(W / 2);
        const badgeHalfW = Math.round(58 * uiScale);
        const bx0 = Math.max(0, cxMid - badgeHalfW);
        const bx1 = Math.min(W - 1, cxMid + badgeHalfW);
        const maxBadgeHalfH = Math.round(56 * uiScale);
        let foundTopArc = 0;
        let foundBotArc = 0;
        const isRingOrBadgeRow = (ry) => {
          if (ry < 0 || ry >= H) return false;
          let brightCenter = 0;
          let darkEdge = 0;
          let centerN = 0;
          let edgeN = 0;
          const rowOff = ry * W * 4;
          for (let x = bx0; x <= bx1; x += 2) {
            const p = rowOff + x * 4;
            const r = origImgDataCopy[p], g = origImgDataCopy[p + 1], b = origImgDataCopy[p + 2];
            const l = r * 0.299 + g * 0.587 + b * 0.114;
            const ch = Math.max(r, g, b) - Math.min(r, g, b);
            const distFromCenter = Math.abs(x - cxMid);
            if (distFromCenter <= Math.round(44 * uiScale)) {
              centerN++;
              if (l >= 165 || ch >= 55) brightCenter++;
            } else {
              edgeN++;
              if (l < 90) darkEdge++;
            }
          }
          // Circular ring or centered emblem has bright/colored pixels inside +/-44px framed by darker outer edges
          return centerN > 0 && edgeN > 0 && (brightCenter / centerN) >= 0.08 && (darkEdge / edgeN) >= 0.45;
        };
        for (let dy = Math.round(18 * uiScale); dy <= maxBadgeHalfH; dy += 2) {
          if (isRingOrBadgeRow(divider.lineY - dy)) foundTopArc = dy;
          if (isRingOrBadgeRow(divider.lineY + dy)) foundBotArc = dy;
        }
        // Only erase a tall center box strictly around the circular emblem (W/2 +/- 54px) so adjacent artwork
        // left/right of the emblem (like parchment cards) stays 100% untouched, then erase the tight text strip!
        if (foundTopArc >= Math.round(22 * uiScale) && foundBotArc >= Math.round(22 * uiScale)) {
          const circleTopH = Math.min(maxBadgeHalfH, foundTopArc + Math.round(8 * uiScale));
          const circleBotH = Math.min(maxBadgeHalfH, foundBotArc + Math.round(8 * uiScale));
          const circleHalfW = Math.round(54 * uiScale);
          eraseRegionCleanly(
            ctx, W, H,
            Math.max(0, cxMid - circleHalfW),
            Math.max(0, divider.lineY - circleTopH),
            Math.min(W, cxMid + circleHalfW),
            Math.min(H, divider.lineY + circleBotH)
          );
        }

        eraseY0 = Math.max(0, divider.lineY - topHalfH);
        eraseY1 = Math.min(H, divider.lineY + botHalfH);
        if (typeof divider.gapLeftX === 'number' && typeof divider.gapRightX === 'number') {
          eraseX0 = Math.min(eraseX0, divider.gapLeftX - Math.round(6 * uiScale));
          eraseX1 = Math.max(eraseX1, divider.gapRightX + Math.round(6 * uiScale));
        }
      }
      const bgStats = eraseRegionCleanly(ctx, W, H, eraseX0, eraseY0, eraseX1, eraseY1);

      const isDarkBg = bgStats.luma < 145;
      const textColor = isDarkBg ? '#FFFFFF' : '#111111';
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
        const anchorX = Math.round(W / 2);
        const anchorY = divider.lineY;
        const measured = drawTrackedText(ctx, rawBrandLabel, anchorX, anchorY, tracking, 'center');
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
        const rightAnchor = Math.min(W - Math.round(18 * uiScale), Math.max(box.x1, Math.round(W * 0.97)));
        drawTrackedText(ctx, rawBrandLabel, rightAnchor, centerY, tracking, 'right');
      } else if (centerX < W * 0.35) {
        const leftAnchor = Math.max(Math.round(18 * uiScale), box.x0);
        drawTrackedText(ctx, rawBrandLabel, leftAnchor, centerY, tracking, 'left');
      } else {
        const centeredX = Math.abs(centerX - W / 2) < W * 0.10 ? Math.round(W / 2) : Math.round(centerX);
        drawTrackedText(ctx, rawBrandLabel, centeredX, centerY, tracking, 'center');
      }

      ctx.restore();
    }

    // Rule 1 & 5 (Cohesive Cover Identity): If Slide 1 (editorial_cover) had ZERO source logos replaced,
    // place a clean, unobtrusive CULT INFORMATION + @handle badge in the quietest top corner (away from faces/objects)
    // unless our own brand text is already drawn on the slide.
    let drewFallbackCoverBadge = false;
    if (
      isCoverSlide &&
      mergedDetections.length === 0 &&
      slideRole === 'editorial_cover' &&
      handleLabel
    ) {
      const scoreCornerBusyness = (cx0, cx1) => {
        let skinOrEdge = 0, total = 0, lumaSum = 0;
        const cy0 = Math.round(H * 0.015);
        const cy1 = Math.round(H * 0.085);
        for (let y = cy0; y < cy1; y += 3) {
          for (let x = cx0; x < cx1; x += 3) {
            const p = (y * W + x) * 4;
            const r = origImgDataCopy[p], g = origImgDataCopy[p + 1], b = origImgDataCopy[p + 2];
            const l = r * 0.299 + g * 0.587 + b * 0.114;
            lumaSum += l;
            total++;
            const hsl = rgbToHsl(r, g, b);
            // Penalize skin tones & high brightness (white logos/text) in that corner
            if (hsl.h >= 8 && hsl.h <= 42 && hsl.s >= 0.22 && l > 95) skinOrEdge += 2;
            if (l > 225) skinOrEdge += 1;
          }
        }
        return { score: skinOrEdge / Math.max(1, total), meanLuma: lumaSum / Math.max(1, total) };
      };
      const leftCorner = scoreCornerBusyness(Math.round(W * 0.02), Math.round(W * 0.34));
      const rightCorner = scoreCornerBusyness(Math.round(W * 0.66), Math.round(W * 0.98));
      const useRight = rightCorner.score <= leftCorner.score;
      const chosenBox = useRight
        ? { x0: Math.round(W * 0.72), y0: Math.round(H * 0.020), x1: Math.round(W * 0.975), y1: Math.round(H * 0.068) }
        : { x0: Math.round(W * 0.025), y0: Math.round(H * 0.020), x1: Math.round(W * 0.28), y1: Math.round(H * 0.068) };
      drawCornerBrandLockup(ctx, W, H, {
        rawBrandLabel,
        handleLabel,
        themeAccent,
        box: chosenBox,
        expanded: chosenBox,
        meanLuma: useRight ? rightCorner.meanLuma : leftCorner.meanLuma,
        isSolidBg: false,
        isProfileHeader: false,
        uiScale: W / 1080
      });
      drewFallbackCoverBadge = true;
    }

    // Snapshot pre-recolor canvas so Stage 3 QA can cleanly revert ONLY recoloring if any bleed is ever caught!
    const preRecolorSnapshot = ctx.getImageData(0, 0, W, H);

    // Universal Theme Color Harmonizer (respects slideRole & Gemini Vision highlightKeywords!)
    let themeRecolor = { recolored: false, mode: 'disabled' };
    const allowRecolor = options.recolorHeadlineAccent !== false &&
      slideRole !== 'tweet_or_meme_screenshot' &&
      slideRole !== 'text_document_prompt';

    if (allowRecolor) {
      themeRecolor = await recolorEditorialHeadlineTheme(ctx, img, W, H, {
        dividerInfo: detectedDividerInfo,
        headlineAnchorY: detectedHeadlineAnchorY,
        worker: localWorker,
        page,
        themeAccent,
        slideRole,
        preferredKeywords: visionPlan?.highlightKeywords || []
      });
    }

    // ── STAGE 3: SELF-REVIEW VISUAL QA & AUTO-CORRECTION BEFORE FINALIZING ──
    let qaReport = { approved: true, issues: [], slideRole, aiReviewed: false };
    if (detections.length > 0 || themeRecolor.recolored || drewFallbackCoverBadge) {
      const editedData = ctx.getImageData(0, 0, W, H).data;
      const localQa = reviewEditedSlideQuality(origImgDataCopy, editedData, W, H, themeAccent, {
        isCoverSlide,
        drewDividerBar,
        slideRole
      });
      qaReport = { ...qaReport, ...localQa };

      if (localQa.shouldRevertRecolor && themeRecolor.recolored) {
        console.log(`[Carousel QA] 🛡️ Slide ${slideIndex + 1}: Reverted unsafe recolor (${localQa.issues.join(', ')})`);
        ctx.putImageData(preRecolorSnapshot, 0, 0);
        themeRecolor = { recolored: false, mode: 'reverted_by_qa', qaIssues: localQa.issues };
      }
      if (localQa.shouldRevertBrandOverlay) {
        console.log(`[Carousel QA] 🛡️ Slide ${slideIndex + 1}: Reverted unsafe overlay (${localQa.issues.join(', ')})`);
        ctx.drawImage(img, 0, 0, W, H);
        detections.length = 0;
        themeRecolor = { recolored: false, mode: 'reverted_by_qa' };
      }
    }

    if (detections.length === 0 && !themeRecolor.recolored && !drewFallbackCoverBadge) {
      return {
        swapped: false,
        outputPath: absPath,
        dimensions: { width: W, height: H },
        slideRole,
        sourceBrandDetected: visionPlan?.sourceBrandNameDetected || '',
        topicSummary: visionPlan?.topicSummary || '',
        qaReport,
        detections: [],
        themeRecolor
      };
    }

    const dir = outputDir || path.dirname(absPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(absPath, ext);
    const slugTag = (page.slug || 'branded').replace(/[^a-z0-9_-]/gi, '');
    const outPath = path.join(dir, `${base}_${slugTag}_branded.jpg`);
    fs.writeFileSync(outPath, canvas.toBuffer('image/jpeg', 93));

    // Optional Gemini Vision Side-by-Side Self-Review QA when GEMINI_API_KEY is live
    if (useAiVision) {
      const aiQa = await reviewEditedSlideWithGeminiVision(absPath, outPath, {
        sourceUsername,
        destinationHandle: handleLabel || '@cult_information',
        themeHex: themeAccent.hex,
        slideRole
      });
      if (aiQa) {
        qaReport.aiReviewed = true;
        qaReport.approved = aiQa.approved;
        if (aiQa.issues.length > 0) qaReport.issues.push(...aiQa.issues);
        qaReport.aiReason = aiQa.reason;

        if (!aiQa.approved && (aiQa.shouldRevertBrandOverlay || aiQa.shouldRevertRecolor)) {
          if (aiQa.shouldRevertBrandOverlay) {
            console.log(`[Carousel QA] 🤖 AI Reviewer reverted bad brand overlay on Slide ${slideIndex + 1}: ${aiQa.reason}`);
            return {
              swapped: false,
              outputPath: absPath,
              dimensions: { width: W, height: H },
              slideRole,
              qaReport,
              detections: [],
              themeRecolor: { recolored: false, mode: 'reverted_by_ai_qa' }
            };
          } else if (aiQa.shouldRevertRecolor && themeRecolor.recolored) {
            console.log(`[Carousel QA] 🤖 AI Reviewer reverted bad recolor on Slide ${slideIndex + 1}: ${aiQa.reason}`);
            ctx.putImageData(preRecolorSnapshot, 0, 0);
            fs.writeFileSync(outPath, canvas.toBuffer('image/jpeg', 93));
            themeRecolor = { recolored: false, mode: 'reverted_by_ai_qa' };
          }
        }
      }
    }

    return {
      swapped: true,
      outputPath: outPath,
      dimensions: { width: W, height: H },
      slideRole,
      sourceBrandDetected: visionPlan?.sourceBrandNameDetected || '',
      topicSummary: visionPlan?.topicSummary || '',
      qaReport,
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
  { re: /\bwe\s+(?:share|bring\s+you|post|cover|deliver)\s+(?:daily|major|the\s+latest|latest|top|breaking|biggest|best|all\s+the)\s+(?:updates|news|stories)\b|\bdaily\s+updates\s+on\b|\bdaily\s+briefing\b/i, weight: 6, label: 'daily_updates_outro' },
  { re: /\bupdates\s+happening\s+in\s+the\b|\bdaily\s+updates\s+happening\b|\b(?:latest|daily|major)\s+updates\s+(?:from|in)\s+the\s+(?:tech|ai|finance|business|crypto|world)\b/i, weight: 6, label: 'world_updates_outro' },
  { re: /\bnever\s+miss\s+a\s+thing\b|\bkeeping\s+you\s+ahead\b/i, weight: 3, label: 'outro_tagline' },
  { re: /\balways\s+free\b|\b100%\s+free\b|\bfree\s+(?:guide|course|ebook|prompts|toolkit)\b/i, weight: 3, label: 'free_offer_promo' },
  { re: /\b\d[\d,.]*\+?\s*(?:k|m)?\s*(?:readers|subscribers|members|followers)\b/i, weight: 3, label: 'social_proof_count' },
  { re: /\b(?:save\s+this\s+post|share\s+with\s+a\s+friend|tag\s+a\s+friend|dm\s+(?:us|me)|comment\s+["']?\w+["']?\s+to\s+get)\b/i, weight: 3, label: 'engagement_cta' },
  { re: /\bjoin\s+(?:the\s+)?#?1\b|\bvisit\s+our\s+website\b|\bcheck\s+out\s+our\b|\benroll\s+now\b/i, weight: 3, label: 'join_cta' },
  { re: /\bwe\s+bring\s+you\s+(?:the\s+)?(?:latest|daily|best|biggest)\s+(?:updates|news)\b|\blatest\s+updates\s+from\s+the\s+(?:tech|ai)\b|\bupdates\s+from\s+the\s+(?:tech|ai)\s+(?:&|and)\s+(?:ai|tech)\s+world\b/i, weight: 6, label: 'brand_outro_tagline' },
  { re: /\byour\s+daily\s+dose\s+of\b|\ball\s+things\s+ai\b|\beverything\s+(?:in\s+)?ai\b|\bstay\s+ahead\s+(?:in|of)\s+(?:ai|tech)\b|\bfollow\s+for\s+(?:daily|more)\b|\bhit\s+(?:the\s+)?follow\b|\btap\s+(?:the\s+)?link\b/i, weight: 5, label: 'page_promo_outro' },
  { re: /\bnever\s+come\s+across\s+this\s+page\s+again\b|\bfollow\s+now\s+so\s+you\s+don'?t\s+miss\b|\bdon'?t\s+miss\s+what'?s\s+coming\s+next\b|\bcome\s+across\s+this\s+page\s+again\b/i, weight: 6, label: 'follow_now_outro' }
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
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const maxCh = Math.max(r, g, b);
      const luma = r * 0.299 + g * 0.587 + b * 0.114;
      // Use maxCh alongside luma so deep-blue/red accent words (e.g. blue "SHARE" or "AI WORLD") stay 100% readable!
      const v = (luma > 130 || maxCh > 140) ? 0 : 255;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
    }
    ctxInv.putImageData(invData, 0, 0);

    // Also crop strictly the bottom 38% of cInv (where editorial promo outros & brand taglines sit)
    // so bright photos/hardware in the top 62% never hide the bottom outro headline from Tesseract!
    const botCropY = Math.round(sh * 0.62);
    const botCropH = Math.max(40, sh - botCropY);
    const cInvBot = createCanvas(sw, botCropH + 32);
    const ctxInvBot = cInvBot.getContext('2d');
    ctxInvBot.fillStyle = '#FFFFFF';
    ctxInvBot.fillRect(0, 0, sw, botCropH + 32);
    ctxInvBot.drawImage(cInv, 0, botCropY, sw, botCropH, 0, 16, sw, botCropH);

    let fullText = '';
    let botText = '';
    try {
      const r1 = await localWorker.recognize(cInv.toBuffer('image/png'));
      fullText += ' ' + (r1.data?.text || '');
    } catch (_) {}
    try {
      const rBot = await localWorker.recognize(cInvBot.toBuffer('image/png'));
      botText = String(rBot.data?.text || '').replace(/\s+/g, ' ').trim();
      fullText += ' ' + botText;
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
    const lowerBot = botText.toLowerCase();
    let maxBrandHits = 0;
    let brandInBottomZone = false;
    for (const bv of brandVariants) {
      const esc = bv.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = lowerNorm.match(new RegExp(esc, 'g'));
      if (m && m.length > maxBrandHits) maxBrandHits = m.length;
      if (lowerBot && new RegExp(esc, 'i').test(lowerBot)) brandInBottomZone = true;
    }
    const uniqueWords = [...new Set(lowerNorm.split(/[^a-z0-9]+/).filter(w => w.length >= 2))];
    const nonBrandWords = uniqueWords.filter(w => {
      for (const bv of brandVariants) {
        if (bv === w || bv.includes(w) || w.includes(bv)) return false;
      }
      return true;
    });
    const hasBumperTaglineCue = /\b(?:follow|subscribe|join|newsletter|daily|briefing|community|updates?|link|bio|save|share|swipe|network|channel|page|insights?|stay\s+ahead|turn\s+on|everything\s+ai|all\s+things)\b/i.test(lowerNorm);
    const hasConcreteNewsFact = /\b(?:202[4-9]|billion|million|ceo|model|chip|launched|announced|released|study|report|percent)\b/i.test(lowerNorm);

    if (maxBrandHits >= 2 && score >= 3) {
      score += 3;
      reasons.push(`competitor_brand_repeated(x${maxBrandHits})`);
    } else if (maxBrandHits >= 1 && score >= 4) {
      score += 2;
      reasons.push('competitor_brand_with_cta');
    } else if (
      maxBrandHits >= 1 &&
      nonBrandWords.length >= 2 &&
      uniqueWords.length <= 18 &&
      !hasConcreteNewsFact &&
      (score >= 2 || hasBumperTaglineCue || (brandInBottomZone && nonBrandWords.length >= 3))
    ) {
      // Pure short source-page closing bumper card (competitor brand + promo/tagline, never a lone corner watermark on a photo slide)
      score += 4;
      reasons.push('competitor_closing_bumper');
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
function computeDarkPixelRatio(data, W, H, x0, y0, x1, y1) {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(W, Math.ceil(x1));
  const ry1 = Math.min(H, Math.ceil(y1));
  let dark = 0, total = 0;
  for (let y = ry0; y < ry1; y += 2) {
    for (let x = rx0; x < rx1; x += 2) {
      const p = (y * W + x) * 4;
      const luma = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
      if (luma < 58) dark++;
      total++;
    }
  }
  return total > 0 ? (dark / total) : 0;
}

async function brandSwapVideoSlide(videoPath, options = {}) {
  const {
    sourceUsername = '',
    page = {},
    worker = null,
    outputDir = null,
    brandText = null,
    isCoverSlide = false,
    extraCompetitorTerms = [],
    siblingCornerHint = null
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

    const handleLabelForScan = page.handle ? (page.handle.startsWith('@') ? page.handle : `@${page.handle}`) : '';
    const detections = await detectSourceBrandLocationsOnSlide(img, sourceUsername, localWorker, extraCompetitorTerms, {
      isCoverSlide,
      ownHandle: handleLabelForScan
    });

    // Also check symmetrical divider-bar cover lockups on video cover slides (e.g. ──── EVOLVING [AI] ──── / ──── TECHNOLOGY ────)
    if (detections.length === 0 && isCoverSlide) {
      const dividerRows = findHorizontalDividerCandidateRows(img);
      const geomLockup = detectStandaloneDividerBarLockup(srcData, W, H, dividerRows);
      if (geomLockup) detections.push(geomLockup);
    }

    const cornerDets = detections.filter(d => d.bbox.y1 <= H * 0.16 || d.bbox.y0 >= H * 0.86);
    if (cornerDets.length === 0 && siblingCornerHint) {
      const verifiedSibling = await verifySiblingCornerByHighZoomOcr(
        img, W, H, siblingCornerHint, sourceUsername, extraCompetitorTerms, localWorker, handleLabelForScan
      );
      if (verifiedSibling) {
        cornerDets.push(verifiedSibling);
        detections.push(verifiedSibling);
      }
    }
    const midDets = detections.filter(d => d.bbox.y1 > H * 0.16 && d.bbox.y0 < H * 0.86);

    // Check if any mid-slide detection sits on an editorial cover divider bar (ONLY on cover slides!)
    let coverDivider = null;
    let coverDividerDet = null;
    if (isCoverSlide) {
      for (const md of midDets) {
        const div = detectDividerBarAroundBox(srcData, W, H, md.bbox);
        if (div.found) {
          coverDivider = div;
          coverDividerDet = md;
          md.hasDivider = true;
          break;
        }
      }
    }

    const patchCanvas = createCanvas(W, H);
    const pctx = patchCanvas.getContext('2d');
    const themeAccent = resolveThemeAccent(page, options.accentHex || null);
    const rawBrandLabel = (
      brandText ||
      page.middle_brand_name ||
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
      // Automatically detect static editorial headlines (e.g. @technology blue highlights or @evolving.ai all-white headlines)
      // and theme-recolor strictly the temporally static word boxes/blocks into our theme color (#CCFF00)!
      const workCanvas = createCanvas(W, H);
      const wctx = workCanvas.getContext('2d');
      wctx.drawImage(img, 0, 0, W, H);
      const candidateRecolor = await recolorEditorialHeadlineTheme(wctx, img, W, H, {
        worker: localWorker,
        page,
        themeAccent
      });
      if (candidateRecolor.recolored && candidateRecolor.mode !== 'dark_card_full_slide_theme') {
        const boxes = Array.isArray(candidateRecolor.recoloredBoxes) && candidateRecolor.recoloredBoxes.length > 0
          ? candidateRecolor.recoloredBoxes
          : null;
        if (boxes && candidateRecolor.mode === 'ocr_headline_tight_words') {
          let anyStaticBox = false;
          for (const rb of boxes) {
            // Only patch tight static headline boxes sitting strictly inside a solid dark editorial band (never faces!)
            const rbDark = computeDarkPixelRatio(srcData, W, H, rb.x0 - 8, rb.y0 - 6, rb.x1 + 8, rb.y1 + 6);
            if (rbDark >= 0.22 && isRegionTemporallyStatic(srcData, frame2Data, W, H, rb.y0, rb.y1)) {
              const bw = Math.max(1, rb.x1 - rb.x0);
              const bh = Math.max(1, rb.y1 - rb.y0);
              const boxImg = wctx.getImageData(rb.x0, rb.y0, bw, bh);
              pctx.putImageData(boxImg, rb.x0, rb.y0);
              anyStaticBox = true;
            }
          }
          if (anyStaticBox) {
            themeRecolor = candidateRecolor;
            madeVisualChange = true;
          }
        } else {
          const blockTop = Math.max(Math.round(H * 0.55), (candidateRecolor.blockY0 || Math.round(H * 0.64)) - Math.round(8 * uiScale));
          const blockDark = computeDarkPixelRatio(srcData, W, H, 0, blockTop, W, H);
          // Only overlay if the detected bottom headline block is BOTH a genuine dark editorial card AND temporally static!
          if (blockDark >= 0.72 && isRegionTemporallyStatic(srcData, frame2Data, W, H, blockTop, H)) {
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
    }

    // 2. Handle Corner Profile Headers / Watermarks (top-left, top-right, bottom-left, bottom-right)
    // Uses pixel-accurate outward expansion + edge tail erasure + zero-seam gradient-feathered patch
    // AND ALWAYS stamps Destination Brand Name + Instagram Handle (@cult_information) underneath!
    if (cornerDets.length > 0) {
      const mergedCorners = mergeCornerHeaderDetections(cornerDets, W, H);
      for (const mc of mergedCorners) {
        const haloCheck = sampleHaloStats(srcData, W, H, mc.bbox.x0, mc.bbox.y0, mc.bbox.x1, mc.bbox.y1);
        const shouldExpand = Boolean(mc.isProfileHeader || haloCheck.isSolid);
        const baseBounds = shouldExpand
          ? expandCornerHeaderBounds(srcData, W, H, mc.bbox, uiScale)
          : {
              x0: Math.max(0, mc.bbox.x0 - Math.round(8 * uiScale)),
              y0: Math.max(0, mc.bbox.y0 - Math.round(6 * uiScale)),
              x1: Math.min(W - 1, mc.bbox.x1 + Math.round(8 * uiScale)),
              y1: Math.min(H - 1, mc.bbox.y1 + Math.round(6 * uiScale)),
              expandedByAvatar: false
            };
        const expanded = extendCornerTailBounds(baseBounds, mc.bbox, W, H, uiScale, srcData);
        const erased = buildSeamlessCornerErasePatch(srcData, W, H, expanded, uiScale);
        pctx.drawImage(erased.patchCanvas, erased.x0, erased.y0);

        drawCornerBrandLockup(pctx, W, H, {
          rawBrandLabel,
          handleLabel,
          themeAccent,
          box: mc.bbox,
          expanded,
          meanLuma: erased.meanLuma,
          isSolidBg: haloCheck.isSolid,
          isProfileHeader: Boolean(mc.isProfileHeader),
          uiScale
        });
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
        dimensions: { width: W, height: H },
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
    maxSlides = 10,
    appendBrandedClosingSlide = false,
    topicHeadline = '',
    rawCaption = '',
    useAiVision = true
  } = options;
  const themeAccent = resolveThemeAccent(page, options.accentHex || null);

  let worker = null;
  let workerPool = [];
  const updatedPaths = [];
  const slideReports = [];
  const droppedPromoSlides = [];
  let swappedCount = 0;
  let recoloredCount = 0;
  let closingSlidePath = null;

  try {
    const Tesseract = require('tesseract.js');
    const { createBrandedClosingSlide, analyzeSlideWithGeminiVision } = require('./slideVisionArchitect');
    worker = await Tesseract.createWorker('eng');
    workerPool = [worker];

    // Step 1: Universal Trailing Promo/Outro Slide Filter (walks backward from last slide, NEVER drops Slide 1!)
    // Uses BOTH fast OCR promo scoring AND Gemini Vision semantic outro detection when available!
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
        let isPromo = promoChk.isPromoOutro;
        let reasons = [...(promoChk.reasons || [])];
        if (!isPromo && useAiVision && !/\.(mp4|mov|webm|mkv)$/i.test(String(lastPath || ''))) {
          const vPromo = await analyzeSlideWithGeminiVision(lastPath, {
            sourceUsername,
            slideIndex: lastIdx,
            totalSlides: mediaPaths.length,
            destinationHandle: page.handle || '@cult_information'
          });
          if (vPromo && vPromo.isPromoOutro) {
            isPromo = true;
            reasons.push(`gemini_vision_outro(${vPromo.promoReason || 'promo'})`);
          }
        }
        if (isPromo) {
          console.log(`[Carousel Brand Swapper] 🚫 Slide ${lastIdx + 1}/${mediaPaths.length} DROPPED — Competitor Promo/Outro detected (score=${promoChk.score}: ${reasons.join(', ')})`);
          droppedPromoSlides.push({
            slideIndex: lastIdx + 1,
            originalPath: lastPath,
            score: promoChk.score,
            reasons,
            ocrSnippet: promoChk.ocrSnippet
          });
          activePaths.pop();
        } else {
          break; // Stop immediately on the first genuine content slide
        }
      }
    }

    // Reserve 1 slot inside Instagram's 10-item carousel limit when appending our studio-designed Closing Outro Slide
    const reserveForClosing = Boolean(appendBrandedClosingSlide && mediaPaths.length >= 2);
    const contentCap = (typeof maxSlides === 'number' && maxSlides > 0)
      ? (reserveForClosing ? Math.max(1, maxSlides - 1) : maxSlides)
      : activePaths.length;
    if (activePaths.length > contentCap) {
      console.log(`[Carousel Brand Swapper] ✂️ Capping carousel content to first ${contentCap} slide(s) (from ${activePaths.length}${reserveForClosing ? ', reserving final slot for branded closing slide' : ''}).`);
      activePaths = activePaths.slice(0, contentCap);
    }

    console.log(`[Carousel Brand Swapper] 🔍 Analyzing & Rebranding ${activePaths.length} slide(s) one-by-one${sourceUsername ? ` from @${sourceUsername}` : ''} -> ${page.name || page.handle || 'Destination Page'} (Theme Accent: ${themeAccent.hex})...`);

    const observedCorners = [];
    const discoveredTermsSet = new Set(options.extraCompetitorTerms || []);
    let carouselTopicSummary = '';
    let referenceDims = { width: 1080, height: 1350 };

    const buildConsensusCornerHint = () => {
      if (observedCorners.length < 2) return null;
      const byCorner = new Map();
      for (const c of observedCorners) {
        if (!byCorner.has(c.key)) byCorner.set(c.key, []);
        byCorner.get(c.key).push(c);
      }
      let bestList = null;
      for (const list of byCorner.values()) {
        if (!bestList || list.length > bestList.length) bestList = list;
      }
      if (!bestList || bestList.length < 2) return null;
      const med = (arr) => {
        const s = [...arr].sort((a, b) => a - b);
        return s[Math.floor(s.length / 2)];
      };
      return {
        zone: bestList[0].zone,
        confirmCount: bestList.length,
        nx0: med(bestList.map(c => c.nx0)),
        ny0: med(bestList.map(c => c.ny0)),
        nx1: med(bestList.map(c => c.nx1)),
        ny1: med(bestList.map(c => c.ny1))
      };
    };

    const recordCornerObservations = (res) => {
      const W = res?.dimensions?.width;
      const H = res?.dimensions?.height;
      if (W && H && referenceDims.width === 1080 && referenceDims.height === 1350) {
        referenceDims = { width: W, height: H };
      }
      if (res?.sourceBrandDetected && res.sourceBrandDetected.length >= 3) {
        discoveredTermsSet.add(res.sourceBrandDetected);
      }
      if (!carouselTopicSummary && res?.topicSummary) {
        carouselTopicSummary = res.topicSummary;
      }
      if (!W || !H || !Array.isArray(res.detections)) return;
      for (const d of res.detections) {
        if (d.matchedText && /^@[a-z0-9._]{3,28}$/i.test(d.matchedText)) {
          discoveredTermsSet.add(d.matchedText.replace(/^@+/, ''));
        }
        if (!d.bbox || d.hasDivider || d.matchedText === '[SIBLING_CORNER_BRAND]') continue;
        const isTop = d.bbox.y1 <= H * 0.16;
        const isBot = d.bbox.y0 >= H * 0.85;
        if (!isTop && !isBot) continue;
        const cx = (d.bbox.x0 + d.bbox.x1) / 2;
        const key = `${isTop ? 'top' : 'bottom'}_${cx >= W * 0.5 ? 'right' : 'left'}`;
        observedCorners.push({
          key,
          zone: d.zone,
          nx0: d.bbox.x0 / W,
          ny0: d.bbox.y0 / H,
          nx1: d.bbox.x1 / W,
          ny1: d.bbox.y1 / H
        });
      }
    };

    const desiredPoolSize = Math.min(3, Math.max(1, activePaths.length - 1));
    if (desiredPoolSize > 1) {
      const extraWorkers = await Promise.all(
        Array.from({ length: desiredPoolSize - 1 }, () => Tesseract.createWorker('eng'))
      );
      workerPool.push(...extraWorkers);
    }

    const processSingleSlideAt = async (i, assignedWorker, siblingCornerHint, dynamicExtraTerms) => {
      const slidePath = activePaths[i];
      const isVidSlide = /\.(mp4|mov|webm|mkv)$/i.test(String(slidePath || ''));
      return isVidSlide
        ? await brandSwapVideoSlide(slidePath, {
            sourceUsername,
            page,
            worker: assignedWorker,
            outputDir,
            brandText,
            isCoverSlide: i === 0,
            accentHex: options.accentHex || null,
            recolorHeadlineAccent: options.recolorHeadlineAccent,
            extraCompetitorTerms: dynamicExtraTerms,
            siblingCornerHint
          })
        : await brandSwapSingleSlide(slidePath, {
            sourceUsername,
            page,
            worker: assignedWorker,
            outputDir,
            brandText,
            isCoverSlide: i === 0,
            slideIndex: i,
            totalSlides: activePaths.length,
            useAiVision,
            accentHex: options.accentHex || null,
            recolorHeadlineAccent: options.recolorHeadlineAccent,
            extraCompetitorTerms: dynamicExtraTerms,
            siblingCornerHint
          });
    };

    const recordSlideOutcome = (i, res) => {
      const slidePath = activePaths[i];
      recordCornerObservations(res);
      const qaTag = res.qaReport
        ? ` | QA=${res.qaReport.approved ? 'PASS' : `FIXED(${(res.qaReport.issues || []).join(',')})`}${res.qaReport.aiReviewed ? '+AI' : ''}`
        : '';
      if (res.swapped) {
        swappedCount++;
        const recolorTag = res.themeRecolor?.recolored
          ? ` + Headline themed ${res.themeRecolor.sourceHue !== null ? `${res.themeRecolor.sourceHue}°` : 'white'} -> ${res.themeRecolor.targetHex} (${res.themeRecolor.mode})`
          : '';
        if (res.themeRecolor?.recolored) recoloredCount++;
        console.log(`[Carousel Brand Swapper] ✅ Slide ${i + 1}/${activePaths.length} [${res.slideRole || 'slide'}]: Replaced ${res.detections.length} mark(s) [${res.detections.map(d => `${d.matchedText}@${d.zone}`).join(', ')}]${recolorTag}${qaTag}`);
      } else {
        console.log(`[Carousel Brand Swapper] ℹ️ Slide ${i + 1}/${activePaths.length} [${res.slideRole || 'slide'}]: Preserved clean slide${qaTag}`);
      }
      updatedPaths[i] = res.outputPath || slidePath;
      slideReports[i] = { slideIndex: i + 1, ...res };
    };

    // Process Slide 1 first to capture cover dimensions, sourceBrandDetected, and topicSummary,
    // then process remaining slides in parallel batches (up to 3 concurrent Tesseract + Vision workers)
    // while preserving exact slide order and all 5-rule quality checks!
    if (activePaths.length > 0) {
      const firstRes = await processSingleSlideAt(0, workerPool[0], null, Array.from(discoveredTermsSet));
      recordSlideOutcome(0, firstRes);
    }

    const batchSize = workerPool.length;
    for (let start = 1; start < activePaths.length; start += batchSize) {
      const siblingCornerHint = buildConsensusCornerHint();
      const dynamicExtraTerms = Array.from(discoveredTermsSet);
      const indices = [];
      for (let b = 0; b < batchSize && (start + b) < activePaths.length; b++) {
        indices.push(start + b);
      }
      const batchResults = await Promise.all(
        indices.map((idx, slot) => processSingleSlideAt(idx, workerPool[slot], siblingCornerHint, dynamicExtraTerms))
      );
      for (let b = 0; b < indices.length; b++) {
        recordSlideOutcome(indices[b], batchResults[b]);
      }
    }

    // Safe High-Zoom Backfill Pass: ONLY re-checks early slides that missed a corner mark before sibling consensus formed
    // (uses strict 4x OCR verification — NEVER touches tweets or timestamps!)
    const finalCornerHint = buildConsensusCornerHint();
    if (finalCornerHint) {
      const dynamicExtraTerms = Array.from(discoveredTermsSet);
      const retryIndices = [];
      for (let i = 0; i < activePaths.length; i++) {
        const rep = slideReports[i];
        if (rep?.slideRole === 'tweet_or_meme_screenshot') continue;
        const hasAnyBrandDet = Array.isArray(rep?.detections) && rep.detections.length > 0;
        if (hasAnyBrandDet) continue;
        retryIndices.push(i);
      }
      for (let start = 0; start < retryIndices.length; start += batchSize) {
        const chunk = retryIndices.slice(start, start + batchSize);
        const retryBatch = await Promise.all(
          chunk.map((i, slot) => {
            const slidePath = activePaths[i];
            const isVidSlide = /\.(mp4|mov|webm|mkv)$/i.test(String(slidePath || ''));
            const assignedWorker = workerPool[slot];
            return isVidSlide
              ? brandSwapVideoSlide(slidePath, {
                  sourceUsername,
                  page,
                  worker: assignedWorker,
                  outputDir,
                  brandText,
                  isCoverSlide: i === 0,
                  accentHex: options.accentHex || null,
                  recolorHeadlineAccent: options.recolorHeadlineAccent,
                  extraCompetitorTerms: dynamicExtraTerms,
                  siblingCornerHint: finalCornerHint
                })
              : brandSwapSingleSlide(slidePath, {
                  sourceUsername,
                  page,
                  worker: assignedWorker,
                  outputDir,
                  brandText,
                  isCoverSlide: i === 0,
                  slideIndex: i,
                  totalSlides: activePaths.length,
                  useAiVision: false,
                  accentHex: options.accentHex || null,
                  recolorHeadlineAccent: options.recolorHeadlineAccent,
                  extraCompetitorTerms: dynamicExtraTerms,
                  siblingCornerHint: finalCornerHint
                });
          })
        );
        for (let b = 0; b < chunk.length; b++) {
          const i = chunk[b];
          const rep = slideReports[i];
          const retryRes = retryBatch[b];
          const slidePath = activePaths[i];
          if (retryRes.swapped && retryRes.detections.length > 0) {
            if (!rep.swapped) swappedCount++;
            if (!rep.themeRecolor?.recolored && retryRes.themeRecolor?.recolored) recoloredCount++;
            updatedPaths[i] = retryRes.outputPath || slidePath;
            slideReports[i] = { slideIndex: i + 1, ...retryRes };
            console.log(`[Carousel Brand Swapper] 🔁 Slide ${i + 1}/${activePaths.length}: Verified & swapped corner mark on high-zoom retry!`);
          }
        }
      }
    }

    // Step 4: Clean Organized Closing Slide (Topic-Aware Cult Information Final Slide!)
    if (reserveForClosing && updatedPaths.length >= 1) {
      try {
        const closing = await createBrandedClosingSlide({
          page,
          themeAccent,
          width: referenceDims.width,
          height: referenceDims.height,
          outputDir: outputDir || path.dirname(updatedPaths[0]),
          topicHeadline,
          topicSummary: carouselTopicSummary,
          rawCaption
        });
        if (closing && closing.outputPath && fs.existsSync(closing.outputPath)) {
          closingSlidePath = closing.outputPath;
          updatedPaths.push(closing.outputPath);
          slideReports.push({
            slideIndex: updatedPaths.length,
            swapped: true,
            isClosingOutro: true,
            outputPath: closing.outputPath,
            headline: closing.headline,
            dimensions: closing.dimensions
          });
          console.log(`[Carousel Brand Swapper] 🎬 Generated organized topic-aware closing slide (${closing.dimensions.width}x${closing.dimensions.height}): "${closing.headline}"`);
        }
      } catch (closeErr) {
        console.warn(`[Carousel Brand Swapper] Closing slide notice: ${closeErr.message}`);
      }
    }
  } catch (err) {
    console.warn(`[Carousel Brand Swapper] Pipeline notice: ${err.message}`);
    return { mediaPaths: [...mediaPaths], swappedCount, recoloredCount, droppedPromoSlides, slideReports };
  } finally {
    if (workerPool.length > 0) {
      await Promise.all(workerPool.map(w => w.terminate().catch(() => {})));
    } else if (worker) {
      try { await worker.terminate(); } catch (_) {}
    }
  }

  return {
    mediaPaths: updatedPaths,
    swappedCount,
    recoloredCount,
    droppedPromoSlides,
    closingSlidePath,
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
  reviewEditedSlideQuality,
  isTweetOrMetadataNoise,
  rgbToHsl,
  hslToRgb
};
