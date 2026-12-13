/**
 * OmniStudio v7 — Caption Builder
 * Deterministic caption transformer that cleanses spam CTAs,
 * adds clean creator attribution, applies page hashtags,
 * and strictly enforces Meta Instagram character & hashtag limits.
 */

const CTA_PATTERNS = [
  /\b(?:credit|credits|cr|via|source|media|repost|original|video\s+by|clip\s+by)\s*:\s*@?[a-zA-Z0-9_.-]+(?:\s+on\s+(?:x|twitter|ig|instagram|tiktok|youtube))?/gi,
  /\b(?:credit|credits|cr|via|source|repost|video\s+by|clip\s+by)\s+@[a-zA-Z0-9_.-]+/gi,
  /comment\s+["'“‘]?[a-zA-Z0-9_-]+["'”’]?\s+(?:below|to\s+get|for\s+the\s+link|and\s+I['’]?ll\s+dm|to\s+receive)[^\n.]*/gi,
  /(?:drop\s+a\s+comment|type)\s+["'“‘]?[a-zA-Z0-9_-]+["'”’]?[^\n.]*/gi,
  /link\s+in\s+bio[^\n.]*/gi,
  /check\s+(?:the\s+)?link\s+in\s+(?:my\s+)?bio[^\n.]*/gi,
  /(?:dm|message)\s+(?:me|us)\s+["'“‘]?[a-zA-Z0-9_-]+["'”’]?[^\n.]*/gi,
  /(?:check\s+out|follow)\s+(?:our\s+page\s+)?@?[a-zA-Z0-9_.-]*\s*(?:for\s+more[^\n.]*)?/gi,
  /save\s+this\s+reel\s+(?:for\s+later|and\s+share)[^\n.]*/gi,
  /follow\s+@?[a-zA-Z0-9_.-]+\s+for\s+more[^\n.]*/gi,
  /follow\s+us\s+for\s+more[^\n.]*/gi,
  /check\s+out\s+for\s+more[^\n.]*/gi,
  /(?:view\s+)?all\s+[\d,.]+\s+comments[^\n.]*/gi,
  /\b[\d,.]+\s+comments?\b/gi,
  /(?:view|see)\s+translation/gi
];

function decodeHtmlEntities(str) {
  if (!str) return '';
  return str
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#0*39;/g, "'")
    .replace(/&#0*34;/g, '"')
    .replace(/&#0*64;/g, '@')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    })
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&;s/g, "'s")
    .replace(/&;/g, "'");
}

function cleanRawCaption(rawCaption, competitorHandles = []) {
  if (!rawCaption) return '';
  let text = decodeHtmlEntities(rawCaption);

  // 1. Strip third-party credit / source / repost lines & Instagram UI tails
  for (const pattern of CTA_PATTERNS) {
    text = text.replace(pattern, '');
  }

  // 1B. Strip parenthetical SEO keyword/competitor dumps e.g. "( Nawazuddin Siddiqui, Sahitya Aaj Tak 2026, Viral Reel, ... )"
  text = text.replace(/\([^()]{15,}\)/g, (block) => {
    const commaCount = (block.match(/,/g) || []).length;
    if (commaCount >= 2 || /(?:aaj\s*tak|abp\s*news|zee\s*news|news\s*18|ndtv|republic|viral\s*reel|trending)/i.test(block)) {
      return '';
    }
    return block;
  });

  // 2. Remove competitor @handles mentioned in competitorHandles list & any external @mentions
  text = text.replace(/@[a-zA-Z0-9_.-]+/g, (match) => {
    const lower = match.toLowerCase();
    if (
      lower === '@gta6_updates_007' ||
      lower === '@movie_series_365' ||
      lower === '@clubbingcult' ||
      lower === '@cult_information' ||
      lower === '@cherry_official' ||
      lower === '@dainik_news24' ||
      lower === '@squad.roblox.tv' ||
      lower === '@squid.roblox.tv'
    ) return match;
    return '';
  });

  // 2B. Strip explicit competitor handle names if passed (including glued leading prefix like "evolving.aiI cannot...")
  for (const comp of competitorHandles) {
    if (comp && typeof comp === 'string' && comp.trim().length >= 3) {
      const escaped = comp.trim().replace(/^@+/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp(`^\\s*@?${escaped}(?=[A-Z0-9\\s:•|\\-]|$)\\s*`, 'i'), '');
      text = text.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '');
    }
  }
  // Strip any glued leading domain/handle prefix from known AI news pages even if sourceUsername was omitted
  text = text.replace(/^\s*@?(?:evolving\.ai|theaifocus|artificialintelligenceee|technology)(?=[A-Z]|[\s:•|\-])\s*/i, '');

  // 3. Normalise multiple empty newlines & clean dangling punctuation / pipes
  text = text.replace(/^(?:view\s+)?(?:all\s+)?[\d,.]+\s+comments?$/gim, '');
  text = text.replace(/^(?:view|see)\s+translation$/gim, '');
  text = text.replace(/([!?:;])\s*\./g, '$1');
  text = text.replace(/\s+([.,;:])/g, '$1');
  text = text.replace(/^\s*[.,;:–|-]+\s*$/gm, '');
  text = text.replace(/\n{3,}/g, '\n\n').trim();

  return text;
}

function extractHashtags(text) {
  if (!text) return [];
  const decoded = decodeHtmlEntities(text);
  const matches = decoded.match(/#[a-zA-Z0-9_]+/g);
  if (!matches) return [];
  // Filter out competitor news channel hashtags
  const competitorTagRegex = /^#(?:aajtak|sahityaaajtak|atreel|abpnews|abplive|zeenews|news18|ndtv|republic|indiatoday|dainikbhaskar)/i;
  return matches.map(t => t.trim()).filter(t => !competitorTagRegex.test(t));
}

function stripHashtagsFromText(text) {
  if (!text) return '';
  return text
    .replace(/#[a-zA-Z0-9_]+/g, '')
    .replace(/(?:^|\s)#(?=\s|$)/g, ' ')
    .replace(/(?:\s*\|\s*){2,}/g, ' ')
    .replace(/\s*\|\s*$/gm, '')
    .replace(/^\s*\|\s*/gm, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const ENGAGEMENT_PROMPTS = [
  '💬 What are your thoughts on this? Drop your reaction below 👇',
  '💾 Save this reel so you have it ready when the game drops!',
  '🚀 Send this to your crew who needs to see this!',
  '👀 Real or overhyped? Let us know in the comments 👇',
  '🔥 Double tap if you are hyped for this!'
];

function simpleHash(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

/**
 * Builds the final ready-to-post Instagram caption
 *
 * @param {Object} options
 * @param {string} options.rawCaption
 * @param {string} options.sourceUsername
 * @param {Object} options.page
 * @returns {string} Final compliant caption
 */
function buildCaption({ rawCaption = '', sourceUsername = '', page = {} }) {
  const competitorHandles = sourceUsername ? [sourceUsername] : [];
  const bodyWithoutHashtags = stripHashtagsFromText(cleanRawCaption(rawCaption, competitorHandles));

  const isClubbing = (page.slug && /club|rave|party|dance|edm|techno|concert|nightlife|festival/i.test(page.slug)) ||
                     (page.handle && /club|rave|party|dance|edm|techno|concert|nightlife|festival/i.test(page.handle)) ||
                     (page.name && /club|rave|party|dance|edm|techno|concert|nightlife|festival/i.test(page.name)) ||
                     page.id === 3 || String(page.id) === '3' ||
                     page.template_preset === 'cyber_hud' || page.brand_theme === 'cyberpunk_green';

  const isMovie = (page.slug && /movie|series|film|cinema|show/i.test(page.slug)) ||
                  (page.handle && /movie|series|film|cinema|show/i.test(page.handle)) ||
                  (page.name && /movie|series|film|cinema|show/i.test(page.name)) ||
                  page.id === 2 || String(page.id) === '2' ||
                  page.template_preset === 'cinematic' || page.brand_theme === 'cinematic_gold';

  const isVideoEssay = (page.slug && (page.slug === 'cult_information' || page.slug === 'flagship' || page.slug === 'ai_curation' || /cult.*info|evolving/i.test(page.slug))) ||
                       (page.handle && (page.handle.includes('cult_info') || page.handle.includes('cultinformation') || /cult.*info|evolving/i.test(page.handle))) ||
                       (page.name && ((/\bcult\b/i.test(page.name) && /\binfo/i.test(page.name)) || /video[- ]essay/i.test(page.name) || /editorial/i.test(page.name))) ||
                       page.template_preset === 'video_essay' || page.brand_theme === 'electric_lime' ||
                       page.id === 4 || String(page.id) === '4' || page.id === 7 || String(page.id) === '7';

  const isNews = (page.slug && /news|breaking|bulletin|samachar|dainik/i.test(page.slug)) ||
                 (page.handle && /news|breaking|bulletin|samachar|dainik/i.test(page.handle)) ||
                 (page.name && /news|breaking|bulletin|samachar|dainik/i.test(page.name)) ||
                 page.id === 6 || String(page.id) === '6' ||
                 page.template_preset === 'news_broadcast' || page.brand_theme === 'news_broadcast' ||
                 page.template_preset === 'news';

  const isRoblox = (page.slug && /roblox|squad_roblox|squid_roblox/i.test(page.slug)) ||
                   (page.handle && /roblox|(?:squad|squid)\.roblox/i.test(page.handle)) ||
                   (page.name && /roblox/i.test(page.name)) ||
                   page.niche === 'roblox' ||
                   page.id === 8 || String(page.id) === '8';

  const defaultHandle = isRoblox ? 'squad.roblox.tv' : (isNews ? 'dainik_news24' : (isClubbing ? 'clubbingcult' : (isMovie ? 'movie_series_365' : (isVideoEssay ? 'cult_information' : 'gta6_updates_007'))));
  const handle = page.handle || `@${page.slug || defaultHandle}`;
  const pageName = page.name || (isRoblox ? 'Squad Roblox TV' : (isNews ? 'Dainik News 24' : (isClubbing ? 'Clubbing Cult' : (isMovie ? 'Movie Recommendations' : (isVideoEssay ? 'Cult Information' : 'GTA 6')))));
  const followCta = isRoblox
    ? `🎮 Follow ${handle} for daily crazy Roblox clips, squad moments & epic gameplay!`
    : (isNews
      ? `📰 Follow ${handle} for 24x7 verified breaking news, official speeches & ground reports!`
      : (isClubbing
        ? `🪩 Follow ${handle} for the wildest club sets, concert moments & festival drops!`
        : (isMovie
          ? `🍿 Follow ${handle} for daily movie & series recommendations!`
          : (isVideoEssay
            ? `💡 Follow ${handle} for daily mind-blowing tech, history, untold phenomena & deep knowledge.`
            : `🔥 Follow ${handle} for daily ${pageName} leaks, map secrets & official news!`))));

  // Dynamic interactive prompt (omitted on Video-Essay / Cult pages to keep footer clean & anti-spam!)
  const promptIdx = Math.abs(simpleHash(bodyWithoutHashtags || 'default')) % ENGAGEMENT_PROMPTS.length;
  const engagementPrompt = isVideoEssay
    ? ''
    : (isRoblox
      ? "🎮 Would you survive this round? Drop your reaction below 👇"
      : (isNews
        ? "💬 What are your thoughts on this major announcement? Share your perspective in the comments below! 👇"
        : (isClubbing
          ? "🔥 Rate this track/set 1-10 in the comments below! 👇"
          : (isMovie
            ? "💬 What's your thoughts on this? Drop your reaction below 👇"
            : ENGAGEMENT_PROMPTS[promptIdx]))));
  const saveShareCta = isVideoEssay
    ? ''
    : (isRoblox
      ? "💾 Save & send this to your Roblox duo! 🔥"
      : (isNews
        ? "📢 Share this update with your network to keep everyone informed! 🔔"
        : (isClubbing
          ? "💾 Save this reel & send to your party crew! 🔊"
          : (isMovie
            ? "💾 Save this reel so you don't lose it!"
            : '💾 Save & share this reel with a friend who is waiting for GTA 6!'))));

  // Collect and deduplicate hashtags (Meta Reels Algorithm: 4-5 hyper-relevant tags)
  const originalTags = extractHashtags(rawCaption);
  const brandTag = `#${String(handle || page.slug || 'cultinformation').replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
  const defaultRobloxTags = `${brandTag} #roblox #robloxfyp #robloxmemes #robloxgaming`;
  const defaultClubbingTags = '#clubbing #party #houseparty #concert #rave #techno #edm #nightlife #festivals #clubbingcult';
  const defaultMovieTags = '#movies #movierecommendations #filmtok #cinema #mustwatch #365movies';
  const defaultCultTags = `${brandTag} #tech #ai #knowledge #history`;
  const defaultNewsTags = '#breakingnews #latestnews #newsupdate #topstories #india #dainiknews #currentaffairs #speechnews';
  const defaultGtaTags = '#gta6 #gtavi #rockstargames #vicecity #gta6leaks';
  const fallbackTags = isRoblox ? defaultRobloxTags : (isNews ? defaultNewsTags : (isClubbing ? defaultClubbingTags : (isMovie ? defaultMovieTags : (isVideoEssay ? defaultCultTags : defaultGtaTags))));
  const defaultTags = extractHashtags(page.default_hashtags || fallbackTags);

  const tagSet = new Set();
  const mergedTags = [];

  for (const tag of [...(defaultTags.slice(0, 1)), ...originalTags, ...defaultTags.slice(1)]) {
    if (!tag) continue;
    const lower = tag.toLowerCase();
    if (!tagSet.has(lower) && tagSet.size < 5) {
      tagSet.add(lower);
      mergedTags.push(tag);
    }
  }

  const hashtagBlock = mergedTags.join(' ');

  // Assemble caption parts cleanly (STRICTLY ZERO CREDITS OR ATTRIBUTION)
  const sections = [];
  if (bodyWithoutHashtags) sections.push(bodyWithoutHashtags);
  if (engagementPrompt) sections.push(engagementPrompt);
  if (saveShareCta) sections.push(saveShareCta);
  if (followCta) sections.push(followCta);
  if (hashtagBlock) sections.push(hashtagBlock);

  let finalCaption = sections.join('\n\n').trim();

  // Meta Instagram limits: Max 2,200 characters
  if (finalCaption.length > 2200) {
    const overage = finalCaption.length - 2150;
    const truncatedBody = bodyWithoutHashtags.substring(0, Math.max(100, bodyWithoutHashtags.length - overage - 10)) + '...';
    finalCaption = [truncatedBody, engagementPrompt, saveShareCta, followCta, hashtagBlock].filter(Boolean).join('\n\n').trim();

    if (finalCaption.length > 2200) {
      finalCaption = finalCaption.substring(0, 2197) + '...';
    }
  }

  return finalCaption;
}

/**
 * Builds AI-buffed viral caption and metadata (including hook headline)
 */
async function buildAiCaptionDetails({ rawCaption = '', sourceUsername = '', page = {}, videoPath = '', hookHeadline = '' }) {
  try {
    const { generateAiCaption } = require('./llmService');
    const result = await generateAiCaption({ rawCaption, sourceUsername, page, videoPath, hookHeadline });
    return {
      caption: result.caption || buildCaption({ rawCaption, sourceUsername, page }),
      hookHeadline: result.hookHeadline || hookHeadline || '',
      provider: result.provider || 'fallback',
      model: result.model || 'none'
    };
  } catch (err) {
    console.warn(`[Caption Builder] AI generation fallback: ${err.message}`);
    let fallbackHook = hookHeadline || '';
    const isVideoEssay = page && (
      page.slug === 'cult_information' ||
      page.handle?.includes('cult_information') ||
      page.content_type === 'feed_card' ||
      page.content_type === 'video-essay' ||
      page.theme === 'video_essay' ||
      page.theme === 'evolving_ai' ||
      (page.name && page.name.toLowerCase().includes('cult'))
    );
    const isNews = page && (
      page.slug === 'news' ||
      page.handle?.includes('news') ||
      page.handle?.includes('dainik') ||
      page.template_preset === 'news_broadcast' ||
      page.brand_theme === 'news_broadcast' ||
      (page.name && /news|dainik|breaking/i.test(page.name))
    );
    if ((isVideoEssay || isNews) && !fallbackHook) {
      if (videoPath) {
        try {
          const { detectOnScreenHeadline } = require('./videoVisionService');
          const visionResult = await detectOnScreenHeadline(videoPath);
          if (visionResult && visionResult.found && visionResult.headline) {
            fallbackHook = visionResult.headline;
          }
        } catch (_) {}
      }
      if (!fallbackHook && rawCaption) {
        try {
          const { synthesizeOfflineHook } = require('./llmService');
          fallbackHook = synthesizeOfflineHook(rawCaption, page.name || 'Dainik News');
        } catch (e) {
          fallbackHook = isNews ? 'Major National Leadership Announcement & Breaking Policy Briefing' : 'The shocking untold truth behind this historic mystery';
        }
      }
    }
    return {
      caption: buildCaption({ rawCaption, sourceUsername, page }),
      hookHeadline: fallbackHook,
      provider: 'fallback',
      model: 'none'
    };
  }
}

/**
 * Builds AI-buffed viral caption via configured LLM provider
 * Falls back to deterministic buildCaption if LLM is unavailable
 */
async function buildAiCaption(options) {
  const details = await buildAiCaptionDetails(options);
  return details.caption;
}

module.exports = {
  cleanRawCaption,
  extractHashtags,
  stripHashtagsFromText,
  buildCaption,
  buildAiCaption,
  buildAiCaptionDetails
};
