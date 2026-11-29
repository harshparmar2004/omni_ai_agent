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

  // Search +/- 6px vertically around cy for a crisp thin horizontal bright line flanking left & right of box
  let bestLineY = cy;
  let bestLeftLen = 0;
  let bestRightLen = 0;
  let bestLeftX = box.x0;
  let bestRightX = box.x1;

  for (let candY = Math.max(6, cy - 6); candY <= Math.min(height - 7, cy + 6); candY++) {
    // Check left segment starting 8px..40px left of box.x0
    let leftStart = -1;
    let leftEnd = -1;
    let leftRun = 0;
    for (let x = Math.max(10, Math.round(box.x0 - 8)); x >= 10; x--) {
      const bCenter = getBright(x, candY);
      const bAbove = getBright(x, candY - 5);
      const bBelow = getBright(x, candY + 5);
      const isThinBrightLine = bCenter > 155 && (bCenter - (bAbove + bBelow) / 2) > 28;
      if (isThinBrightLine) {
        if (leftEnd === -1) leftEnd = x;
        leftStart = x;
        leftRun++;
      } else if (leftRun > 0 && (leftStart - x) > 12) {
        break;
      }
    }

    // Check right segment starting 8px..40px right of box.x1
    let rightStart = -1;
    let rightEnd = -1;
    let rightRun = 0;
    for (let x = Math.min(width - 11, Math.round(box.x1 + 8)); x < width - 10; x++) {
      const bCenter = getBright(x, candY);
      const bAbove = getBright(x, candY - 5);
      const bBelow = getBright(x, candY + 5);
      const isThinBrightLine = bCenter > 155 && (bCenter - (bAbove + bBelow) / 2) > 28;
      if (isThinBrightLine) {
        if (rightStart === -1) rightStart = x;
        rightEnd = x;
        rightRun++;
      } else if (rightRun > 0 && (x - rightEnd) > 12) {
        break;
      }
    }

    if (leftRun >= 45 && rightRun >= 45 && (leftRun + rightRun) > (bestLeftLen + bestRightLen)) {
      bestLeftLen = leftRun;
      bestRightLen = rightRun;
      bestLineY = candY;
      bestLeftX = leftStart;
      bestRightX = rightEnd;
    }
  }

  if (bestLeftLen >= 45 && bestRightLen >= 45) {
    return {
      found: true,
      lineY: bestLineY,
      lineLeftX: bestLeftX,
      lineRightX: bestRightX,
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

      let r = tr * (1 - ty) + br * ty;
      let g = tg * (1 - ty) + bg * ty;
      let b = tb * (1 - ty) + bb * ty;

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

  const yStart = Math.floor(H * 0.38);
  const yEnd = Math.floor(H * 0.78);
  const leftX1 = Math.floor(W * 0.12);
  const leftX2 = Math.floor(W * 0.36);
  const rightX1 = Math.floor(W * 0.64);
  const rightX2 = Math.floor(W * 0.88);

  const hits = [];
  for (let y = yStart; y <= yEnd; y++) {
    let leftLinePx = 0;
    let rightLinePx = 0;
    for (let x = leftX1; x <= leftX2; x += 2) {
      const cL = getLuma(x, y);
      const aL = getLuma(x, y - 6);
      const bL = getLuma(x, y + 6);
      if (cL > 160 && (cL - (aL + bL) * 0.5) > 30) leftLinePx++;
    }
    for (let x = rightX1; x <= rightX2; x += 2) {
      const cL = getLuma(x, y);
      const aL = getLuma(x, y - 6);
      const bL = getLuma(x, y + 6);
      if (cL > 160 && (cL - (aL + bL) * 0.5) > 30) rightLinePx++;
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
    { name: 'top_bar', sx: 0, sy: 0, sw: W, sh: Math.round(H * 0.13), scale: 2.5, isolateBright: false },
    { name: 'divider_band', sx: 0, sy: Math.round(H * 0.45), sw: W, sh: Math.round(H * 0.34), scale: 2.2, isolateBright: true },
    { name: 'bottom_bar', sx: 0, sy: Math.round(H * 0.85), sw: W, sh: H - Math.round(H * 0.85), scale: 2.5, isolateBright: false }
  );

  const allMatches = [];

  for (const z of zones) {
    if (z.sw < 20 || z.sh < 20) continue;
    const outW = Math.round(z.sw * z.scale);
    const outH = Math.round(z.sh * z.scale);
    const c = createCanvas(outW, outH);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, z.sx, z.sy, z.sw, z.sh, 0, 0, outW, outH);

    // Optional bright-white isolation pass for photographic divider-bar logos (Slide 1 & Slide 5)
    const variants = [c.toBuffer('image/png')];
    if (z.isolateBright) {
      const c2 = createCanvas(outW, outH);
      const ctx2 = c2.getContext('2d');
      ctx2.drawImage(c, 0, 0);
      const id = ctx2.getImageData(0, 0, outW, outH);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        const sat = Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
        // Isolate crisp pure-white text (high luma, low saturation) onto clean black background for Tesseract
        const v = (luma > 205 && sat < 45) ? 0 : 255;
        d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
      }
      ctx2.putImageData(id, 0, 0);
      variants.push(c2.toBuffer('image/png'));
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

    const detections = await detectSourceBrandLocationsOnSlide(img, sourceUsername, localWorker, extraCompetitorTerms);
    if (detections.length === 0) {
      return { swapped: false, outputPath: absPath, detections: [] };
    }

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

    for (const det of detections) {
      const box = det.bbox;
      const boxW = Math.max(20, box.x1 - box.x0);
      const boxH = Math.max(12, box.y1 - box.y0);
      const centerX = (box.x0 + box.x1) / 2;
      const centerY = (box.y0 + box.y1) / 2;

      // Check for flanking horizontal divider bar (e.g. ────── TECHNOLOGY ──────)
      const divider = detectDividerBarAroundBox(fullImgData, W, H, box);
      det.hasDivider = Boolean(divider.found);

      // Erase competitor wordmark cleanly (and old divider line if present so we can redraw perfectly tailored to OUR brand width!)
      const padX = Math.max(10, Math.round(boxH * 0.45));
      const padY = Math.max(7, Math.round(boxH * 0.38));

      if (divider.found) {
        eraseRegionCleanly(ctx, W, H, divider.lineLeftX - 4, divider.lineY - 5, divider.lineRightX + 4, divider.lineY + 5);
      }
      const bgStats = eraseRegionCleanly(ctx, W, H, box.x0 - padX, box.y0 - padY, box.x1 + padX, box.y1 + padY);

      // Auto-contrast color (pure white on dark/photo backgrounds, deep charcoal on light backgrounds)
      const isDarkBg = bgStats.luma < 145;
      const textColor = isDarkBg ? '#FFFFFF' : '#111111';

      // Match original logo optical height cleanly
      const fontSize = Math.max(18, Math.min(34, Math.round(boxH * 1.18)));
      const tracking = Math.max(1.8, Math.round(fontSize * 0.10));

      ctx.save();
      ctx.font = `900 ${fontSize}px "RobotoBlack", "RobotoBold", "Segoe UI", Arial, sans-serif`;
      ctx.fillStyle = textColor;
      ctx.textBaseline = 'middle';

      if (isDarkBg && !bgStats.isSolid) {
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = 8;
        ctx.shadowOffsetY = 2;
      }

      if (divider.found) {
        // Cover-Slide Divider-Bar Style: ────── OUR BRAND ──────
        const anchorX = Math.round(W / 2);
        const anchorY = divider.lineY;
        const measured = drawTrackedText(ctx, rawBrandLabel, anchorX, anchorY, tracking, 'center');

        // Redraw crisp flanking horizontal divider lines tailored cleanly to OUR brand width
        const barGap = 20;
        const leftEnd = Math.round(measured.leftX - barGap);
        const rightStart = Math.round(measured.rightX + barGap);

        ctx.shadowBlur = 4;
        ctx.strokeStyle = textColor;
        ctx.lineWidth = 2.5;
        ctx.lineCap = 'round';
        if (leftEnd > divider.lineLeftX + 12) {
          ctx.beginPath();
          ctx.moveTo(divider.lineLeftX, anchorY);
          ctx.lineTo(leftEnd, anchorY);
          ctx.stroke();
        }
        if (divider.lineRightX > rightStart + 12) {
          ctx.beginPath();
          ctx.moveTo(rightStart, anchorY);
          ctx.lineTo(divider.lineRightX, anchorY);
          ctx.stroke();
        }
      } else if (centerX > W * 0.65) {
        // Top-Right / Bottom-Right Corner Watermark Style (right-aligned cleanly to original right edge)
        const rightAnchor = Math.min(W - 18, Math.max(box.x1, Math.round(W * 0.97)));
        drawTrackedText(ctx, rawBrandLabel, rightAnchor, centerY, tracking, 'right');
      } else if (centerX < W * 0.35) {
        // Top-Left / Bottom-Left Corner Watermark Style (left-aligned cleanly to original left edge)
        const leftAnchor = Math.max(18, box.x0);
        drawTrackedText(ctx, rawBrandLabel, leftAnchor, centerY, tracking, 'left');
      } else {
        // Centered Brand Wordmark (e.g. Outro slide centered above CTA copy)
        const centeredX = Math.abs(centerX - W / 2) < W * 0.10 ? Math.round(W / 2) : Math.round(centerX);
        drawTrackedText(ctx, rawBrandLabel, centeredX, centerY, tracking, 'center');
      }

      ctx.restore();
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

/**
 * Processes ALL slides of an Instagram carousel (or single photo post) in one fast pass,
 * reusing a single OCR worker to detect & replace the source page's handle/logo with OUR destination page's brand.
 */
async function brandSwapCarouselSlides(mediaPaths = [], options = {}) {
  if (!Array.isArray(mediaPaths) || mediaPaths.length === 0) {
    return { mediaPaths: [], swappedCount: 0, slideReports: [] };
  }

  const { sourceUsername = '', page = {}, outputDir = null, brandText = null } = options;
  if (!sourceUsername && !options.extraCompetitorTerms?.length) {
    return { mediaPaths: [...mediaPaths], swappedCount: 0, slideReports: [] };
  }

  let worker = null;
  const updatedPaths = [];
  const slideReports = [];
  let swappedCount = 0;

  try {
    const Tesseract = require('tesseract.js');
    worker = await Tesseract.createWorker('eng');

    console.log(`[Carousel Brand Swapper] 🔍 Scanning ${mediaPaths.length} slide(s) from @${sourceUsername} -> Rebranding for ${page.name || page.handle || 'Destination Page'}...`);

    for (let i = 0; i < mediaPaths.length; i++) {
      const slidePath = mediaPaths[i];
      const res = await brandSwapSingleSlide(slidePath, {
        sourceUsername,
        page,
        worker,
        outputDir,
        brandText,
        extraCompetitorTerms: options.extraCompetitorTerms || []
      });

      if (res.swapped) {
        swappedCount++;
        console.log(`[Carousel Brand Swapper] ✅ Slide ${i + 1}/${mediaPaths.length}: Replaced ${res.detections.length} competitor mark(s) [${res.detections.map(d => `${d.matchedText}@${d.zone}`).join(', ')}]`);
      } else {
        console.log(`[Carousel Brand Swapper] ℹ️ Slide ${i + 1}/${mediaPaths.length}: No competitor watermark found (preserved clean original).`);
      }

      updatedPaths.push(res.outputPath || slidePath);
      slideReports.push({ slideIndex: i + 1, ...res });
    }
  } catch (err) {
    console.warn(`[Carousel Brand Swapper] Pipeline notice: ${err.message}`);
    return { mediaPaths: [...mediaPaths], swappedCount, slideReports };
  } finally {
    if (worker) {
      try { await worker.terminate(); } catch (_) {}
    }
  }

  return {
    mediaPaths: updatedPaths,
    swappedCount,
    slideReports
  };
}

module.exports = {
  brandSwapCarouselSlides,
  brandSwapSingleSlide,
  matchCompetitorHandleWords,
  detectDividerBarAroundBox,
  eraseRegionCleanly
};
