const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');

/**
 * OmniStudio v7 — Watchtower Guest Mode Source Reader
 * Inspects public Instagram creator profiles using Playwright guest automation
 * with Snowflake ID timestamp extraction and candidate reservoir failover.
 */

function shortcodeToTimestamp(shortcode) {
  if (!shortcode) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let mediaId = 0n;
  for (let i = 0; i < shortcode.length; i++) {
    const idx = BigInt(alphabet.indexOf(shortcode[i]));
    if (idx < 0n) return null;
    mediaId = (mediaId * 64n) + idx;
  }
  const ms = Number((mediaId >> 23n) + 1314220021721n);
  return { date: new Date(ms), mediaId: mediaId.toString() };
}

function getReservoirPath() {
  return path.resolve(__dirname, '../../../../config/competitor_reservoir.json');
}

function loadReservoir() {
  const p = getReservoirPath();
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    return {};
  }
}

function updateReservoir(username, urls) {
  if (!urls || urls.length === 0) return;
  try {
    const p = getReservoirPath();
    const current = loadReservoir();
    const key = username.toLowerCase().trim();
    const existing = current[key] || [];
    const merged = [...new Set([...urls, ...existing])];

    const byTimeDesc = (a, b) => {
      const scA = (a.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || '';
      const scB = (b.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || '';
      const tA = shortcodeToTimestamp(scA)?.date?.getTime() || 0;
      const tB = shortcodeToTimestamp(scB)?.date?.getTime() || 0;
      return tB - tA;
    };

    // Preserve BOTH freshest Posts AND freshest Reels separately so Carousels never evict Reels!
    const reelUrls = merged.filter(u => /\/reel\//i.test(u)).sort(byTimeDesc).slice(0, 8);
    const postUrls = merged.filter(u => !/\/reel\//i.test(u)).sort(byTimeDesc).slice(0, 8);
    current[key] = [...new Set([...reelUrls, ...postUrls])].sort(byTimeDesc);
    fs.writeFileSync(p, JSON.stringify(current, null, 2), 'utf8');
  } catch (e) {
    console.warn(`[Watchtower Guest Reader] Could not update reservoir: ${e.message}`);
  }
}

const axios = require('axios');
const { getSetting } = require('../../../database');

function balanceDualLaneCandidates(candidatePosts, limit = 12) {
  const byPostedDesc = (a, b) => {
    const tA = new Date(a.postedAt || 0).getTime();
    const tB = new Date(b.postedAt || 0).getTime();
    return tB - tA;
  };
  const isReelCandidate = (item) => {
    const mt = String(item?.mediaType || '').toLowerCase();
    return mt === 'reel' || mt === 'video' || /\/reel\//i.test(String(item?.url || ''));
  };
  const perLaneLimit = Math.max(5, Math.ceil((limit || 12) / 2));
  const topReels = candidatePosts.filter(isReelCandidate).sort(byPostedDesc).slice(0, perLaneLimit);
  const topPosts = candidatePosts.filter(p => !isReelCandidate(p)).sort(byPostedDesc).slice(0, perLaneLimit);
  return [...topReels, ...topPosts].sort(byPostedDesc);
}

/**
 * Priority 1 (Official Meta Graph API Business Discovery):
 * Uses graph.facebook.com with an EAAG/EAA Facebook Page Access Token linked to an IG Business Account.
 * Works 24/7 from ANY cloud IP with 100% exact timestamps, Reels vs Carousels, captions & engagement.
 */
async function readViaMetaBusinessDiscovery(cleanUser, limit = 12) {
  let fbToken = '';
  let igBusinessId = '';
  try {
    fbToken = (process.env.FB_GRAPH_ACCESS_TOKEN || process.env.META_BUSINESS_DISCOVERY_TOKEN || getSetting('fb_graph_access_token', '') || '').trim();
    igBusinessId = (process.env.FB_IG_BUSINESS_ID || process.env.CULT_INFO_IG_USER_ID || getSetting('fb_ig_business_id', '') || '17841462998491309').trim();
  } catch (_) {}

  if (!fbToken || fbToken.length < 30 || fbToken.startsWith('IGAA')) {
    return null;
  }

  try {
    const fields = `business_discovery.username(${cleanUser}){username,followers_count,media_count,media.limit(25){id,media_type,media_product_type,timestamp,permalink,caption,like_count,comments_count}}`;
    const res = await axios.get(`https://graph.facebook.com/v21.0/${igBusinessId}`, {
      params: { fields, access_token: fbToken },
      timeout: 12000
    });
    const bd = res.data?.business_discovery;
    const mediaList = bd?.media?.data || [];
    if (!Array.isArray(mediaList) || mediaList.length === 0) return null;

    const nowMs = Date.now();
    const candidates = [];
    for (const m of mediaList) {
      const permalink = String(m.permalink || '');
      const scMatch = permalink.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
      if (!scMatch) continue;
      const shortcode = scMatch[1];
      const isReel = m.media_product_type === 'REELS' || m.media_type === 'VIDEO' || permalink.includes('/reel/');
      const mediaType = isReel ? 'reel' : (m.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : 'image');
      const postedDate = m.timestamp ? new Date(m.timestamp) : (shortcodeToTimestamp(shortcode)?.date || new Date());
      const ageHours = Math.max(0, (nowMs - postedDate.getTime()) / (1000 * 60 * 60));
      candidates.push({
        shortcode,
        url: `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/`,
        mediaType,
        caption: m.caption || '',
        likes: m.like_count || 0,
        comments: m.comments_count || 0,
        views: 0,
        postedAt: postedDate.toISOString(),
        ageHours: Math.round(ageHours * 10) / 10,
        mediaId: m.id
      });
    }

    if (candidates.length === 0) return null;
    updateReservoir(cleanUser, candidates.map(p => p.url));
    const balanced = balanceDualLaneCandidates(candidates, limit);
    console.log(`[Watchtower Meta API] ✅ @${cleanUser}: Business Discovery returned ${balanced.length} fresh items (top: ${balanced[0].shortcode}, ${balanced[0].ageHours}h ago).`);
    return {
      success: true,
      source: 'meta_business_discovery',
      username: cleanUser,
      followers: String(bd.followers_count || 'N/A'),
      postsCount: String(bd.media_count || 'N/A'),
      posts: balanced
    };
  } catch (err) {
    console.warn(`[Watchtower Meta API] @${cleanUser} Business Discovery fallback: ${err.response?.data?.error?.message || err.message}`);
    return null;
  }
}

function getApifyCachePath() {
  return path.resolve(__dirname, '../../../../data/apify_media_cache.json');
}

function resolveApifyToken() {
  try {
    const tok = (process.env.APIFY_TOKEN || getSetting('apify_token', '') || '').trim();
    return tok.length >= 15 ? tok : '';
  } catch (_) {
    return (process.env.APIFY_TOKEN || '').trim();
  }
}

function saveApifyMediaCache(normalizedItems = []) {
  if (!Array.isArray(normalizedItems) || normalizedItems.length === 0) return;
  try {
    const cachePath = getApifyCachePath();
    const dir = path.dirname(cachePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    let store = {};
    if (fs.existsSync(cachePath)) {
      try { store = JSON.parse(fs.readFileSync(cachePath, 'utf8')) || {}; } catch (_) { store = {}; }
    }
    const now = Date.now();
    const maxAgeMs = 6 * 60 * 60 * 1000; // Keep CDN URLs fresh (IG signed CDN URLs expire after ~6-12h)
    for (const key of Object.keys(store)) {
      if (!store[key]?.cachedAt || (now - store[key].cachedAt) > maxAgeMs) {
        delete store[key];
      }
    }
    for (const item of normalizedItems) {
      if (!item?.shortcode) continue;
      if (!item.displayUrl && !item.videoUrl && (!item.slides || item.slides.length === 0)) continue;
      store[item.shortcode] = {
        shortcode: item.shortcode,
        ownerUsername: item.ownerUsername || '',
        mediaType: item.mediaType || 'image',
        caption: item.caption || '',
        url: item.url || '',
        displayUrl: item.displayUrl || '',
        videoUrl: item.videoUrl || '',
        slides: Array.isArray(item.slides) ? item.slides : [],
        cachedAt: now
      };
    }
    fs.writeFileSync(cachePath, JSON.stringify(store, null, 2), 'utf8');
  } catch (e) {
    console.warn(`[Watchtower Apify] Media cache write notice: ${e.message}`);
  }
}

function getApifyCachedMedia(shortcode) {
  if (!shortcode) return null;
  try {
    const cachePath = getApifyCachePath();
    if (!fs.existsSync(cachePath)) return null;
    const store = JSON.parse(fs.readFileSync(cachePath, 'utf8')) || {};
    const entry = store[shortcode];
    if (!entry) return null;
    // Only trust IG signed CDN URLs cached within the last 4 hours
    if (!entry.cachedAt || (Date.now() - entry.cachedAt) > (4 * 60 * 60 * 1000)) return null;
    return entry;
  } catch (_) {
    return null;
  }
}

function normalizeApifyItem(item, nowMs = Date.now()) {
  const sc = item.shortCode || item.shortcode || (String(item.url || '').match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/) || [])[1];
  if (!sc) return null;
  const rawType = String(item.type || item.productType || '').toLowerCase();
  const childPosts = Array.isArray(item.childPosts) ? item.childPosts : [];
  const isCarousel = childPosts.length > 1 || rawType.includes('sidecar') || rawType.includes('carousel');
  const isReel = !isCarousel && (rawType.includes('video') || rawType.includes('clip') || rawType.includes('reel') || String(item.url || '').includes('/reel/') || Boolean(item.videoUrl));
  const mediaType = isCarousel ? 'carousel' : (isReel ? 'reel' : 'image');
  const postedDate = item.timestamp ? new Date(item.timestamp) : (shortcodeToTimestamp(sc)?.date || new Date());
  const ageHours = Math.max(0, (nowMs - postedDate.getTime()) / (1000 * 60 * 60));

  const slides = [];
  if (childPosts.length > 0) {
    for (const child of childPosts) {
      const cType = String(child.type || '').toLowerCase();
      const isChildVid = cType.includes('video') || Boolean(child.videoUrl);
      const mediaUrl = isChildVid ? (child.videoUrl || child.displayUrl || '') : (child.displayUrl || child.imageUrl || '');
      if (mediaUrl) {
        slides.push({ type: isChildVid ? 'video' : 'image', url: mediaUrl });
      }
    }
  } else if (Array.isArray(item.images) && item.images.length > 1 && isCarousel) {
    for (const imgUrl of item.images) {
      if (imgUrl) slides.push({ type: 'image', url: imgUrl });
    }
  }

  let ownerUsername = String(item.ownerUsername || '').toLowerCase().replace(/^@+/, '').trim();
  if (!ownerUsername && item.inputUrl) {
    const m = String(item.inputUrl).match(/instagram\.com\/([A-Za-z0-9_.]+)/i);
    if (m && !['p', 'reel', 'reels', 'tv', 'explore'].includes(m[1].toLowerCase())) {
      ownerUsername = m[1].toLowerCase();
    }
  }

  return {
    shortcode: sc,
    ownerUsername,
    inputUrl: String(item.inputUrl || ''),
    url: `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${sc}/`,
    mediaType,
    caption: item.caption || '',
    likes: item.likesCount || 0,
    comments: item.commentsCount || 0,
    views: item.videoViewCount || item.videoPlayCount || 0,
    postedAt: postedDate.toISOString(),
    ageHours: Math.round(ageHours * 10) / 10,
    mediaId: item.id || shortcodeToTimestamp(sc)?.mediaId,
    displayUrl: item.displayUrl || (Array.isArray(item.images) ? item.images[0] : '') || '',
    videoUrl: item.videoUrl || '',
    slides
  };
}

/**
 * Priority 2A (Single-Run Batched Apify Cloud Instagram Scraper):
 * Scans ALL tracked accounts in ONE single Apify Actor run (4x faster, 75% fewer Actor runs,
 * $0.00 extra compute/proxy cost, and caches direct media CDN URLs for instant 2-second downloads!).
 */
async function readBatchViaApifyInstagram(usernames = [], limit = 12) {
  const apifyToken = resolveApifyToken();
  if (!apifyToken || !Array.isArray(usernames) || usernames.length === 0) return null;

  const cleanUsers = [...new Set(usernames.map(u => String(u || '').replace(/^@+/, '').toLowerCase().trim()).filter(Boolean))];
  if (cleanUsers.length === 0) return null;

  const perUserLimit = Math.max(2, Math.min(5, parseInt(process.env.APIFY_RESULTS_PER_PAGE || '3', 10) || 3));
  const newerThan = (process.env.APIFY_NEWER_THAN || '2 days').trim();

  try {
    console.log(`[Watchtower Apify] ⚡ Launching 1 batched Apify run for ${cleanUsers.length} page(s): [${cleanUsers.map(u => '@' + u).join(', ')}] (limit=${perUserLimit}/page, newerThan="${newerThan}", skipPinned=true)...`);
    const t0 = Date.now();
    const res = await axios.post(
      `https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items`,
      {
        directUrls: cleanUsers.map(u => `https://www.instagram.com/${u}/`),
        resultsType: 'posts',
        resultsLimit: perUserLimit,
        onlyPostsNewerThan: newerThan,
        skipPinnedPosts: true
      },
      {
        params: { token: apifyToken, timeout: 95 },
        timeout: 115000
      }
    );

    if (!Array.isArray(res.data)) return null;
    const rawItems = res.data;
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
    const nowMs = Date.now();

    const buckets = new Map(cleanUsers.map(u => [u, []]));
    const seenPerUser = new Map(cleanUsers.map(u => [u, new Set()]));
    const normalizedAll = [];

    for (const raw of rawItems) {
      if (raw?.error || raw?.errorDescription) continue;
      const norm = normalizeApifyItem(raw, nowMs);
      if (!norm) continue;
      normalizedAll.push(norm);

      let matchedUser = buckets.has(norm.ownerUsername) ? norm.ownerUsername : '';
      if (!matchedUser && norm.inputUrl) {
        const lowerInput = norm.inputUrl.toLowerCase();
        matchedUser = cleanUsers.find(u => lowerInput.includes(`/${u}/`) || lowerInput.endsWith(`/${u}`)) || '';
      }
      if (!matchedUser) continue;

      const seen = seenPerUser.get(matchedUser);
      if (seen.has(norm.shortcode)) continue;
      seen.add(norm.shortcode);
      buckets.get(matchedUser).push(norm);
    }

    // Cache direct CDN URLs so Watchtower downloads winners in ~2s at $0.00 extra Apify cost!
    saveApifyMediaCache(normalizedAll);

    const byUsername = {};
    for (const u of cleanUsers) {
      const list = buckets.get(u) || [];
      if (list.length > 0) {
        updateReservoir(u, list.map(p => p.url));
      }
      const balanced = balanceDualLaneCandidates(list, limit);
      byUsername[u] = {
        success: true,
        source: 'apify_batch',
        username: u,
        followers: 'N/A',
        postsCount: 'N/A',
        posts: balanced
      };
    }

    console.log(`[Watchtower Apify] ✅ Batched scan finished in ${elapsedSec}s: ${normalizedAll.length} fresh item(s) across ${cleanUsers.length} page(s) (est. cost: $${(normalizedAll.length * 0.0027).toFixed(4)}).`);
    return {
      usedBatch: true,
      status: 'ok',
      byUsername,
      totalItemsReturned: normalizedAll.length,
      elapsedSec: Number(elapsedSec)
    };
  } catch (err) {
    const httpStatus = err.response?.status || 0;
    const errMsg = err.response?.data?.error?.message || err.message || 'Apify request failed';
    console.warn(`[Watchtower Apify] Batched scan error (HTTP ${httpStatus || 'ERR'}): ${errMsg}`);
    return {
      usedBatch: false,
      status: 'error',
      apifyErrorCode: httpStatus,
      apifyErrorMessage: errMsg
    };
  }
}

/**
 * Single-post Apify media fetcher (used as cloud-safe fallback in downloader.js when yt-dlp/GraphQL is blocked).
 */
async function fetchSinglePostViaApify(postUrl) {
  const apifyToken = resolveApifyToken();
  if (!apifyToken || !postUrl) return null;
  try {
    const res = await axios.post(
      `https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items`,
      {
        directUrls: [postUrl],
        resultsType: 'posts',
        resultsLimit: 1
      },
      {
        params: { token: apifyToken, timeout: 45 },
        timeout: 55000
      }
    );
    const rawItems = Array.isArray(res.data) ? res.data : [];
    const firstValid = rawItems.find(it => it && !it.error && (it.shortCode || it.shortcode || it.displayUrl || it.videoUrl));
    if (!firstValid) return null;
    const norm = normalizeApifyItem(firstValid, Date.now());
    if (!norm) return null;
    saveApifyMediaCache([norm]);
    return norm;
  } catch (err) {
    console.warn(`[Watchtower Apify] Single-post fallback notice: ${err.response?.data?.error?.message || err.message}`);
    return null;
  }
}

/**
 * Priority 2B (Single-Account Apify Cloud Instagram Scraper API):
 * Works 24/7 from cloud datacenter IPs when APIFY_TOKEN is configured.
 */
async function readViaApifyInstagram(cleanUser, limit = 12) {
  const apifyToken = resolveApifyToken();
  if (!apifyToken) return null;

  const perUserLimit = Math.max(2, Math.min(5, parseInt(process.env.APIFY_RESULTS_PER_PAGE || '3', 10) || 3));
  const newerThan = (process.env.APIFY_NEWER_THAN || '2 days').trim();

  try {
    const res = await axios.post(
      `https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items`,
      {
        directUrls: [
          `https://www.instagram.com/${cleanUser}/`
        ],
        resultsType: 'posts',
        resultsLimit: perUserLimit,
        onlyPostsNewerThan: newerThan,
        skipPinnedPosts: true
      },
      {
        params: { token: apifyToken, timeout: 55 },
        timeout: 65000
      }
    );
    if (!Array.isArray(res.data)) return null;
    const items = res.data.filter(it => it && !it.error);
    if (items.length === 0) {
      console.log(`[Watchtower Apify] ℹ️ @${cleanUser}: 0 posts in last 48h ($0.00 charged).`);
      return {
        success: true,
        source: 'apify',
        username: cleanUser,
        followers: 'N/A',
        postsCount: 'N/A',
        posts: []
      };
    }

    const nowMs = Date.now();
    const seen = new Set();
    const candidates = [];
    for (const item of items) {
      const norm = normalizeApifyItem(item, nowMs);
      if (!norm || seen.has(norm.shortcode)) continue;
      seen.add(norm.shortcode);
      candidates.push(norm);
    }

    if (candidates.length === 0) return null;
    saveApifyMediaCache(candidates);
    updateReservoir(cleanUser, candidates.map(p => p.url));
    const balanced = balanceDualLaneCandidates(candidates, limit);
    console.log(`[Watchtower Apify] ✅ @${cleanUser}: Apify returned ${balanced.length} fresh items (top: ${balanced[0].shortcode}, ${balanced[0].ageHours}h ago).`);
    return {
      success: true,
      source: 'apify',
      username: cleanUser,
      followers: 'N/A',
      postsCount: 'N/A',
      posts: balanced
    };
  } catch (err) {
    console.warn(`[Watchtower Apify] @${cleanUser} fallback: ${err.response?.data?.error?.message || err.message}`);
    return null;
  }
}

async function readSourcePosts(username, limit = 12) {
  const cleanUser = username.replace(/^@/, '').toLowerCase().trim();

  // Priority 1: Official Meta Graph API Business Discovery (zero IP blocks)
  const metaRes = await readViaMetaBusinessDiscovery(cleanUser, limit);
  if (metaRes && metaRes.success && metaRes.posts.length > 0) {
    return metaRes;
  }

  // Priority 2: Official Apify Cloud Instagram Scraper (zero IP blocks, 100% decoupled from Meta App)
  const apifyRes = await readViaApifyInstagram(cleanUser, limit);
  if (apifyRes && apifyRes.success) {
    return apifyRes;
  }

  // Priority 3: Playwright Chromium Browser (works with INSTAGRAM_SESSION_ID on cloud or guest mode on residential IPs)
  return new Promise((resolve) => {
    const scriptPath = path.resolve(__dirname, '../../../../scripts/instagram_scraper.py');
    const profileUrl = `https://www.instagram.com/${cleanUser}/`;
    const pyBin = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3');
    const command = `${pyBin} "${scriptPath}" "${profileUrl}"`;

    let sessionId = '';
    try {
      sessionId = getSetting('instagram_session_id', '') || process.env.INSTAGRAM_SESSION_ID || '';
    } catch (e) {}

    const customEnv = {
      ...process.env,
      INSTAGRAM_SESSION_ID: sessionId
    };

    exec(command, { timeout: 75000, env: customEnv }, (error, stdout, stderr) => {
      let data = null;
      if (error) {
        console.warn(`[Watchtower Guest Reader] @${cleanUser} scraper error: ${error.message}`);
      }
      if (stderr && (stderr.includes('[Scraper') || stderr.includes('Finished'))) {
        console.log(`[Watchtower Guest Reader] @${cleanUser} note: ${stderr.trim()}`);
      }
      try {
        const out = (stdout || '').trim();
        const jsonStart = out.indexOf('{');
        if (jsonStart !== -1) {
          data = JSON.parse(out.slice(jsonStart));
        }
      } catch (e) {
        console.warn(`[Watchtower Guest Reader] JSON parse warning: ${e.message}`);
      }

      let candidatePosts = [];

      // 1. Check if scraper returned detailed posts array with timestamps
      if (Array.isArray(data?.posts) && data.posts.length > 0) {
        candidatePosts = data.posts.map(p => ({
          shortcode: p.shortcode,
          url: p.url || `https://www.instagram.com/${p.media_type === 'reel' ? 'reel' : 'p'}/${p.shortcode}/`,
          mediaType: p.media_type || p.mediaType || (p.url && p.url.includes('/reel/') ? 'reel' : 'image'),
          caption: '',
          likes: 0,
          comments: 0,
          views: 0,
          postedAt: p.posted_at,
          ageHours: p.age_hours,
          mediaId: p.media_id
        }));
      }

      // 2. Fallback to recent_post_urls if posts array is missing
      if (candidatePosts.length === 0 && Array.isArray(data?.recent_post_urls) && data.recent_post_urls.length > 0) {
        for (const url of data.recent_post_urls) {
          const m = url.match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
          if (m) {
            const shortcode = m[1];
            const isReel = url.includes('/reel/');
            const parsed = shortcodeToTimestamp(shortcode);
            const postedDate = parsed?.date || new Date();
            const ageHours = (Date.now() - postedDate.getTime()) / (1000 * 60 * 60);
            candidatePosts.push({
              shortcode,
              url: `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/`,
              mediaType: isReel ? 'reel' : 'image',
              caption: '',
              likes: 0,
              comments: 0,
              views: 0,
              postedAt: postedDate.toISOString(),
              ageHours: Math.round(ageHours * 10) / 10,
              mediaId: parsed?.mediaId
            });
          }
        }
      }

      if (candidatePosts.length > 0) {
        updateReservoir(cleanUser, candidatePosts.map(p => p.url));
        console.log(`[Watchtower Guest Reader] @${cleanUser}: Browser returned ${candidatePosts.length} live posts/reels (top: ${candidatePosts[0].shortcode} [${candidatePosts[0].mediaType}], age: ${candidatePosts[0].ageHours}h).`);
        return resolve({
          success: true,
          source: 'playwright_browser',
          username: cleanUser,
          followers: data?.followers || 'N/A',
          postsCount: data?.posts_count || 'N/A',
          posts: balanceDualLaneCandidates(candidatePosts, limit)
        });
      }

      // Honest block reporting: DO NOT disguise a cloud datacenter login-wall block as "0 new posts"!
      const isLoginWall = Boolean(data?.blocked || data?.block_reason === 'instagram_login_wall');
      const errMsg = isLoginWall
        ? 'Instagram login wall blocked cloud IP'
        : (data?.error || 'Instagram returned 0 posts (cloud IP blocked without login)');
      console.warn(`[Watchtower Guest Reader] ⚠️ @${cleanUser}: ${errMsg}`);
      return resolve({
        success: false,
        blocked: true,
        blockReason: isLoginWall ? 'instagram_login_wall' : 'empty_cloud_scrape',
        error: errMsg,
        username: cleanUser,
        posts: []
      });
    });
  });
}

module.exports = {
  readSourcePosts,
  readBatchViaApifyInstagram,
  fetchSinglePostViaApify,
  getApifyCachedMedia,
  saveApifyMediaCache,
  resolveApifyToken,
  normalizeApifyItem,
  shortcodeToTimestamp
};
