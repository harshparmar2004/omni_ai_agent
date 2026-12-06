#!/usr/bin/env node

/**
 * OmniStudio v7 — Standalone Scheduled Cron Runner for GitHub Actions
 * Runs one complete surveillance, selection, and publishing cycle,
 * then safely closes tunnels, flushes database, and exits cleanly.
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');

const isDryRun = process.argv.includes('--dry-run');

function findOpenPort(startPort) {
  return new Promise((resolve) => {
    const s = http.createServer();
    s.listen(startPort, '0.0.0.0', () => {
      s.close(() => resolve(startPort));
    });
    s.on('error', () => {
      resolve(findOpenPort(startPort + 1));
    });
  });
}

// Auto-ensure ffmpeg is available from bundled ffmpeg-static
try {
  const ffmpegStatic = require('ffmpeg-static');
  if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
    const ffmpegDir = path.dirname(ffmpegStatic);
    process.env.PATH = `${ffmpegDir}${path.delimiter}${process.env.PATH}`;
  }
} catch (e) {}

async function main() {
  console.log('======================================================');
  console.log('🛰️ OmniStudio v7 — Scheduled GitHub Actions Cron Runner');
  console.log(`⏱️ Timestamp: ${new Date().toISOString()}`);
  console.log(`Mode: ${isDryRun ? 'DRY-RUN (Simulated)' : 'PRODUCTION'}`);
  console.log('======================================================\n');

  // 1. Initialize SQLite Database
  const { getDb, getPages, listPublishJobs, getSetting, setSetting, getPublishJobById } = require('../src/database');
  const db = getDb();
  console.log('✅ SQLite Database connected.');

  // 1b. Remote Vault Sync (Optional: pull pages from Render/Railway if running as secondary runner)
  const vaultSyncUrl = process.env.OMNI_VAULT_SYNC_URL;
  const masterKey = process.env.OMNI_MASTER_KEY;
  if (vaultSyncUrl && masterKey) {
    try {
      console.log(`🔑 Fetching active pages dynamically from central vault: ${vaultSyncUrl}...`);
      const axios = require('axios');
      const { importVault } = require('../src/core/tokenVault');
      const vaultRes = await axios.get(vaultSyncUrl, {
        headers: { 'x-master-key': masterKey },
        timeout: 10000
      });
      if (vaultRes.data && vaultRes.data.pages) {
        const importRes = importVault(vaultRes.data);
        console.log(`✓ Vault synced dynamically: ${importRes.created} created, ${importRes.updated} updated.`);
      }
    } catch (vErr) {
      console.warn(`[Vault Sync Warning]: ${vErr.message}`);
    }
  }

  // Ensure initial default pages exist only if DB is completely empty
  const { createPage, updatePage, createSourceAccount, getSourceAccounts, updateSourceAccount, getPageById } = require('../src/database');
  let pages = getPages({ isActiveOnly: true });

  // Active fallback tokens (mirrors scripts/repost_single.js so cloud runners never stall if a GitHub Secret is unset)
  const FALLBACK_CULT_TOKEN = 'IGAAYJvfGkRZCRBZAFpza2tBLUtNSHNIR0pyQXRzcU45dlJ0QWZAhTUR2bzFOTkZAXNm9qTFVfLUZA3b1FsdWRXRlUzbmNlMGhQcUEydkFGVWIwdzlIcFN3cXhwUWt1M1FsTFRWOFIzeXBvV296UTZAMMkh4OWc1eWJKUnVPRlR2MzBPdwZDZD';

  if (pages.length === 0) {
    console.log('📄 No pages found in database. Initializing default baseline channels...');
    const defaultPages = [
      { slug: 'gta6', name: 'GTA 6 Updates 007', handle: '@gta6_updates_007', ig_user_id: process.env.IG_USER_ID || '29662149860039587', access_token: process.env.META_ACCESS_TOKEN || '', default_hashtags: '#gta6 #gtavi #rockstargames #vicecity #gta6leaks', post_mode: 'review', daily_quota: 7, posts_per_cycle: 1, min_spacing_minutes: 90 },
      { slug: 'movies', name: 'Movie Recommendations', handle: '@movie_series_365', ig_user_id: process.env.MOVIE_IG_USER_ID || '29048404444808513', access_token: process.env.MOVIE_META_ACCESS_TOKEN || '', default_hashtags: '#movies #movierecommendations #filmtok #cinema #mustwatch #365movies', post_mode: 'review', daily_quota: 7, posts_per_cycle: 1, min_spacing_minutes: 90 },
      { slug: 'clubbing', name: 'Clubbing Cult', handle: '@clubbingcult', ig_user_id: process.env.CLUBBING_IG_USER_ID || '29109331262052643', access_token: process.env.CLUBBING_CULT_META_ACCESS_TOKEN || process.env.CLUBBING_META_ACCESS_TOKEN || '', default_hashtags: '#clubbing #party #houseparty #concert #rave #techno #edm #nightlife #festivals #clubbingcult', post_mode: 'review', daily_quota: 7, posts_per_cycle: 1, min_spacing_minutes: 90 },
      { slug: 'cult_information', name: 'Cult Information', handle: '@cult_information', ig_user_id: process.env.CULT_INFO_IG_USER_ID || '17841462998491309', access_token: process.env.CULT_INFO_META_ACCESS_TOKEN || process.env.CULT_INFORMATION_META_ACCESS_TOKEN || FALLBACK_CULT_TOKEN, default_hashtags: '#cultinformation #ai #tech #breakdown #videoessay', post_mode: 'auto', daily_quota: 24, posts_per_cycle: 4, min_spacing_minutes: 10 }
    ];

    for (const p of defaultPages) {
      createPage({
        ...p,
        attribution_enabled: 0,
        watermark_enabled: 0,
        is_active: 1
      });
    }
    pages = getPages({ isActiveOnly: true });
  }

  // Organic Anti-Spam Pacing (Protects Explore/Reels reach from aggregator throttling):
  // - 1 post per cycle (never burst 4 posts back-to-back)
  // - 180-minute (3-hour) minimum live spacing between posts
  // - Safe daily cap: 4/day (2 Carousels + 2 Reels, overrideable via WATCHTOWER_DAILY_QUOTA)
  // - Night blackout ON (21:30–08:30 IST zero overnight posting; manual /track force still works anytime)
  const SAFE_DAILY_QUOTA = Math.max(2, Math.min(12, parseInt(process.env.WATCHTOWER_DAILY_QUOTA || '4', 10) || 4));
  const SAFE_MIN_SPACING_MINS = Math.max(60, parseInt(process.env.WATCHTOWER_MIN_SPACING_MINUTES || '180', 10) || 180);
  const CULT_AUTONOMOUS_SOURCES = ['technology', 'evolving.ai', 'artificialintelligenceee', 'theaifocus'];
  const LEGACY_CULT_SOURCES = new Set(['veritasium', 'mkbhd', 'wired', 'techinsider']);

  // Ready-to-Plug Flagship Page Support:
  // Once FLAGSHIP_META_ACCESS_TOKEN + FLAGSHIP_IG_USER_ID are set in GitHub Secrets, automatically
  // promotes the new clean flagship page to AUTO production mode and switches @cult_information to REVIEW (Test Sandbox)!
  const flagshipToken = (process.env.FLAGSHIP_META_ACCESS_TOKEN || '').trim();
  const flagshipIgId = (process.env.FLAGSHIP_IG_USER_ID || '').trim();
  const flagshipHandleRaw = (process.env.FLAGSHIP_HANDLE || '').trim();
  const flagshipName = (process.env.FLAGSHIP_NAME || '').trim();
  const hasFlagshipPage = flagshipToken.length > 30 && flagshipIgId.length >= 6 && !flagshipIgId.includes('PENDING');

  let activeAutoPage = null;
  const cultPage = pages.find(p => p.slug === 'cult_information' || (p.handle || '').includes('cult_information'));
  if (cultPage) {
    const rawEnvToken = (process.env.CULT_INFO_META_ACCESS_TOKEN || process.env.CULT_INFORMATION_META_ACCESS_TOKEN || '').trim();
    const existingDbToken = (cultPage.access_token || '').trim();
    const cultToken = (rawEnvToken.length > 30 ? rawEnvToken : '') || (existingDbToken.length > 30 ? existingDbToken : '') || FALLBACK_CULT_TOKEN;
    updatePage(cultPage.id, {
      ig_user_id: process.env.CULT_INFO_IG_USER_ID || process.env.CULT_INFORMATION_IG_USER_ID || cultPage.ig_user_id || '17841462998491309',
      post_mode: hasFlagshipPage ? 'review' : 'auto',
      daily_quota: SAFE_DAILY_QUOTA,
      posts_per_cycle: 1,
      min_spacing_minutes: SAFE_MIN_SPACING_MINS,
      access_token: cultToken
    });
    if (!hasFlagshipPage) activeAutoPage = cultPage;
  }

  if (hasFlagshipPage) {
    const cleanHandle = flagshipHandleRaw ? (flagshipHandleRaw.startsWith('@') ? flagshipHandleRaw : `@${flagshipHandleRaw}`) : '@cult_flagship';
    const cleanSlug = cleanHandle.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase() || 'flagship_ai';
    let fp = pages.find(p => p.ig_user_id === flagshipIgId || p.slug === cleanSlug || p.handle === cleanHandle);
    if (!fp) {
      createPage({
        slug: cleanSlug,
        name: flagshipName || cleanHandle.replace(/^@/, ''),
        handle: cleanHandle,
        ig_user_id: flagshipIgId,
        access_token: flagshipToken,
        default_hashtags: `#${cleanSlug} #tech #ai #knowledge #history`,
        template_preset: 'video_essay',
        brand_theme: 'electric_lime',
        post_mode: 'auto',
        daily_quota: SAFE_DAILY_QUOTA,
        posts_per_cycle: 1,
        min_spacing_minutes: SAFE_MIN_SPACING_MINS,
        attribution_enabled: 0,
        watermark_enabled: 0,
        is_active: 1
      });
      pages = getPages({ isActiveOnly: true });
      fp = pages.find(p => p.ig_user_id === flagshipIgId || p.slug === cleanSlug);
    } else {
      updatePage(fp.id, {
        name: flagshipName || fp.name,
        handle: cleanHandle,
        ig_user_id: flagshipIgId,
        access_token: flagshipToken,
        template_preset: 'video_essay',
        brand_theme: 'electric_lime',
        post_mode: 'auto',
        daily_quota: SAFE_DAILY_QUOTA,
        posts_per_cycle: 1,
        min_spacing_minutes: SAFE_MIN_SPACING_MINS,
        is_active: 1
      });
    }
    activeAutoPage = fp;
    console.log(`🌟 [Flagship Production Mode] Armed ${cleanHandle} as primary AUTO page; @cult_information shifted to REVIEW (Test Sandbox).`);
  }

  if (activeAutoPage) {
    const existingSources = getSourceAccounts({ pageId: activeAutoPage.id });
    for (const src of existingSources) {
      const uname = String(src.username || '').toLowerCase().replace(/^@+/, '');
      if (LEGACY_CULT_SOURCES.has(uname) && src.is_active) {
        try { updateSourceAccount(src.id, { is_active: 0 }); } catch (_) {}
      }
    }
    for (const targetUser of CULT_AUTONOMOUS_SOURCES) {
      const found = existingSources.find(s => String(s.username || '').toLowerCase().replace(/^@+/, '') === targetUser);
      if (found) {
        if (!found.is_active) {
          try { updateSourceAccount(found.id, { is_active: 1 }); } catch (_) {}
        }
      } else {
        try {
          createSourceAccount({ username: targetUser, page_id: activeAutoPage.id, is_active: 1 });
        } catch (_) {}
      }
    }
    // Enable safe human-paced Watchtower (Peak IST windows + Night Blackout ON, zero 24/7 bot bursts)
    setSetting('watchtower_paused', '0');
    setSetting('peak_windows_enabled', 'true');
    setSetting('watchtower_247_mode', 'false');
    pages = getPages({ isActiveOnly: true });
    console.log(`🛡️ [Organic Anti-Spam Auto-Pilot] Armed for ${activeAutoPage.handle}: quota=${SAFE_DAILY_QUOTA}/day, 1/cycle, ${SAFE_MIN_SPACING_MINS}m spacing, night-blackout=ON, sources=[${CULT_AUTONOMOUS_SOURCES.map(u => '@' + u).join(', ')}]`);
  }

  // Safe housekeeping: Expire stale queued jobs (>12h old) and stale discoveries (>24h old)
  try {
    const expiredJobs = db.prepare("UPDATE publish_jobs SET status = 'failed', error = 'Expired: stale queued job (>12h old)' WHERE status = 'queued' AND created_at < datetime('now', '-12 hours')").run();
    if (expiredJobs.changes > 0) {
      console.log(`[Database Cleanup] 🧹 Purged ${expiredJobs.changes} stale queued jobs older than 12 hours.`);
    }
    db.prepare("UPDATE discovered_posts SET status = 'stale_expired' WHERE status = 'new' AND created_at < datetime('now', '-24 hours')").run();
  } catch (e) {
    console.warn(`[Database Cleanup Warning] ${e.message}`);
  }

  // Seed default competitor sources ONLY for channels that currently have 0 sources monitored
  // NEVER delete user-added competitor sources!
  for (const page of pages) {
    const existingSources = getSourceAccounts({ pageId: page.id });
    if (existingSources.length === 0) {
      const defaultMap = {
        gta6: ['grandtheftauto6', 'gta6.only', 'paradoks.plays', 'gta6latest', 'rockstargames'],
        clubbing: ['tomorrowland', 'ultra', 'edc_lasvegas', 'boilerroomtv', 'cerclemusic', 'elrowofficial', 'ushuaiaibiza', 'defectedrecords'],
        cult_information: ['technology', 'evolving.ai', 'artificialintelligenceee', 'theaifocus']
      };
      const defaults = defaultMap[page.slug] || [];
      for (const comp of defaults) {
        try {
          createSourceAccount({ username: comp, page_id: page.id, is_active: 1 });
        } catch (e) {}
      }
    }
  }

  const allActiveSources = getSourceAccounts({ isActiveOnly: true });
  console.log(`🎯 Active tracked competitor accounts in surveillance database: ${allActiveSources.length} accounts across ${pages.length} active channels.`);

  if (process.env.TELEGRAM_BOT_TOKEN) {
    setSetting('telegram_bot_token', process.env.TELEGRAM_BOT_TOKEN);
  }
  const adminChatId = process.env.TELEGRAM_CHAT_ID || getSetting('telegram_chat_id') || '5443723531';
  setSetting('telegram_chat_id', adminChatId);
  console.log(`📱 Admin Telegram Chat ID configured: ${adminChatId}`);

  if (process.env.GEMINI_API_KEY) {
    setSetting('gemini_api_key', process.env.GEMINI_API_KEY);
  }
  if (process.env.GROQ_API_KEY) {
    setSetting('groq_api_key', process.env.GROQ_API_KEY);
    setSetting('default_provider', 'groq');
  }

  const isForce = process.env.FORCE_PUBLISH === 'true';
  const { evaluateAndSelectPosts, getPeakWindowStatus, fetchLive24hFormatCounts } = require('../src/agents/watchtower/selector');
  const windowStatus = getPeakWindowStatus();

  // Pre-Scan Anti-Spam & Credit-Preservation Gate:
  // Never burn Apify credits or cloud scrapes during Night Blackout (21:30–08:30 IST), Off-Peak Gaps
  // (11:30–12:30 & 16:30–17:00 IST), or while the 3-hour live spacing guard / daily quota is active
  // (unless manually forced via /track or /start_run)!
  if (!isForce && !isDryRun) {
    if (windowStatus.isNightBlackout && !windowStatus.is247Mode) {
      console.log(`🌙 [Cron Runner] Night Blackout active (${windowStatus.currentTime}). Skipping scan & publish until 08:30 IST ($0.00 spent).`);
      process.exit(0);
    }
    if (windowStatus.enabled && !windowStatus.activeWindow && !windowStatus.is247Mode) {
      console.log(`⏳ [Cron Runner] Off-Peak Gap (${windowStatus.currentTime}). Next peak: ${windowStatus.nextWindow?.countdown || 'soon'}. Skipping scan to preserve Apify credits ($0.00 spent).`);
      process.exit(0);
    }
    const autoPages = pages.filter(p => p.post_mode === 'auto');
    if (autoPages.length > 0) {
      let anyEligible = false;
      for (const ap of autoPages) {
        const live = await fetchLive24hFormatCounts(ap);
        const quota = ap.daily_quota || 4;
        const minSpace = Number(ap.min_spacing_minutes || 180);
        const quotaOk = !live.liveChecked || live.total24h < quota;
        const spacingOk = !live.liveChecked || live.minutesSinceLastPost >= minSpace;
        if (quotaOk && spacingOk) {
          anyEligible = true;
          break;
        }
        console.log(`🛡️ [Pre-Scan Gate] ${ap.handle} resting (today=${live.total24h}/${quota}, lastPost=${live.minutesSinceLastPost}m ago, minSpacing=${minSpace}m).`);
      }
      if (!anyEligible) {
        console.log(`✅ [Cron Runner] All auto pages are within safe spacing/daily cap. Exiting cleanly without burning scrapes.`);
        process.exit(0);
      }
    }
  }

  // 2. Start local static media server
  const basePort = parseInt(process.env.PORT || '4000', 10);
  const PORT = await findOpenPort(basePort);
  const app = express();
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/generated', express.static(path.join(__dirname, '..', 'public', 'generated')));

  const server = await new Promise((resolve) => {
    const s = app.listen(PORT, '0.0.0.0', () => {
      console.log(`🌐 Local media server running on http://127.0.0.1:${PORT}`);
      resolve(s);
    });
  });

  // 3. Launch Cloudflare Edge Tunnel
  const { startTunnel, closeTunnel } = require('../src/core/mediaHost');
  let tunnelUrl = null;
  if (!isDryRun) {
    try {
      tunnelUrl = await startTunnel(PORT);
      console.log(`🚀 Edge Tunnel established: ${tunnelUrl}`);
    } catch (e) {
      console.warn(`[Tunnel Warning] ${e.message}`);
    }
  }

  const notifier = require('../src/core/notifier');

  // 4. Run Watchtower Surveillance Scanner strictly for active AUTO-mode pages (avoids wasting 5+ min on paused review pages!)
  const { scanAllSources } = require('../src/agents/watchtower/scanner');
  const autoPageIds = pages.filter(p => p.post_mode === 'auto').map(p => p.id);
  console.log(`\n[Cron Runner] 🛰️ Step 1: Scanning monitored competitor accounts (Posts/Carousels + Reels) for ${autoPageIds.length > 0 ? `AUTO pages [${autoPageIds.join(', ')}]` : 'ALL pages'}...`);
  const scanResult = await scanAllSources({
    limit: 12,
    quick: isDryRun,
    fastDelayMs: 4500,
    ...(autoPageIds.length > 0 ? { pageIds: autoPageIds } : {})
  });
  console.log(`[Cron Runner] ✓ Scan complete: ${scanResult.sourcesChecked} sources checked, +${scanResult.newPostsCount} new posts/reels discovered.`);

  // 5. Evaluate and Select Candidate Posts (Virality Scoring)
  console.log(`\n[Cron Runner] 📊 Step 2: Evaluating virality scores & peak windows (${windowStatus.currentTime})...`);
  const selectedWinners = await evaluateAndSelectPosts({ force: isForce });
  console.log(`[Cron Runner] ✓ Content selection complete. Enqueued ${selectedWinners?.length || 0} winner(s).`);

  const sourcesCount = scanResult?.sourcesChecked || allActiveSources.length;
  const newReelsCount = scanResult?.newPostsCount || 0;
  const winnersByPage = (selectedWinners || []).filter(w => w.winners && w.winners.length > 0);

  // Clean, human-readable age formatter (e.g. "30m ago", "3h ago", "2d ago")
  const formatAgeShort = (hrs) => {
    if (hrs === null || hrs === undefined || Number.isNaN(hrs)) return 'none';
    if (hrs < 1) return `${Math.max(1, Math.round(hrs * 60))}m ago`;
    if (hrs < 24) return `${Math.round(hrs * 10) / 10}h ago`;
    return `${Math.round(hrs / 24)}d ago`;
  };

  // Single Clean, Simple Per-Page Scan Summary
  const scanRows = scanResult?.results || [];
  const blockedCount = scanRows.filter(r => r.status !== 'ok').length;
  const perSourceLines = scanRows.map(r => {
    if (r.status !== 'ok') {
      return `• <b>@${r.username}</b> — 🔒 Blocked by Instagram (needs cloud login/API key)`;
    }
    const newP = r.newFeedPosts || 0;
    const newR = r.newReels || 0;
    const u5P = r.under5hPosts || 0;
    const u5R = r.under5hReels || 0;
    const latestP = formatAgeShort(r.newestPostAgeHours);
    const latestR = formatAgeShort(r.newestReelAgeHours);
    if (u5P > 0 || u5R > 0) {
      return `• <b>@${r.username}</b> — 🔥 <b>${u5P} Post, ${u5R} Reel</b> in last 5h (new: +${newP} Post, +${newR} Reel)`;
    }
    return `• <b>@${r.username}</b> — Nothing posted in last 5h (latest Post: ${latestP}, Reel: ${latestR})`;
  }).join('\n');

  if (adminChatId) {
    const activeHandle = activeAutoPage?.handle || '@cult_information';
    const apifyMeta = scanResult?.apifyStatus || {};
    const engineTag = apifyMeta.usedBatch
      ? `⚡ <b>Engine:</b> Apify Cloud (${apifyMeta.elapsedSec || '?'}s)`
      : '';
    if (winnersByPage.length > 0) {
      for (const wp of winnersByPage) {
        const pageObj = pages.find(p => p.id === wp.pageId) || { handle: wp.handle, name: 'Connected Channel' };
        const livePosts = wp.liveCounts?.posts24h ?? 0;
        const liveReels = wp.liveCounts?.reels24h ?? 0;
        const liveTotal = wp.liveCounts?.total24h ?? (livePosts + liveReels);
        const queuedList = wp.winners
          .map((w, idx) => `${idx + 1}. ${w.isReel ? '🎬 Reel' : '🖼️ Post'} from <b>@${w.source_username || 'source'}</b> (${formatAgeShort(w.ageHours)})`)
          .join('\n');
        try {
          await notifier.sendTelegramMessage(
            adminChatId,
            `✅ <b>Scan Complete — Posting Now</b>\n` +
            (engineTag ? `${engineTag}\n` : '') + `\n` +
            `<b>Pages Checked (${sourcesCount}):</b>\n${perSourceLines || `• Found +${newReelsCount} new items`}\n\n` +
            `<b>Publishing to ${pageObj.handle}</b> (${livePosts} Posts, ${liveReels} Reels today — ${liveTotal}/${pageObj.daily_quota || 4}):\n` +
            `${queuedList}\n\n` +
            `⏳ <i>Editing in ${pageObj.handle} theme and posting to Feed + Story...</i>`
          );
        } catch (e) {
          console.warn(`[Cron Runner] Telegram Message 1 error: ${e.message}`);
        }
      }
    } else if (apifyMeta.active && [401, 402, 403].includes(apifyMeta.errorCode)) {
      const isCreditOut = apifyMeta.errorCode === 402;
      try {
        await notifier.sendTelegramMessage(
          adminChatId,
          (isCreditOut
            ? `💳 <b>Apify Monthly Free Credit (\$5) Reached!</b>\n\n`
            : `🔑 <b>Apify API Token Rejected (HTTP ${apifyMeta.errorCode})!</b>\n\n`) +
          `<b>Details:</b> <code>${apifyMeta.errorMessage || 'Apify authentication/billing error'}</code>\n\n` +
          (isCreditOut
            ? `<b>What happened:</b> Your free \$5 monthly Apify credit was used up (resets automatically next billing cycle, or upgrade/swap token).\n`
            : `<b>Fix:</b> Check your Personal API Token on <a href="https://console.apify.com/settings/integrations">apify.com</a> and update <code>APIFY_TOKEN</code> in <a href="https://github.com/harshparmar2004/omni_ai_agent/settings/secrets/actions">GitHub Secrets</a>.`)
        );
      } catch (e) {}
    } else if (blockedCount >= 2 || (blockedCount > 0 && blockedCount === scanRows.length)) {
      const hasSessionConfigured = Boolean((process.env.INSTAGRAM_SESSION_ID || '').trim());
      try {
        await notifier.sendTelegramMessage(
          adminChatId,
          (hasSessionConfigured
            ? `🔑 <b>Your INSTAGRAM_SESSION_ID Cookie Expired!</b>\n\n`
            : `⚠️ <b>Instagram Blocked the Cloud Scanner (${blockedCount}/${scanRows.length} pages)</b>\n\n`) +
          `${perSourceLines}\n\n` +
          `<b>Recommended Permanent Fix (2 mins, \$0/mo):</b>\n` +
          `Add <code>APIFY_TOKEN</code> from <a href="https://console.apify.com/settings/integrations">apify.com</a> into <a href="https://github.com/harshparmar2004/omni_ai_agent/settings/secrets/actions">GitHub Secrets</a> — zero Instagram cookies or IP blocks ever again.`
        );
      } catch (e) {}
    } else {
      try {
        await notifier.sendTelegramMessage(
          adminChatId,
          `✅ <b>Scan Complete — Nothing New to Post</b>\n` +
          (engineTag ? `${engineTag}\n` : '') + `\n` +
          `<b>Pages Checked (${sourcesCount}):</b>\n${perSourceLines || '• All checked'}\n\n` +
          `<i>${windowStatus.isNightBlackout && !windowStatus.is247Mode ? '🌙 Night pause active.' : `All fresh posts & reels from these pages are already posted on ${activeHandle}.`}</i>`
        );
      } catch (e) {}
    }
  }

  // 6. Process Queued Jobs (Feed Publish + Story Reel Card)
  const isWatchtowerPaused = getSetting('watchtower_paused', '1') === '1';
  if (isWatchtowerPaused && !isForce) {
    console.log(`\n[Cron Runner] ⏸️ Watchtower Auto-Posting is PAUSED (watchtower_paused = 1). Skipping automated Instagram publishing.`);
  } else if (windowStatus.isNightBlackout && !windowStatus.is247Mode && !isForce) {
    console.log(`\n[Cron Runner] 🌙 Indian Night Blackout Active (${windowStatus.currentTime}). Zero posting overnight to prevent Instagram bot flags. Jobs remain safely staged for morning peak.`);
  } else {
    const jobWorkerPool = require('../src/core/jobWorker');
    const { shortcodeToTimestamp } = require('../src/agents/watchtower/sourceReaders/guestReader');
    const queuedJobs = listPublishJobs({ status: 'queued', limit: 20 });
    console.log(`\n[Cron Runner] 🚀 Step 3: Processing queued publishing job(s) (${queuedJobs.length} available)...`);

    const publishedByPage = {};
    for (const p of pages) {
      publishedByPage[p.id] = 0;
    }

    for (const job of queuedJobs) {
      const page = pages.find(p => p.id === job.page_id) || getPageById(job.page_id);
      if (page && page.post_mode !== 'auto' && !isForce) {
        console.log(`[Cron Runner] ⏸️ Page ${page.handle} is in 'review' mode. Skipping auto-publish.`);
        continue;
      }
      const targetPerCycle = page?.posts_per_cycle || 1;
      const currentCount = publishedByPage[job.page_id] || 0;

      if (currentCount >= targetPerCycle) {
        console.log(`[Cron Runner] 🎯 Target for ${page?.handle || job.page_id} reached (${currentCount}/${targetPerCycle} reels published).`);
        continue;
      }

      // Source reel freshness validation: ensure competitor post was published within 48 hours
      const parsed = shortcodeToTimestamp(job.shortcode);
      if (parsed?.date) {
        const ageHours = (Date.now() - parsed.date.getTime()) / (1000 * 60 * 60);
        if (ageHours > 48) {
          console.log(`[Cron Runner] ⏭️ Skipping stale Job #${job.id} [${job.shortcode}]: Source reel was published ${Math.round(ageHours)}h ago (>48h limit).`);
          try {
            db.prepare("UPDATE publish_jobs SET status = 'failed', error = ? WHERE id = ?").run(`Expired: Source reel is ${Math.round(ageHours)}h old`, job.id);
          } catch (e) {}
          continue;
        }
      }

      if (isDryRun) {
        console.log(`[Dry Run] Would process Job #${job.id} for page #${job.page_id} (${page?.handle || 'Page'}) [${job.shortcode}]`);
        publishedByPage[job.page_id] = (publishedByPage[job.page_id] || 0) + 1;
        continue;
      }

      try {
        console.log(`[Cron Runner] 🎬 Executing Job #${job.id} for ${page?.handle} [${job.shortcode}]...`);
        await jobWorkerPool.processJob(job.id, { forceInstant: true });
        const currentJob = getPublishJobById(job.id);
        if (currentJob && currentJob.status === 'published') {
          publishedByPage[job.page_id] = (publishedByPage[job.page_id] || 0) + 1;
          console.log(`[Cron Runner] ✅ Job #${job.id} published live to Instagram for ${page?.handle}!`);
          // Message 2: Live Publishing Confirmation (Clean single notification)
          try {
            const captionSnippet = currentJob.caption
              ? currentJob.caption.split('\n').filter(Boolean).slice(0, 2).join('\n')
              : '';
            const pubKindLabel = currentJob.media_type === 'carousel' ? 'Carousel' : (currentJob.media_type === 'image' ? 'Post' : 'Reel');
            const pubSourceUrl = currentJob.source_url || `https://www.instagram.com/${currentJob.media_type === 'reel' ? 'reel' : 'p'}/${currentJob.shortcode}/`;
            await notifier.sendTelegramMessage(
              adminChatId,
              `🚀 <b>LIVE ON INSTAGRAM!</b>\n\n` +
              `📱 <b>Account:</b> ${page?.handle || '@' + currentJob.page_slug} (${page?.name || 'Omni Channel'})\n` +
              `🌐 <b>Live ${pubKindLabel}:</b> <a href="${currentJob.permalink}">${currentJob.permalink}</a>\n` +
              `🎬 <b>Source ${pubKindLabel}:</b> <a href="${pubSourceUrl}">${pubSourceUrl}</a>\n` +
              `🆔 <b>Media ID:</b> <code>${currentJob.ig_media_id}</code>\n\n` +
              (captionSnippet ? `📝 <b>Caption Hook:</b>\n<blockquote>${captionSnippet}</blockquote>\n\n` : '') +
              `✨ <i>Published successfully to Feed & Story via Omni AI Engine</i>`
            );
            console.log(`[Cron Runner] 📱 Live confirmation sent to ${adminChatId}`);
          } catch (tgErr) {
            console.warn(`[Cron Runner] Telegram notification warning: ${tgErr.message}`);
          }
          // Polite pacing gap between consecutive publishes inside a multi-post peak cycle
          if (publishedByPage[job.page_id] < targetPerCycle) {
            await new Promise(r => setTimeout(r, 12000));
          }
        } else {
          console.log(`[Cron Runner] ℹ️ Job #${job.id} ended with status: ${currentJob?.status} | error: ${currentJob?.error || 'none'}`);
          if (currentJob?.status === 'failed' && adminChatId) {
            try {
              await notifier.sendTelegramMessage(
                adminChatId,
                `⚠️ <b>Watchtower Job #${job.id} Failed</b>\n• Page: <b>${page?.handle}</b>\n• Source: <code>#${job.shortcode}</code>\n• Reason: <code>${String(currentJob.error || 'Unknown error').slice(0, 260)}</code>`
              );
            } catch (_) {}
          }
        }
      } catch (err) {
        console.error(`[Cron Runner] ❌ Job #${job.id} failed: ${err.message}`);
      }
    }
  }

  // 7. Cleanup & Shutdown
  console.log('\n[Cron Runner] 🧹 Cleaning up temporary processes...');
  try {
    closeTunnel();
  } catch (e) {}

  await new Promise((resolve) => server.close(resolve));
  console.log('✅ Server & tunnel closed cleanly.');
  console.log('🎉 Scheduled Cron Cycle Completed Successfully!\n');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ Fatal Cron Runner Error:', err);
  process.exit(1);
});
