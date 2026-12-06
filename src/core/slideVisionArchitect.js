const fs = require('fs');
const path = require('path');
const axios = require('axios');

// Register bundled fonts for pixel-identical closing slides on Windows & Ubuntu GitHub Actions
try {
  const { GlobalFonts } = require('@napi-rs/canvas');
  const fontsDir = path.join(__dirname, '..', '..', 'public', 'fonts');
  const boldPath = path.join(fontsDir, 'Roboto-Bold.ttf');
  const blackPath = path.join(fontsDir, 'Roboto-Black.ttf');
  if (fs.existsSync(blackPath)) GlobalFonts.registerFromPath(blackPath, 'RobotoBlack');
  if (fs.existsSync(boldPath)) GlobalFonts.registerFromPath(boldPath, 'RobotoBold');
} catch (_) {}

function resolveGeminiApiKey() {
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  try {
    const { getSetting } = require('../database');
    const k = getSetting('gemini_api_key', '');
    if (k && k.trim()) return k.trim();
  } catch (_) {}
  return '';
}

function resolveGroqApiKey() {
  if (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY.trim()) {
    return process.env.GROQ_API_KEY.trim();
  }
  try {
    const { getSetting } = require('../database');
    const k = getSetting('groq_api_key', '');
    if (k && k.trim()) return k.trim();
  } catch (_) {}
  return '';
}

// Process-level circuit breakers so an expired/blocked Gemini key never wastes
// 10-20 sequential HTTP timeouts across carousel slides before failing over to Groq Vision.
let geminiVisionDisabled = false;
let geminiRateLimitedUntil = 0;

/**
 * Downscale slide images to max 768px JPEG before base64 upload to Vision AI.
 * Normalized 0..1000 bounding boxes remain identical while payload & inference latency drop ~50-70%.
 */
async function encodeVisionImageBase64(imgPath) {
  if (!imgPath || !fs.existsSync(imgPath)) return null;
  try {
    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    const img = await loadImage(imgPath);
    const maxDim = 768;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const tw = Math.max(1, Math.round((img.width || 768) * scale));
    const th = Math.max(1, Math.round((img.height || 768) * scale));
    const c = createCanvas(tw, th);
    c.getContext('2d').drawImage(img, 0, 0, tw, th);
    const buf = c.toBuffer('image/jpeg', 82);
    return { mimeType: 'image/jpeg', b64: buf.toString('base64') };
  } catch (_) {
    const ext = path.extname(imgPath).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : (ext === '.webp' ? 'image/webp' : 'image/jpeg');
    return { mimeType, b64: fs.readFileSync(imgPath).toString('base64') };
  }
}

/**
 * Groq Multimodal Vision fallback (Llama-4 Scout / Maverick Vision) so cloud runs still get
 * true per-slide AI analysis & Stage-3 visual QA even when Gemini API returns 403 or quota limits!
 */
async function callGroqVisionJson(imagePaths, prompt, timeoutMs = 15000) {
  const groqKey = resolveGroqApiKey();
  if (!groqKey) return null;

  const paths = Array.isArray(imagePaths) ? imagePaths : [imagePaths];
  const content = [{ type: 'text', text: prompt }];
  for (const p of paths) {
    const encoded = await encodeVisionImageBase64(p);
    if (!encoded) continue;
    content.push({
      type: 'image_url',
      image_url: { url: `data:${encoded.mimeType};base64,${encoded.b64}` }
    });
  }
  if (content.length <= 1) return null;

  const models = [
    process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct',
    'meta-llama/llama-4-maverick-17b-128e-instruct'
  ];

  for (const model of models) {
    try {
      const res = await axios.post(
        'https://api.groq.com/openai/v1/chat/completions',
        {
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [{ role: 'user', content }]
        },
        {
          headers: {
            Authorization: `Bearer ${groqKey}`,
            'Content-Type': 'application/json'
          },
          timeout: timeoutMs
        }
      );
      const rawText = res.data?.choices?.[0]?.message?.content || '';
      const parsed = parseLooseJson(rawText);
      if (parsed) return parsed;
    } catch (err) {
      const status = err.response?.status;
      if (status === 401 || status === 403) return null;
    }
  }
  return null;
}

function parseLooseJson(text) {
  if (!text) return null;
  const cleaned = String(text)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch (_) {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch (_) {}
    }
    return null;
  }
}

/**
 * Calls Multimodal Vision AI (Gemini 2.5/2.0 Flash primary, Groq Llama-4 Scout Vision automatic fallback)
 * with one or two images and returns parsed JSON or null (never throws).
 */
async function callGeminiVisionJson(imagePaths, prompt, timeoutMs = 15000) {
  const apiKey = resolveGeminiApiKey();

  if (apiKey && !geminiVisionDisabled && Date.now() >= geminiRateLimitedUntil) {
    const paths = Array.isArray(imagePaths) ? imagePaths : [imagePaths];
    const imageParts = [];
    for (const p of paths) {
      const encoded = await encodeVisionImageBase64(p);
      if (!encoded) continue;
      imageParts.push({ inline_data: { mime_type: encoded.mimeType, data: encoded.b64 } });
    }

    if (imageParts.length > 0) {
      const models = [
        process.env.GEMINI_VISION_MODEL || 'gemini-2.5-flash',
        'gemini-2.0-flash'
      ];

      for (const model of models) {
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const res = await axios.post(
            url,
            {
              contents: [{ parts: [{ text: prompt }, ...imageParts] }],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json'
              }
            },
            { timeout: timeoutMs }
          );
          const rawText = res.data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          const parsed = parseLooseJson(rawText);
          if (parsed) return parsed;
        } catch (err) {
          const status = err.response?.status;
          if (status === 401 || status === 403) {
            geminiVisionDisabled = true;
            break; // Immediately fail over to Groq Vision for all remaining slides!
          }
          if (status === 429) {
            geminiRateLimitedUntil = Date.now() + 60000;
            break;
          }
        }
      }
    }
  }

  // Automatic failover to Groq Llama-4 Vision when Gemini key is absent or blocked
  return await callGroqVisionJson(imagePaths, prompt, timeoutMs);
}

/**
 * Stage 1 (Smart Visual Analysis):
 * Uses Gemini Vision to understand ANY AI/tech page's slide layout with surgical accuracy:
 * - Semantic slideRole (editorial_cover, editorial_news_card, tweet_or_meme_screenshot, text_document_prompt, competitor_promo_outro)
 * - Exact tight bounding boxes (0..1000 normalized) of ONLY competitor page name / @handle / corner logo marks
 *   (strictly excluding tweet authors like @DarioAmodei, tweet timestamps, and "Made with Grok" footers!)
 * - Exact headline highlight words & whether the slide is a dark-card all-white headline vs colored highlight headline
 */
async function analyzeSlideWithGeminiVision(imagePath, options = {}) {
  const {
    sourceUsername = '',
    slideIndex = 0,
    totalSlides = 1,
    destinationHandle = '@cult_information'
  } = options;

  const prompt = `You are a precision visual editor for Instagram carousel slide ${slideIndex + 1} of ${totalSlides}.
Source Instagram account (if known): "${sourceUsername || 'unknown'}". Destination brand: "${destinationHandle}".

Analyze this single slide image carefully and return ONLY valid JSON with this exact schema:
{
  "slideRole": "editorial_cover" | "editorial_news_card" | "tweet_or_meme_screenshot" | "text_document_prompt" | "competitor_promo_outro",
  "isPromoOutro": boolean,
  "promoReason": string,
  "sourceBrandNameDetected": string,
  "competitorMarks": [
    {
      "text": string,
      "kind": "corner_watermark" | "profile_header" | "divider_bar_logo",
      "box_1000": [ymin, xmin, ymax, xmax]
    }
  ],
  "headlineStyle": "colored_highlights" | "all_white_on_dark" | "none",
  "highlightKeywords": [string],
  "topicSummary": string
}

STRICT RULES:
1. "slideRole":
   - "tweet_or_meme_screenshot": X/Twitter post screenshot (with avatar, @username, tweet text, timestamp like "3:01 PM · Nov 28", or meme).
   - "text_document_prompt": Full-page plain text prompt, code, or article bullets.
   - "competitor_promo_outro": Slide promoting a newsletter, app download, link in bio, "follow us for more", or source page ad.
   - "editorial_cover": Slide 1 news cover card with bold headline (and optional horizontal divider bar).
   - "editorial_news_card": News/quote/infographic slide with bold editorial text over a dark/gradient photo backdrop.
2. "competitorMarks":
   - Include ONLY the source Instagram publisher's own watermark, corner handle/logo, or cover divider-bar brand name (works for ANY AI/tech/news Instagram page, even if its display name differs from "${sourceUsername}").
   - NEVER include X/Twitter post authors (e.g. "@DarioAmodei", "@helixbase", "@CoinbasePredict"), NEVER include tweet timestamps ("3:01 PM · Nov 28 · 1.6M Views"), NEVER include "Made with Grok" or news subject logos (Anthropic, Claude, OpenAI, Nvidia, Google).
   - "box_1000" MUST be tight [ymin, xmin, ymax, xmax] on a 0..1000 scale hugging ONLY the competitor's name + @handle (+ tiny adjacent corner logo if part of their watermark) — ZERO extra background padding!
   - NEVER mark "divider_bar_logo" on inner/last slides unless there is an actual thin horizontal line with the publisher's logo in the center gap.
3. "headlineStyle":
   - "colored_highlights" if bold editorial headline text uses colored accent words (blue, yellow, orange, etc.) over a dark/photo background.
   - "all_white_on_dark" if bold editorial headline text is all-white sitting directly on a dark/black background (e.g. Slide 2 news summary card) and should have 2-4 key words highlighted in our accent color.
   - "none" for tweets, white paper cards, memes, or plain text documents (NEVER highlight black text on white paper!).
4. "highlightKeywords": if headlineStyle is "all_white_on_dark", pick a balanced ~32-36% ratio of punchy words verbatim from the white headline (2-3 words for short headlines, 4-5 words spread evenly across top/middle/bottom lines for longer multi-line headlines; never highlight more than 2 consecutive words).`;

  const data = await callGeminiVisionJson(imagePath, prompt, 18000);
  if (!data || typeof data !== 'object') return null;

  return {
    slideRole: String(data.slideRole || 'editorial_news_card'),
    isPromoOutro: Boolean(data.isPromoOutro || data.slideRole === 'competitor_promo_outro'),
    promoReason: String(data.promoReason || ''),
    sourceBrandNameDetected: String(data.sourceBrandNameDetected || '').trim(),
    competitorMarks: Array.isArray(data.competitorMarks) ? data.competitorMarks.filter(m => Array.isArray(m?.box_1000) && m.box_1000.length === 4) : [],
    headlineStyle: String(data.headlineStyle || 'none'),
    highlightKeywords: Array.isArray(data.highlightKeywords) ? data.highlightKeywords.map(k => String(k || '').trim()).filter(Boolean) : [],
    topicSummary: String(data.topicSummary || '').trim()
  };
}

/**
 * Stage 3 (Self-Review Visual QA with Gemini Vision):
 * Compares ORIGINAL vs EDITED slide to verify:
 * - Competitor watermark was cleanly removed (without smearing a huge blurry box over the photo!)
 * - Brand name / @handle did NOT collide with paragraphs, memes, or tweet timestamps
 * - Theme color (#CCFF00) looks clean and did NOT bleed onto white paper, faces, or backgrounds
 */
async function reviewEditedSlideWithGeminiVision(originalPath, editedPath, options = {}) {
  const {
    sourceUsername = '',
    destinationHandle = '@cult_information',
    themeHex = '#CCFF00',
    slideRole = 'editorial_news_card'
  } = options;

  const prompt = `You are a strict visual QA reviewer comparing Image 1 (ORIGINAL slide) and Image 2 (EDITED slide for ${destinationHandle}, theme accent ${themeHex}, slideRole=${slideRole}).
Source competitor: "${sourceUsername || 'unknown'}".

Inspect Image 2 carefully and return ONLY valid JSON:
{
  "approved": boolean,
  "issues": ["text_collision" | "white_card_bleed" | "photo_or_face_bleed" | "excessive_blur" | "competitor_brand_remaining" | "missing_theme_color"],
  "shouldRevertBrandOverlay": boolean,
  "shouldRevertRecolor": boolean,
  "reason": string
}

Approve ONLY if Image 2 looks clean, professional, and ready to publish on Instagram:
- Flag "text_collision" & set shouldRevertBrandOverlay=true if "${destinationHandle}" or a divider line was stamped on top of meme text, paragraph text, or a tweet timestamp.
- Flag "white_card_bleed" & set shouldRevertRecolor=true if white/cream paper behind black text was tinted neon green/yellow.
- Flag "photo_or_face_bleed" & set shouldRevertRecolor=true if faces, sky, clothing, or photo backgrounds turned neon green.
- Flag "competitor_brand_remaining" if the source page's logo or @handle is still clearly visible in a corner or divider bar.`;

  const data = await callGeminiVisionJson([originalPath, editedPath], prompt, 18000);
  if (!data || typeof data !== 'object') return null;

  return {
    approved: Boolean(data.approved),
    issues: Array.isArray(data.issues) ? data.issues.map(String) : [],
    shouldRevertBrandOverlay: Boolean(data.shouldRevertBrandOverlay),
    shouldRevertRecolor: Boolean(data.shouldRevertRecolor),
    reason: String(data.reason || '')
  };
}

/**
 * Extracts a punchy, topic-aware discussion question & short takeaway title for the Closing Outro Slide
 * directly from the post's headline/caption (works 100% deterministically with zero external dependencies!).
 */
function buildClosingSlideCopy(options = {}) {
  const rawTopic = String(options.topicHeadline || options.topicSummary || options.rawCaption || '')
    .replace(/\*\*/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/#\w+/g, '')
    .replace(/@[\w.]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Extract the first clean sentence (<= 95 chars) as context
  const firstSentence = rawTopic.split(/[.!?\n]/)[0]?.trim() || '';
  const lower = rawTopic.toLowerCase();

  let headline = 'WHAT IS YOUR TAKE ON THIS?';
  let subline = 'Drop your thoughts in the comments below.';

  if (/\b(?:regulat|law|ban|slow down|danger|safety|government|warn)\b/.test(lower)) {
    headline = 'SHOULD AI PROGRESS BE SLOWED DOWN?';
    subline = 'Strict global regulation or full-speed innovation — where do you stand?';
  } else if (/\b(?:video|animation|blender|movie|film|pixar|image|sora|design)\b/.test(lower)) {
    headline = 'IS AI REPLACING CREATIVE STUDIOS?';
    subline = 'Tell us if you think AI-generated visuals are the future of cinema.';
  } else if (/\b(?:job|replace|engineer|developer|coder|work|layoff|career)\b/.test(lower)) {
    headline = 'HOW WILL THIS CHANGE YOUR WORK?';
    subline = 'Adapt with AI tools or get left behind — share your take below.';
  } else if (/\b(?:billion|million|trillion|wealth|founder|startup|ceo|stock|invest)\b/.test(lower)) {
    headline = 'WHICH LESSON STANDS OUT MOST?';
    subline = 'Save this breakdown for later and share it with a builder.';
  } else if (/\b(?:model|gpt|claude|gemini|openai|anthropic|nvidia|llama|deepseek|agent|ai)\b/.test(lower)) {
    headline = 'ARE YOU READY FOR THIS AI SHIFT?';
    subline = 'The AI landscape is moving weekly — drop your prediction below.';
  } else if (firstSentence.length >= 18 && firstSentence.length <= 72) {
    headline = 'WHAT DO YOU THINK ABOUT THIS?';
    subline = firstSentence;
  }

  return { headline, subline };
}

/**
 * Wraps text cleanly across balanced lines within maxWidth on a Canvas 2D context.
 */
function wrapCanvasLines(ctx, text, maxWidth) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);

  // Anti-orphan balance: never leave a lonely 1-word final line when the previous line has >= 3 words
  if (lines.length >= 2) {
    const lastWords = lines[lines.length - 1].split(/\s+/);
    const prevWords = lines[lines.length - 2].split(/\s+/);
    if (lastWords.length === 1 && prevWords.length >= 3) {
      const moved = prevWords.pop();
      lines[lines.length - 2] = prevWords.join(' ');
      lines[lines.length - 1] = `${moved} ${lastWords[0]}`;
    }
  }
  return lines;
}

/**
 * Generates a sleek, studio-grade, theme-matched Closing Outro Slide (e.g. for Cult Information)
 * matching the exact dimensions of the carousel (1080x1350, 1080x1080, etc.), replacing messy
 * competitor outro slides or avoiding awkward mid-slide brand stamps on the final slide!
 */
async function createBrandedClosingSlide(options = {}) {
  const {
    page = {},
    themeAccent = { hex: '#CCFF00', r: 204, g: 255, b: 0 },
    width = 1080,
    height = 1350,
    outputDir = null,
    topicHeadline = '',
    topicSummary = '',
    rawCaption = ''
  } = options;

  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const W = Math.max(720, Math.round(width || 1080));
  const H = Math.max(720, Math.round(height || 1350));
  const uiScale = Math.max(0.72, W / 1080);

  const brandName = (
    page.brand_display_name ||
    page.name ||
    (page.handle ? page.handle.replace(/^@+/, '').replace(/_/g, ' ') : 'CULT INFORMATION')
  ).trim().toUpperCase();
  const handleLabel = page.handle
    ? (page.handle.startsWith('@') ? page.handle : `@${page.handle}`)
    : '@cult_information';
  const cleanHandle = handleLabel.replace(/^@+/, '');
  const accentHex = themeAccent.hex || '#CCFF00';

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 1. Deep Obsidian Studio Gradient Backdrop
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.36, 40 * uiScale, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
  bg.addColorStop(0, '#14171F');
  bg.addColorStop(0.55, '#090B0F');
  bg.addColorStop(1, '#040507');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle ambient top accent glow
  const glow = ctx.createRadialGradient(W * 0.5, H * 0.22, 10, W * 0.5, H * 0.22, W * 0.45);
  glow.addColorStop(0, `rgba(${themeAccent.r ?? 204}, ${themeAccent.g ?? 255}, ${themeAccent.b ?? 0}, 0.14)`);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H * 0.60);

  // Subtle editorial top & bottom accent hairlines
  ctx.fillStyle = accentHex;
  ctx.fillRect(Math.round(W * 0.36), Math.round(H * 0.06), Math.round(W * 0.28), Math.max(3, Math.round(4 * uiScale)));

  // 2. Centered Circular Brand Avatar with Signature Theme Glow Ring
  const avatarR = Math.round(78 * uiScale);
  const avatarCX = Math.round(W / 2);
  const avatarCY = Math.round(H * 0.22);

  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarCX, avatarCY, avatarR + Math.round(4 * uiScale), 0, Math.PI * 2);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = Math.max(3, Math.round(4 * uiScale));
  ctx.shadowColor = accentHex;
  ctx.shadowBlur = Math.round(22 * uiScale);
  ctx.stroke();
  ctx.restore();

  const brandingDir = path.join(__dirname, '..', '..', 'public', 'branding');
  const avatarCandidates = [
    page.avatar_path,
    page.brand_logo_path,
    path.join(brandingDir, `${cleanHandle}_avatar.png`),
    path.join(brandingDir, `${cleanHandle}_avatar.jpg`),
    path.join(brandingDir, 'cult_information_avatar.png'),
    path.join(brandingDir, 'cult_information_logo_master.png'),
    path.join(brandingDir, `${page.slug || 'cult_information'}_avatar.png`)
  ].filter(Boolean);
  const avatarPath = avatarCandidates.find(p => fs.existsSync(p));

  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarCX, avatarCY, avatarR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#0A0C10';
  ctx.fill();
  ctx.clip();
  if (avatarPath) {
    try {
      const avImg = await loadImage(avatarPath);
      const pad = Math.round(avatarR * 0.14);
      ctx.drawImage(avImg, avatarCX - avatarR + pad, avatarCY - avatarR + pad, (avatarR - pad) * 2, (avatarR - pad) * 2);
    } catch (_) {}
  } else {
    const initials = brandName.split(/\s+/).map(w => w[0]).join('').slice(0, 2) || 'CI';
    ctx.fillStyle = accentHex;
    ctx.font = `900 ${Math.round(54 * uiScale)}px "RobotoBlack", Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials, avatarCX, avatarCY + Math.round(2 * uiScale));
  }
  ctx.restore();

  // 3. Brand Name + @handle Lockup
  const nameY = avatarCY + avatarR + Math.round(46 * uiScale);
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `900 ${Math.round(34 * uiScale)}px "RobotoBlack", "RobotoBold", Arial, sans-serif`;
  ctx.fillText(brandName, avatarCX, nameY);

  ctx.fillStyle = accentHex;
  ctx.font = `700 ${Math.round(24 * uiScale)}px "RobotoBold", Arial, sans-serif`;
  ctx.fillText(handleLabel, avatarCX, nameY + Math.round(36 * uiScale));
  ctx.restore();

  // Thin horizontal divider separator
  const divY = nameY + Math.round(78 * uiScale);
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = Math.max(1.5, 2 * uiScale);
  ctx.beginPath();
  ctx.moveTo(Math.round(W * 0.16), divY);
  ctx.lineTo(Math.round(W * 0.84), divY);
  ctx.stroke();
  ctx.restore();

  // 4. Topic-Aware Discussion Headline & Subline
  const { headline, subline } = buildClosingSlideCopy({ topicHeadline, topicSummary, rawCaption });
  const maxCopyW = Math.round(W * 0.82);

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const headFontSize = Math.round(54 * uiScale);
  ctx.font = `900 ${headFontSize}px "RobotoBlack", "RobotoBold", Arial, sans-serif`;
  const headLines = wrapCanvasLines(ctx, headline, maxCopyW);
  const headLineH = Math.round(headFontSize * 1.18);
  let curY = divY + Math.round(52 * uiScale);

  // Highlight last line of headline in our signature theme accent color (#CCFF00)
  for (let i = 0; i < headLines.length; i++) {
    ctx.fillStyle = (i === headLines.length - 1 && headLines.length >= 2) ? accentHex : '#FFFFFF';
    ctx.fillText(headLines[i], avatarCX, curY);
    curY += headLineH;
  }

  // Subline
  curY += Math.round(22 * uiScale);
  const subFontSize = Math.round(27 * uiScale);
  ctx.font = `600 ${subFontSize}px "RobotoBold", "Segoe UI", Arial, sans-serif`;
  ctx.fillStyle = '#B8C0CC';
  const subLines = wrapCanvasLines(ctx, subline, maxCopyW).slice(0, 3);
  const subLineH = Math.round(subFontSize * 1.38);
  for (const sl of subLines) {
    ctx.fillText(sl, avatarCX, curY);
    curY += subLineH;
  }
  ctx.restore();

  // 5. Crisp Signature Theme CTA Pill ("FOLLOW @CULT_INFORMATION")
  const pillW = Math.min(Math.round(W * 0.74), Math.round(640 * uiScale));
  const pillH = Math.round(78 * uiScale);
  const pillX = Math.round((W - pillW) / 2);
  const pillY = Math.min(Math.round(H * 0.79), Math.max(curY + Math.round(48 * uiScale), Math.round(H * 0.72)));
  const pillR = Math.round(pillH / 2);

  ctx.save();
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(pillX, pillY, pillW, pillH, pillR);
  else ctx.rect(pillX, pillY, pillW, pillH);
  ctx.fillStyle = accentHex;
  ctx.shadowColor = `rgba(${themeAccent.r ?? 204}, ${themeAccent.g ?? 255}, ${themeAccent.b ?? 0}, 0.35)`;
  ctx.shadowBlur = Math.round(24 * uiScale);
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#08090C';
  ctx.font = `900 ${Math.round(26 * uiScale)}px "RobotoBlack", "RobotoBold", Arial, sans-serif`;
  ctx.fillText(`FOLLOW  ${handleLabel.toUpperCase()}`, avatarCX, pillY + pillH / 2 + Math.round(1 * uiScale));
  ctx.restore();

  // 6. Clean Footer Engagement Strip
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#8B94A5';
  ctx.font = `700 ${Math.round(19 * uiScale)}px "RobotoBold", Arial, sans-serif`;
  ctx.fillText('DAILY AI & TECH INTELLIGENCE   •   SAVE   •   SHARE', avatarCX, Math.round(H * 0.915));
  ctx.restore();

  const outFolder = outputDir || path.join(__dirname, '..', '..', 'public', 'generated');
  if (!fs.existsSync(outFolder)) fs.mkdirSync(outFolder, { recursive: true });
  const slugTag = (page.slug || 'cult_information').replace(/[^a-z0-9_-]/gi, '');
  const outPath = path.join(outFolder, `closing_outro_${slugTag}_${Date.now()}.jpg`);
  fs.writeFileSync(outPath, canvas.toBuffer('image/jpeg', 94));

  return {
    outputPath: outPath,
    headline,
    subline,
    dimensions: { width: W, height: H }
  };
}

module.exports = {
  analyzeSlideWithGeminiVision,
  reviewEditedSlideWithGeminiVision,
  createBrandedClosingSlide,
  buildClosingSlideCopy,
  resolveGeminiApiKey
};
