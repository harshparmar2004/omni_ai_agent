const axios = require('axios');
const {
  getPages,
  listDiscoveredPosts,
  updateDiscoveredPost,
  getPublishedCountToday,
  getPostsCountInWindow,
  getSetting,
  getDb
} = require('../../database');
const { enqueueJob } = require('../../core/jobQueue');
const notifier = require('../../core/notifier');
const { shortcodeToTimestamp } = require('./sourceReaders/guestReader');
const { getGraphBase } = require('../../core/tokenManager');

/**
 * Queries Instagram Graph API for a page's exact live last-24h Post vs. Reel counts
 * (includes both Watchtower auto-posts and manual Telegram posts, surviving cache resets).
 */
async function fetchLive24hFormatCounts(page) {
  const fallback = { liveChecked: false, total24h: 0, posts24h: 0, reels24h: 0 };
  const token = String(page?.access_token || '').trim();
  const igUserId = String(page?.ig_user_id || '').trim();
  if (!token || token.length < 30 || !igUserId || igUserId.includes('PENDING')) {
    return fallback;
  }
  try {
    const baseUrl = getGraphBase(token);
    const res = await axios.get(`${baseUrl}/${igUserId}/media`, {
      params: {
        fields: 'id,media_type,media_product_type,timestamp',
        limit: 30,
        access_token: token
      },
      timeout: 8000
    });
    const cutoffMs = Date.now() - (24 * 60 * 60 * 1000);
    const recent = (res.data?.data || []).filter(item => {
      const ts = item.timestamp ? new Date(item.timestamp).getTime() : 0;
      return ts >= cutoffMs;
    });
    let posts24h = 0;
    let reels24h = 0;
    for (const item of recent) {
      const isReel = item.media_product_type === 'REELS' || item.media_type === 'VIDEO';
      if (isReel) reels24h++;
      else posts24h++;
    }
    return {
      liveChecked: true,
      total24h: posts24h + reels24h,
      posts24h,
      reels24h
    };
  } catch (e) {
    console.warn(`[Watchtower Selector] Live 24h IG count fallback for ${page?.handle}: ${e.message}`);
    return fallback;
  }
}

/**
 * Per-Account Latest-5 Dual-Lane Selector:
 * 1. For each tracked source account, inspects its latest 5 unposted Posts/Carousels AND latest 5 unposted Reels.
 * 2. Keeps Posts and Reels in separate lanes so Carousels never starve Reels (and vice versa).
 * 3. Interleaves both lanes starting with whichever format is currently behind in the live 24h IG count,
 *    while rotating across source accounts so every tracked page's new drops get mirrored promptly.
 */
function selectDualLaneLatestWinners(scoredCandidates, allowedCount, liveCounts = { posts24h: 0, reels24h: 0 }, maxPerAccountPerFormat = 5) {
  const byAccountPosts = new Map();
  const byAccountReels = new Map();

  for (const cand of scoredCandidates) {
    const inferredType = String(cand.media_type || (String(cand.url || '').includes('/reel/') ? 'reel' : 'image')).toLowerCase();
    const isReel = inferredType === 'reel' || inferredType === 'video';
    const acct = String(cand.source_username || 'unknown').toLowerCase();
    const bucketMap = isReel ? byAccountReels : byAccountPosts;
    if (!bucketMap.has(acct)) bucketMap.set(acct, []);
    bucketMap.get(acct).push({ ...cand, media_type: inferredType, isReel });
  }

  // Keep only each account's latest 5 per format, sorted newest-first
  const buildRoundRobinLane = (bucketMap) => {
    const queues = [];
    for (const [, list] of bucketMap.entries()) {
      list.sort((a, b) => b.postTimeMs - a.postTimeMs);
      queues.push(list.slice(0, maxPerAccountPerFormat));
    }
    // Sort accounts by their newest item's timestamp so the freshest breaking drop goes first
    queues.sort((a, b) => (b[0]?.postTimeMs || 0) - (a[0]?.postTimeMs || 0));

    const merged = [];
    for (let rank = 0; rank < maxPerAccountPerFormat; rank++) {
      const roundItems = [];
      for (const q of queues) {
        if (q[rank]) roundItems.push(q[rank]);
      }
      roundItems.sort((a, b) => b.postTimeMs - a.postTimeMs);
      merged.push(...roundItems);
    }
    return merged;
  };

  const postLane = buildRoundRobinLane(byAccountPosts);
  const reelLane = buildRoundRobinLane(byAccountReels);

  const winners = [];
  const pickedIds = new Set();
  const usedCreators = new Set();

  const pickNextFromLane = (lane, preferNewCreator = true) => {
    if (preferNewCreator) {
      const freshCreator = lane.find(c => !pickedIds.has(c.id) && !usedCreators.has(String(c.source_username || '').toLowerCase()));
      if (freshCreator) return freshCreator;
    }
    return lane.find(c => !pickedIds.has(c.id)) || null;
  };

  // Start with whichever format is behind in the last 24 hours (guarantees Reels & Posts stay balanced!)
  let nextLaneIsReel = (liveCounts.reels24h || 0) <= (liveCounts.posts24h || 0);

  while (winners.length < allowedCount) {
    const primaryLane = nextLaneIsReel ? reelLane : postLane;
    const secondaryLane = nextLaneIsReel ? postLane : reelLane;

    let chosen = pickNextFromLane(primaryLane, true) || pickNextFromLane(secondaryLane, true);
    if (!chosen) break;

    chosen.selection_tier = chosen.isFresh ? 'fresh' : 'reservoir_fallback';
    winners.push(chosen);
    pickedIds.add(chosen.id);
    const creator = String(chosen.source_username || '').toLowerCase();
    if (creator) usedCreators.add(creator);

    nextLaneIsReel = !nextLaneIsReel;
  }

  return {
    winners,
    selectedPosts: winners.filter(w => !w.isReel).length,
    selectedReels: winners.filter(w => w.isReel).length,
    availableLatestPosts: postLane.length,
    availableLatestReels: reelLane.length
  };
}

/**
 * OmniStudio v7 — Watchtower Content Selector & Peak Traffic Windows Engine
 * Evaluates candidate discoveries per page using engagement and freshness metrics,
 * and paces publishing into high-traffic Instagram audience windows:
 * - Morning:  08:00 - 11:00 (Target: 3 reels)
 * - Evening:  17:00 - 21:00 (Target: 5 reels)
 * - Midnight: 23:00 - 01:00 (Target: 4 reels)
 */

function getZonedTime(timezone = 'Asia/Kolkata') {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
    const parts = formatter.formatToParts(new Date());
    const map = {};
    for (const p of parts) {
      if (p.type !== 'literal') map[p.type] = p.value;
    }
    const hour = parseInt(map.hour, 10);
    const minute = parseInt(map.minute, 10);
    const year = parseInt(map.year, 10);
    const month = parseInt(map.month, 10) - 1;
    const day = parseInt(map.day, 10);
    return { hour, minute, timeDecimal: hour + (minute / 60), year, month, day, dateStr: `${map.year}-${map.month}-${map.day}` };
  } catch (e) {
    const d = new Date();
    const h = d.getHours();
    const m = d.getMinutes();
    return { hour: h, minute: m, timeDecimal: h + (m / 60), year: d.getFullYear(), month: d.getMonth(), day: d.getDate(), dateStr: d.toISOString().split('T')[0] };
  }
}

function getPeakWindowStatus(customTimezone = null) {
  const enabled = getSetting('peak_windows_enabled', 'true') === 'true';
  const timezone = customTimezone || getSetting('peak_timezone', 'Asia/Kolkata');
  const z = getZonedTime(timezone);
  const t = z.timeDecimal;

  // Peak window definitions: Morning (08:30 - 11:30 IST), Lunch (12:30 - 16:30 IST), Evening (17:00 - 21:30 IST)
  // Night blackout: 21:30 PM to 08:30 AM IST (ZERO POSTING to prevent bot flags)
  const windows = [
    {
      id: 'morning',
      name: 'Morning Audience Wave',
      rangeStr: '08:30 – 11:30 IST',
      startHour: 8.5,
      endHour: 11.5,
      target: 2
    },
    {
      id: 'lunch',
      name: 'Lunchtime & Afternoon Surge',
      rangeStr: '12:30 – 16:30 IST',
      startHour: 12.5,
      endHour: 16.5,
      target: 2
    },
    {
      id: 'evening',
      name: 'Evening Prime-Time Viral Peak',
      rangeStr: '17:00 – 21:30 IST',
      startHour: 17.0,
      endHour: 21.5,
      target: 3
    }
  ];

  let activeWindow = null;
  const isNightBlackout = (t >= 21.5 || t < 8.5);

  if (t >= 8.5 && t < 11.5) {
    activeWindow = windows[0];
  } else if (t >= 12.5 && t < 16.5) {
    activeWindow = windows[1];
  } else if (t >= 17.0 && t < 21.5) {
    activeWindow = windows[2];
  }

  let nextWindow = null;
  if (!activeWindow) {
    if (t < 8.5) nextWindow = { ...windows[0], countdown: 'Starts at 08:30 AM IST' };
    else if (t < 12.5) nextWindow = { ...windows[1], countdown: 'Starts at 12:30 PM IST' };
    else if (t < 17.0) nextWindow = { ...windows[2], countdown: 'Starts at 05:00 PM IST' };
    else nextWindow = { ...windows[0], countdown: 'Starts at 08:30 AM IST tomorrow' };
  }

  let windowStartIso = null;
  if (activeWindow) {
    const startH = Math.floor(activeWindow.startHour);
    const startM = Math.round((activeWindow.startHour - startH) * 60);
    // In IST (UTC + 5:30), offset is +330 minutes
    const offsetMs = 330 * 60 * 1000;
    const istMidnightUtc = Date.UTC(z.year, z.month, z.day, 0, 0, 0) - offsetMs;
    const windowStartMs = istMidnightUtc + (startH * 60 + startM) * 60 * 1000;
    windowStartIso = new Date(windowStartMs).toISOString();
  }

  return {
    enabled,
    timezone,
    currentTime: `${String(z.hour).padStart(2, '0')}:${String(z.minute).padStart(2, '0')} (${timezone})`,
    activeWindow,
    nextWindow,
    windowStartIso,
    isNightBlackout,
    is247Mode: enabled && getSetting('watchtower_247_mode', 'true') === 'true',
    dailyTargetTotal: 7
  };
}

async function evaluateAndSelectPosts(options = {}) {
  let activePages = getPages({ isActiveOnly: true });
  if (options.pageId) {
    activePages = activePages.filter(p => p.id === options.pageId || p.page_id === options.pageId);
  }

  const results = [];
  const windowStatus = getPeakWindowStatus();
  const is247 = options.is247Mode !== undefined ? options.is247Mode : (getSetting('watchtower_247_mode', 'true') === 'true');
  const isForced = !!options.force;

  console.log(`[Watchtower Selector] ⏱️ Peak Windows Active: ${windowStatus.activeWindow ? windowStatus.activeWindow.name : 'None (Outside Peak Windows)'} | 24/7 Mode: ${is247 ? 'ON' : 'OFF'} | Time: ${windowStatus.currentTime}`);

  for (const page of activePages) {
    // 1. Check remaining daily quota using BOTH SQLite DB AND live Instagram Graph API 24h Post/Reel counts
    const dbTodayCount = getPublishedCountToday(page.id);
    const liveCounts = page.post_mode === 'auto'
      ? await fetchLive24hFormatCounts(page)
      : { liveChecked: false, total24h: 0, posts24h: 0, reels24h: 0 };
    const todayCount = Math.max(dbTodayCount, liveCounts.total24h);
    const dailyQuota = page.daily_quota || 12;
    const dailyQuotaRemaining = Math.max(0, dailyQuota - todayCount);

    if (liveCounts.liveChecked) {
      console.log(`[Watchtower Selector] 📊 Live 24h on ${page.handle}: ${liveCounts.posts24h} Post(s) | ${liveCounts.reels24h} Reel(s) (${todayCount}/${dailyQuota} daily cap)`);
    }

    if (dailyQuotaRemaining === 0 && !isForced) {
      console.log(`[Watchtower Selector] ℹ️ Page ${page.handle} reached daily quota (${todayCount}/${dailyQuota}).`);
      continue;
    }

    // 2. Determine allowed post count for this cycle
    let allowedCount = page.posts_per_cycle || 1;

    // Strict Night Blackout Enforcement (if NOT 24/7 mode and NOT forced)
    if (!is247 && !isForced) {
      if (windowStatus.isNightBlackout && !options.allowNight) {
        console.log(`[Watchtower Selector] 🌙 Indian Night Blackout Active (${windowStatus.currentTime}). Zero posting overnight to prevent Instagram bot flags. Staging reels for morning peak.`);
        continue;
      }

      if (windowStatus.enabled) {
        if (windowStatus.activeWindow) {
          // Scale peak window target proportionally to page.daily_quota (supports both 7/day and 20-24/day high-volume pages!)
          const windowShareMap = { morning: 0.25, lunch: 0.30, evening: 0.45 };
          const share = windowShareMap[windowStatus.activeWindow.id] || 0.35;
          const scaledWindowTarget = dailyQuota <= 7
            ? windowStatus.activeWindow.target
            : Math.max(windowStatus.activeWindow.target, Math.ceil(dailyQuota * share));

          const countInWindow = getPostsCountInWindow(page.id, windowStatus.windowStartIso);
          const windowRemaining = Math.max(0, scaledWindowTarget - countInWindow);

          console.log(`[Watchtower Selector] 🚀 Window [${windowStatus.activeWindow.name}]: ${countInWindow}/${scaledWindowTarget} posted so far (daily quota ${todayCount}/${dailyQuota}).`);

          if (windowRemaining === 0) {
            console.log(`[Watchtower Selector] ℹ️ Page ${page.handle} reached window target for ${windowStatus.activeWindow.name}.`);
            continue;
          }

          allowedCount = Math.min(allowedCount, windowRemaining, dailyQuotaRemaining);
        } else {
          console.log(`[Watchtower Selector] ⏳ Outside peak windows (${windowStatus.currentTime}). Staging candidate posts/reels in reservoir for ${windowStatus.nextWindow?.name || 'next window'}.`);
          continue;
        }
      }
    } else {
      allowedCount = Math.max(1, Math.min(allowedCount, dailyQuotaRemaining || 1));
    }

    // 3. Fetch candidate discoveries mapped to this page's sources (BOTH Posts/Carousels AND Reels!)
    let rawCandidates = listDiscoveredPosts({
      pageId: page.id
    }).filter(c => c.status === 'new' || c.status === 'reservoir_buffer');

    if (options.sourceId) {
      rawCandidates = rawCandidates.filter(c => c.source_account_id === options.sourceId);
    }

    // Strict Deduplication: Fetch all shortcodes that have already been queued or published for this page
    const existingShortcodes = new Set();
    try {
      const rows = getDb().prepare("SELECT shortcode FROM publish_jobs WHERE page_id = ? AND status != 'failed'").all(page.id);
      for (const r of rows) existingShortcodes.add(r.shortcode);
    } catch (e) {}

    const now = Date.now();
    const MAX_RESERVOIR_AGE_HOURS = 336; // 14 days backlog buffer for high-scoring evergreen reels

    // Filter valid, unposted content (reels, images, carousels) within 14 days
    const validCandidates = rawCandidates.filter(c => {
      if (existingShortcodes.has(c.shortcode)) return false;

      const parsed = shortcodeToTimestamp(c.shortcode);
      const postDate = parsed?.date || (c.posted_at ? new Date(c.posted_at) : new Date());
      const ageHours = (now - postDate.getTime()) / (1000 * 60 * 60);
      if (ageHours > MAX_RESERVOIR_AGE_HOURS) {
        try { updateDiscoveredPost(c.id, { status: 'stale_rejected' }); } catch (e) {}
        return false;
      }
      return true;
    });

    if (validCandidates.length === 0) {
      console.log(`[Watchtower Selector] ℹ️ Page ${page.handle} has no valid candidate posts/reels in feed or reservoir.`);
      continue;
    }

    // 4. Divide into 2 Tiers:
    // Tier 1: Fresh Viral Candidates (< 24 hours old)
    // Tier 2: Evergreen Fallback Reservoir (24h - 14d backlog buffer)
    const scoredCandidates = validCandidates.map(c => {
      const parsed = shortcodeToTimestamp(c.shortcode);
      const postDate = parsed?.date || (c.posted_at ? new Date(c.posted_at) : new Date());
      const postTimeMs = postDate.getTime();
      const ageHours = Math.max(0, (now - postTimeMs) / (1000 * 60 * 60));

      let freshnessMultiplier = 1.0;
      if (ageHours > 72) freshnessMultiplier = 0.35;
      else if (ageHours > 24) freshnessMultiplier = 0.55;
      else if (ageHours > 12) freshnessMultiplier = 0.75;
      else if (ageHours > 6) freshnessMultiplier = 0.9;

      const rawEngagement = (c.like_count || 0) + ((c.comment_count || 0) * 2);
      const compositeScore = Math.round((1000000 + (postTimeMs / 1000000) + rawEngagement) * freshnessMultiplier);

      return {
        ...c,
        postDate,
        postTimeMs,
        ageHours: Math.round(ageHours * 10) / 10,
        compositeScore,
        isFresh: ageHours <= 24
      };
    });

    // 5. Per-Account Latest-5 Dual-Lane Selection (Tracks Posts & Reels separately per account and balances both!)
    const laneSelection = selectDualLaneLatestWinners(scoredCandidates, allowedCount, liveCounts, 5);
    const winners = laneSelection.winners;

    if (winners.length === 0) continue;

    console.log(
      `[Watchtower Selector] 🎯 Finalized ${winners.length} winner(s) for ${page.handle}: ` +
      `${laneSelection.selectedPosts} Post(s) + ${laneSelection.selectedReels} Reel(s) ` +
      `(Latest-5 unposted pool: ${laneSelection.availableLatestPosts} Posts, ${laneSelection.availableLatestReels} Reels)`
    );

    const adminChatId = getSetting('telegram_chat_id') || process.env.TELEGRAM_CHAT_ID || '5443723531';
    let enqueued = 0;
    let reviewCount = 0;

    for (const post of winners) {
      if (page.post_mode === 'auto') {
        try {
          const inferredMediaType = post.media_type || (String(post.url || '').includes('/reel/') ? 'reel' : 'image');
          await enqueueJob({
            agent: 'watchtower',
            pageId: page.id,
            discoveredPostId: post.id,
            shortcode: post.shortcode,
            sourceUrl: post.url,
            mediaType: inferredMediaType,
            caption: '',
            status: 'queued',
            telegramChatId: adminChatId
          });

          updateDiscoveredPost(post.id, {
            status: 'selected',
            score: post.compositeScore
          });

          enqueued++;
        } catch (e) {
          console.error(`[Watchtower Selector] Enqueue error: ${e.message}`);
        }
      } else {
        updateDiscoveredPost(post.id, {
          status: 'pending_review',
          score: post.compositeScore
        });
        reviewCount++;
      }
    }

    results.push({
      pageId: page.id,
      handle: page.handle,
      mode: page.post_mode,
      evaluated: scoredCandidates.length,
      enqueued,
      reviewCount,
      liveCounts,
      selectedPosts: laneSelection.selectedPosts,
      selectedReels: laneSelection.selectedReels,
      winners
    });
  }

  return results;
}

module.exports = {
  evaluateAndSelectPosts,
  getPeakWindowStatus,
  fetchLive24hFormatCounts,
  selectDualLaneLatestWinners
};
