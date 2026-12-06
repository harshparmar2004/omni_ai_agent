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

/**
 * Priority 2 (Apify Cloud Instagram Scraper API):
 * Works 24/7 from cloud datacenter IPs when APIFY_TOKEN is configured.
 */
async function readViaApifyInstagram(cleanUser, limit = 12) {
  let apifyToken = '';
  try {
    apifyToken = (process.env.APIFY_TOKEN || getSetting('apify_token', '') || '').trim();
  } catch (_) {}
  if (!apifyToken || apifyToken.length < 15) return null;

  try {
    // Free-tier optimized query:
    // - Main profile URL returns BOTH Posts/Carousels and Reels in one request
    // - skipPinnedPosts + onlyPostsNewerThan('2 days') ensures we NEVER pay for old/pinned posts
    // - resultsLimit: 3 caps max cost at ~$2.00-$3.80/mo (comfortably under Apify's $5/mo free credit!)
    const res = await axios.post(
      `https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items`,
      {
        directUrls: [
          `https://www.instagram.com/${cleanUser}/`
        ],
        resultsType: 'posts',
        resultsLimit: 3,
        onlyPostsNewerThan: '2 days',
        skipPinnedPosts: true
      },
      {
        params: { token: apifyToken, timeout: 55 },
        timeout: 65000
      }
    );
    if (!Array.isArray(res.data)) return null;
    const items = res.data;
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
      const sc = item.shortCode || item.shortcode || (String(item.url || '').match(/\/(?:p|reel|tv)\/([A-Za-z0-9_-]+)/) || [])[1];
      if (!sc || seen.has(sc)) continue;
      seen.add(sc);
      const rawType = String(item.type || item.productType || '').toLowerCase();
      const isReel = rawType.includes('video') || rawType.includes('clip') || rawType.includes('reel') || String(item.url || '').includes('/reel/');
      const mediaType = isReel ? 'reel' : (rawType.includes('sidecar') || rawType.includes('carousel') ? 'carousel' : 'image');
      const postedDate = item.timestamp ? new Date(item.timestamp) : (shortcodeToTimestamp(sc)?.date || new Date());
      const ageHours = Math.max(0, (nowMs - postedDate.getTime()) / (1000 * 60 * 60));
      candidates.push({
        shortcode: sc,
        url: `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${sc}/`,
        mediaType,
        caption: item.caption || '',
        likes: item.likesCount || 0,
        comments: item.commentsCount || 0,
        views: item.videoViewCount || 0,
        postedAt: postedDate.toISOString(),
        ageHours: Math.round(ageHours * 10) / 10,
        mediaId: item.id || shortcodeToTimestamp(sc)?.mediaId
      });
    }

    if (candidates.length === 0) return null;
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
  shortcodeToTimestamp
};
