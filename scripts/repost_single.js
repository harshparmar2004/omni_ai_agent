#!/usr/bin/env node

/**
 * OmniStudio v7 — Standalone Single-Reel Repost Runner for GitHub Actions
 * Ingests a single Instagram URL, downloads media, applies anti-duplicate transcode,
 * generates Groq AI viral captions, publishes to Feed + Story, notifies Telegram, and exits.
 */

const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');

// Auto-ensure ffmpeg and ffprobe are available from bundled static packages
try {
  const ffmpegStatic = require('ffmpeg-static');
  const ffprobeStatic = require('ffprobe-static');
  const pathsToAdd = [];
  if (ffmpegStatic && fs.existsSync(ffmpegStatic)) {
    pathsToAdd.push(path.dirname(ffmpegStatic));
  }
  if (ffprobeStatic && ffprobeStatic.path && fs.existsSync(ffprobeStatic.path)) {
    pathsToAdd.push(path.dirname(ffprobeStatic.path));
  }
  if (pathsToAdd.length > 0) {
    process.env.PATH = `${pathsToAdd.join(path.delimiter)}${path.delimiter}${process.env.PATH}`;
  }
} catch (e) {}

// Parse CLI flags
const args = process.argv.slice(2);
function getArg(flag, defaultValue = '') {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && args[i + 1]) return args[i + 1];
    if (args[i].startsWith(`${flag}=`)) return args[i].slice(flag.length + 1);
  }
  return defaultValue;
}

const targetUrl = getArg('--url') || process.env.TARGET_URL || '';
const chatId = getArg('--chat-id') || process.env.TELEGRAM_CHAT_ID || '5443723531';
const pageId = parseInt(getArg('--page-id') || process.env.TARGET_PAGE_ID || '1', 10);
const messageId = getArg('--message-id') || process.env.TELEGRAM_MESSAGE_ID || '';
const isDryRun = args.includes('--dry-run');
const isForce = args.includes('--force') || process.env.FORCE_REPUBLISH === 'true' || process.env.FORCE_REPOST === 'true';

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

async function main() {
  console.log('======================================================');
  console.log('🎬 OmniStudio v7 — On-Demand Cloud Reposter Runner');
  console.log(`⏱️ Timestamp: ${new Date().toISOString()}`);
  console.log(`Target URL: ${targetUrl}`);
  console.log(`Mode: ${isDryRun ? 'DRY-RUN (Simulated)' : 'PRODUCTION'}`);
  console.log('======================================================\n');

  if (!targetUrl) {
    throw new Error('Target Instagram URL (--url) is required.');
  }

  // 1. Initialize SQLite Database
  const { getDb, getPages, createPage, setSetting } = require('../src/database');
  const db = getDb();
  console.log('✅ SQLite Database connected.');

  // 1b. Remote Vault Sync (Optional: pull pages from central Render/Railway instance if running in external runner)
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
        importVault(vaultRes.data);
      }
    } catch (vErr) {
      console.warn(`[Vault Sync Warning]: ${vErr.message}`);
    }
  }

  // 1c. Ensure canonical destination pages and active tokens exist
  const canonicalPages = [
    {
      id: 1,
      slug: 'gta6',
      name: 'GTA 6 Updates 007',
      handle: '@gta6_updates_007',
      ig_user_id: process.env.IG_USER_ID || '29662149860039587',
      access_token: process.env.META_ACCESS_TOKEN || 'IGAAYJvfGkRZCRBZAFkzb20xakJwYmhsa3R2ci1uelN3NG5DQ1g1dzl4eW9vY2g3QjNyLVB6aEtzWWprV1ZAyV1pBbVN1ZAWdUeldBenNZAZAi12LXZApeFBFdnRlYWpQQzVqaU03RDFLY19jR1AwMHh6dTdWUWhzRXByOTFzVG9pTEhTYwZDZD',
      default_hashtags: '#gta6 #gtavi #rockstargames #vicecity #gta6leaks'
    },
    {
      id: 2,
      slug: 'movies',
      name: 'Movie Series 365',
      handle: '@movie_series_365',
      ig_user_id: process.env.MOVIE_IG_USER_ID || '29048404444808513',
      access_token: process.env.MOVIE_META_ACCESS_TOKEN || 'IGAAYJvfGkRZCRBZAGJfdXc3bHVkeG9MN2RFcWVEdTVkRlcxV3dUZAkFobGhNTl85LUw4Qk55RlpJT3ZAYYmJZAd29McF8waE5Wa05GcnJJZA0oxRGdzdDFpcDZARVy1sSlFtYlNqV2d6bzM4am1XRWpNZAmxjaWRR',
      default_hashtags: '#movies #movierecommendations #filmtok #cinema #mustwatch #365movies'
    },
    {
      id: 3,
      slug: 'clubbing',
      name: 'Clubbing Cult',
      handle: '@clubbingcult',
      ig_user_id: process.env.CLUBBING_CULT_IG_USER_ID || process.env.CLUBBING_IG_USER_ID || process.env.TECH_IG_USER_ID || '29109331262052643',
      access_token: process.env.CLUBBING_CULT_META_ACCESS_TOKEN || process.env.CLUBBING_META_ACCESS_TOKEN || process.env.TECH_META_ACCESS_TOKEN || 'IGAAYJvfGkRZCRBZAFpmY2lqSjhabXJrV09CalRjVzlnSU9tSjNRWktVTi1POU9WNUtlaFJyOTNmM05sRFY5ZAU94cHB4akl0eDJVRmNHaW96d0NwWV9QNnFOc2pzUUpYM1dKS19ENTY5aEo0NG9aeV8xbm1Ra2h5bWdvZA0paRFMwbwZDZD',
      default_hashtags: '#clubbing #party #houseparty #concert #rave #techno #edm #nightlife #festivals #clubbingcult'
    },
    {
      id: 4,
      slug: 'cult_information',
      name: 'Cult Information',
      handle: '@cult_information',
      ig_user_id: process.env.CULT_INFO_IG_USER_ID || process.env.CULT_INFORMATION_IG_USER_ID || '17841462998491309',
      access_token: process.env.CULT_INFO_META_ACCESS_TOKEN || process.env.CULT_INFORMATION_META_ACCESS_TOKEN || 'IGAAYJvfGkRZCRBZAFpza2tBLUtNSHNIR0pyQXRzcU45dlJ0QWZAhTUR2bzFOTkZAXNm9qTFVfLUZA3b1FsdWRXRlUzbmNlMGhQcUEydkFGVWIwdzlIcFN3cXhwUWt1M1FsTFRWOFIzeXBvV296UTZAMMkh4OWc1eWJKUnVPRlR2MzBPdwZDZD',
      default_hashtags: '#cultinformation #information #culture #knowledge #curation #mustknow #explore'
    },
    {
      id: 5,
      slug: 'cherry',
      name: 'Cherry',
      handle: '@cherry_official',
      ig_user_id: process.env.CHERRY_IG_USER_ID || 'PENDING_IG_USER_ID',
      access_token: process.env.CHERRY_META_ACCESS_TOKEN || 'PENDING_ACCESS_TOKEN',
      default_hashtags: '#cherry #aiinfluencer #lifestyle #fashion #digitalcreator'
    },
    {
      id: 6,
      slug: 'news',
      name: 'Dainik News 24',
      handle: '@dainik_news24',
      ig_user_id: process.env.NEWS_IG_USER_ID || process.env.DAINIK_NEWS_IG_USER_ID || 'PENDING_IG_USER_ID',
      access_token: process.env.NEWS_META_ACCESS_TOKEN || process.env.DAINIK_NEWS_META_ACCESS_TOKEN || 'PENDING_ACCESS_TOKEN',
      default_hashtags: '#breakingnews #latestnews #newsupdate #topstories #india #dainiknews #currentaffairs',
      template_preset: 'news_broadcast'
    },
    {
      id: 8,
      slug: 'squad_roblox',
      name: 'Squad Roblox TV',
      handle: '@squad.roblox.tv',
      ig_user_id: process.env.SQUAD_ROBLOX_IG_USER_ID || process.env.SQUID_ROBLOX_IG_USER_ID || '17841423038551248',
      access_token: process.env.SQUAD_ROBLOX_META_ACCESS_TOKEN || process.env.SQUID_ROBLOX_META_ACCESS_TOKEN || 'PENDING_ACCESS_TOKEN',
      default_hashtags: '#squadrobloxtv #roblox #robloxfyp #robloxmemes #robloxgaming',
      template_preset: 'raw_repost'
    }
  ];

  // Dynamically seed Page #7 (New Flagship Page) whenever FLAGSHIP secrets are configured
  const flagshipToken = (process.env.FLAGSHIP_META_ACCESS_TOKEN || '').trim();
  const flagshipIgId = (process.env.FLAGSHIP_IG_USER_ID || '').trim();
  const flagshipHandleRaw = (process.env.FLAGSHIP_HANDLE || '').trim();
  const flagshipName = (process.env.FLAGSHIP_NAME || '').trim();
  if (flagshipHandleRaw || flagshipIgId) {
    const cleanFlagHandle = flagshipHandleRaw ? (flagshipHandleRaw.startsWith('@') ? flagshipHandleRaw : `@${flagshipHandleRaw}`) : '@flagship_ai';
    const cleanTag = `#${cleanFlagHandle.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}`;
    canonicalPages.push({
      id: 7,
      slug: 'flagship',
      name: flagshipName || cleanFlagHandle.replace(/^@/, ''),
      handle: cleanFlagHandle,
      ig_user_id: flagshipIgId || 'PENDING_IG_USER_ID',
      access_token: flagshipToken || 'PENDING_ACCESS_TOKEN',
      default_hashtags: `${cleanTag} #tech #ai #knowledge #history`,
      template_preset: 'video_essay'
    });
  }

  // Ensure template_preset column exists on older cached cloud SQLite DBs
  try {
    db.exec('ALTER TABLE pages ADD COLUMN template_preset TEXT DEFAULT NULL');
  } catch (_) {}

  for (const cp of canonicalPages) {
    const existing = db.prepare('SELECT id, access_token, ig_user_id FROM pages WHERE id = ? OR slug = ?').get(cp.id, cp.slug);
    if (!existing) {
      db.prepare(`
        INSERT INTO pages (
          id, slug, name, handle, ig_user_id, access_token, caption_template,
          default_hashtags, attribution_enabled, watermark_enabled, post_mode,
          posts_per_cycle, daily_quota, min_spacing_minutes, is_active, template_preset, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        cp.id, cp.slug, cp.name, cp.handle, cp.ig_user_id, cp.access_token,
        '{caption}\n\n{hashtags}', cp.default_hashtags, 0, 0, 'auto', 1, 5, 120, 1,
        cp.template_preset || null, new Date().toISOString(), new Date().toISOString()
      );
    } else {
      const updateToken = (cp.access_token && (existing.access_token === 'PENDING_ACCESS_TOKEN' || !existing.access_token || cp.access_token.length > 50)) ? cp.access_token : existing.access_token;
      const updateUserId = (cp.ig_user_id && (existing.ig_user_id === 'PENDING_IG_USER_ID' || !existing.ig_user_id)) ? cp.ig_user_id : existing.ig_user_id;
      db.prepare('UPDATE pages SET access_token = ?, ig_user_id = ?, handle = ?, name = ?, template_preset = COALESCE(?, template_preset) WHERE id = ?').run(
        updateToken, updateUserId, cp.handle, cp.name, cp.template_preset || null, existing.id
      );
    }
  }

  let pages = getPages();
  if (pages.length === 0) {
    throw new Error('No Instagram pages configured in database. Please onboard a page via dashboard.');
  }

  // Resolve canonical Telegram page IDs (1..7) safely even when SQLite auto-increment IDs differ (e.g. cherry=97, news=98)
  const CANONICAL_SLUGS = {
    1: 'gta6',
    2: 'movies',
    3: 'clubbing',
    4: 'cult_information',
    5: 'cherry',
    6: 'news',
    7: 'flagship',
    8: 'squad_roblox'
  };
  const resolvedPage =
    pages.find(p => Number(p.id) === Number(pageId)) ||
    (CANONICAL_SLUGS[Number(pageId)] ? pages.find(p => p.slug === CANONICAL_SLUGS[Number(pageId)]) : null) ||
    pages.find(p => p.slug === 'cult_information') ||
    pages[0];
  const resolvedPageId = resolvedPage.id;
  if (resolvedPageId !== pageId) {
    console.log(`[Reposter Runner] 🔀 Mapped Telegram Page #${pageId} -> DB Page #${resolvedPageId} (${resolvedPage.handle})`);
  }
  if (process.env.TELEGRAM_BOT_TOKEN) {
    setSetting('telegram_bot_token', process.env.TELEGRAM_BOT_TOKEN);
  }
  if (process.env.GEMINI_API_KEY) {
    setSetting('gemini_api_key', process.env.GEMINI_API_KEY);
  }
  if (process.env.GROQ_API_KEY) {
    setSetting('groq_api_key', process.env.GROQ_API_KEY);
    setSetting('default_provider', 'groq');
  }

  // 2. Start local static media server
  const basePort = parseInt(process.env.PORT || '4000', 10);
  const PORT = await findOpenPort(basePort);
  const app = express();
  app.get('/health', (req, res) => res.json({ status: 'ok', port: PORT }));
  app.get('/api/settings', (req, res) => res.json({ status: 'ok', port: PORT }));
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/generated', express.static(path.join(__dirname, '..', 'public', 'generated')));

  const server = await new Promise((resolve) => {
    const s = app.listen(PORT, '0.0.0.0', () => {
      console.log(`🌐 Local media server running on http://127.0.0.1:${PORT}`);
      resolve(s);
    });
  });

  // 3. Launch Cloudflare Edge Tunnel & Ingest Link in Parallel with Edge Route Warmup
  const { startTunnel, closeTunnel } = require('../src/core/mediaHost');
  const { submitLink } = require('../src/agents/reposter/reposterAgent');
  const axios = require('axios');
  let tunnelUrl = null;

  console.log(`\n[Reposter Runner] 📥 Initializing edge tunnel & submitting link: ${targetUrl}... (Force: ${isForce})`);
  const [tunnelResult, enqueueResult] = await Promise.all([
    !isDryRun ? (async () => {
      const u = await startTunnel(PORT);
      if (u) {
        console.log(`🚀 Edge Tunnel established: ${u}. Verifying edge route...`);
        for (let i = 0; i < 8; i++) {
          try {
            const res = await axios.get(`${u}/health`, { timeout: 3000 });
            if (res.status === 200) {
              console.log(`✅ Cloudflare edge tunnel verified online & reachable from public web.`);
              break;
            }
          } catch (_) {
            await new Promise(r => setTimeout(r, 1000));
          }
        }
      }
      return u;
    })().catch(e => {
      console.warn(`[Tunnel Warning] ${e.message}`);
      return null;
    }) : Promise.resolve(null),
    (async () => {
      if (!isDryRun) await new Promise(r => setTimeout(r, 3500));
      return submitLink({
        url: targetUrl,
        pageId: resolvedPageId,
        chatId: chatId,
        messageId: messageId,
        origin: 'telegram_cloud',
        force: isForce
      });
    })()
  ]);
  tunnelUrl = tunnelResult;

  const selectedPage = resolvedPage;
  const targetHandle = selectedPage?.handle || `@page_${resolvedPageId}`;
  const notifier = require('../src/core/notifier');

  if (enqueueResult.duplicate && enqueueResult.alreadyPublished && !isForce) {
    console.log(`[Reposter Runner] ⚠️ Reel #${enqueueResult.shortcode} already published on ${targetHandle}. Prompting operator for republish confirmation.`);
    const pubDate = enqueueResult.job?.published_at ? new Date(enqueueResult.job.published_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'earlier';
    const perma = enqueueResult.job?.permalink ? `\n🔗 <b>Live Post:</b> <a href="${enqueueResult.job.permalink}">${enqueueResult.job.permalink}</a>` : '';
    const promptText = `⚠️ <b>Reel Already Published on ${targetHandle}!</b>\n\n` +
      `This reel (<code>#${enqueueResult.shortcode}</code>) was already posted to <b>${selectedPage.name}</b> on <code>${pubDate}</code>.${perma}\n\n` +
      `👉 <b>Do you want to publish it one more time on ${targetHandle}?</b>`;
    const replyMarkup = {
      inline_keyboard: [
        [{ text: `🔁 Yes, Publish Again to ${targetHandle}`, callback_data: `republish:${pageId}:${enqueueResult.shortcode}` }],
        [{ text: '✖ Cancel', callback_data: `cancel:${enqueueResult.shortcode}` }]
      ]
    };
    if (messageId) {
      await notifier.editTelegramMessage(chatId, messageId, promptText, { reply_markup: replyMarkup }).catch(() => {});
    } else {
      await notifier.sendTelegramMessage(chatId, promptText, { reply_markup: replyMarkup }).catch(() => {});
    }
    server.close();
    if (tunnelUrl) closeTunnel();
    process.exit(0);
  }

  const job = enqueueResult.job || enqueueResult;
  const jobId = job?.id || enqueueResult.jobId;
  console.log(`[Reposter Runner] ✓ Enqueued Publish Job #${jobId} [${enqueueResult.shortcode}]`);

  if (!jobId) {
    throw new Error(`Failed to obtain a valid jobId from submitLink (result: ${JSON.stringify(enqueueResult)})`);
  }

  if (messageId) {
    db.prepare('UPDATE publish_jobs SET telegram_message_id = ?, telegram_chat_id = ? WHERE id = ?').run(messageId, chatId, jobId);
    job.telegram_message_id = messageId;
    job.telegram_chat_id = chatId;

    // Immediate feedback: notify Telegram that Cloud Runner is connected and starting media ingest
    const selectedPage = pages.find(p => p.id === pageId) || pages[0];
    const targetHandle = selectedPage?.handle || `@page_${pageId}`;
    try {
      await notifier.editTelegramMessage(
        chatId,
        messageId,
        `⚡ <b>Agent 1 (Reposter Engine) Engaged:</b> <code>#${enqueueResult.shortcode || 'reel'}</code>\n` +
        `📱 <b>Destination:</b> <code>${targetHandle}</code> (${selectedPage?.name || 'Destination'})\n\n` +
        `✅ <b>1. Ingest:</b> Cloud runner connected & active\n` +
        `⏳ <b>2. Download:</b> Extracting 1080p stream & verifying...\n` +
        `⚪ <b>3. AI Hook & Copy:</b> Waiting\n` +
        `⚪ <b>4. Publishing:</b> Waiting (Reel & Story)\n\n` +
        `<i>Status: Running on cloud worker...</i>`
      );
    } catch (e) {}
  }

  // Handle already published duplicate reels unless forced
  if (enqueueResult.alreadyPublished && job.permalink && !isForce) {
    console.log(`[Reposter Runner] ℹ️ Post #${enqueueResult.shortcode} was already published on ${job.published_at}.`);
    const selectedPage = pages.find(p => p.id === pageId) || pages[0];
    const pageHandleClean = selectedPage?.handle ? selectedPage.handle.replace(/^@/, '') : 'gta6_updates_007';
    try {
      await notifier.sendTelegramMessage(
        chatId,
        `ℹ️ <b>Already Published to Profile:</b>\n\n` +
        `Reel #${enqueueResult.shortcode} was already published to <b>@${pageHandleClean}</b>!\n\n` +
        `🌐 <b>Live Instagram Post:</b> <a href="${job.permalink}">${job.permalink}</a>\n` +
        (job.story_status === 'published' ? `👉 <a href="https://www.instagram.com/stories/${pageHandleClean}/">View Story</a>` : '')
      );
    } catch (e) {}
    try { closeTunnel(); } catch (e) {}
    await new Promise((resolve) => server.close(resolve));
    process.exit(0);
  }

  // Ensure status is queued so processJob picks it up immediately
  db.prepare("UPDATE publish_jobs SET status = 'queued', attempts = 0, error = '' WHERE id = ?").run(jobId);
  job.status = 'queued';

  // 5. Process Job Immediately — with real in-runner retry loop on transient network/tunnel blips!
  //    CRITICAL: In serverless GitHub Actions, the VM shuts down when this script exits, so if
  //    processJob() re-queues a transient error as status='queued' ('retry_wait'), we MUST retry
  //    right here (and refresh the Cloudflare tunnel if needed) instead of silently exiting 0!
  if (!isDryRun) {
    const jobWorkerPool = require('../src/core/jobWorker');
    const MAX_CLOUD_ATTEMPTS = 3;
    let finalJob = null;

    for (let attempt = 1; attempt <= MAX_CLOUD_ATTEMPTS; attempt++) {
      console.log(`\n[Reposter Runner] 🚀 Executing Job #${jobId} end-to-end (Attempt ${attempt}/${MAX_CLOUD_ATTEMPTS})...`);
      await jobWorkerPool.processJob(jobId, { forceInstant: true });
      finalJob = db.prepare('SELECT * FROM publish_jobs WHERE id = ?').get(jobId);

      if (finalJob && finalJob.status === 'published') {
        console.log(`[Reposter Runner] ✅ Job #${jobId} published live on attempt ${attempt}!`);
        if (finalJob.permalink) {
          const alertMsg =
            `🎉 <b>REEL IS LIVE ON INSTAGRAM!</b>\n\n` +
            `📱 <b>Channel:</b> <code>${selectedPage.handle}</code> (${selectedPage.name})\n` +
            `🌐 <b>Live Reel:</b> <a href="${finalJob.permalink}">${finalJob.permalink}</a>\n\n` +
            `💡 <i>Autonomous cloud execution complete — posted while phone was locked.</i>`;
          try {
            await notifier.sendTelegramMessage(chatId, alertMsg, { disable_notification: false });
            console.log(`[Reposter Runner] 📢 Sent audible completion push notification to Telegram chat ${chatId}`);
          } catch (pushErr) {
            console.warn(`[Reposter Runner] Push alert notice: ${pushErr.message}`);
          }
        }
        break;
      }

      if (finalJob && finalJob.status === 'failed') {
        break;
      }

      // Transient retry_wait or unexpected non-terminal state
      if (attempt < MAX_CLOUD_ATTEMPTS) {
        const retryReason = finalJob?.error || `status=${finalJob?.status || 'unknown'}`;
        console.warn(`[Reposter Runner] ⚠️ Attempt ${attempt} ended without publish (${retryReason}). Refreshing edge tunnel & retrying in 5s...`);
        try {
          if (messageId) {
            await notifier.editTelegramMessage(
              chatId,
              messageId,
              `⚡ <b>Agent 1 (Reposter Engine) Engaged:</b> <code>#${enqueueResult.shortcode || 'reel'}</code>\n` +
              `📱 <b>Destination:</b> <code>${targetHandle}</code> (${selectedPage?.name || 'Destination'})\n\n` +
              `🔄 <b>Auto-Retrying (${attempt + 1}/${MAX_CLOUD_ATTEMPTS}):</b> Recovering from temporary network/Meta hiccup...\n` +
              `<i>Status: Running automatically in cloud — no action needed.</i>`
            ).catch(() => {});
          }
        } catch (_) {}

        // Refresh Cloudflare tunnel before retry in case the edge route dropped
        try {
          let tunnelHealthy = false;
          if (tunnelUrl) {
            try {
              const hRes = await axios.get(`${tunnelUrl}/health`, { timeout: 3000 });
              tunnelHealthy = hRes.status === 200;
            } catch (_) {}
          }
          if (!tunnelHealthy) {
            try { closeTunnel(); } catch (_) {}
            tunnelUrl = await startTunnel(PORT).catch(() => null);
            if (tunnelUrl) {
              console.log(`[Reposter Runner] 🔄 Refreshed Cloudflare edge tunnel: ${tunnelUrl}`);
            }
          }
        } catch (_) {}

        await new Promise(r => setTimeout(r, 5000));
        db.prepare("UPDATE publish_jobs SET status = 'queued' WHERE id = ?").run(jobId);
      }
    }

    // Never silently exit 0 if the job did NOT actually publish!
    if (!finalJob || finalJob.status !== 'published') {
      const failReason = finalJob?.error || `Cloud runner ended in unexpected state '${finalJob?.status || 'unknown'}' without publishing.`;
      if (finalJob && finalJob.status !== 'failed') {
        db.prepare("UPDATE publish_jobs SET status = 'failed', current_step = 'failed', error = ? WHERE id = ?").run(failReason, jobId);
        // Notify Telegram directly since jobWorker did not send the terminal failure card yet
        try {
          const cleanErr = String(failReason).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const failMsg =
            `❌ <b>Publishing Could Not Be Completed</b>\n` +
            `📱 <b>Destination:</b> ${selectedPage?.name || 'Destination'} (<code>${targetHandle}</code>)\n` +
            `🔗 <b>Post/Reel:</b> <code>#${enqueueResult.shortcode || 'reel'}</code>\n\n` +
            `⚠️ <b>Reason:</b> ${cleanErr}\n\n` +
            `💡 <i>Tap Retry Now below to try again immediately.</i>`;
          const retryMarkup = {
            inline_keyboard: [[{ text: '🔁 Retry Now', callback_data: `post:${pageId}:${enqueueResult.shortcode || ''}` }]]
          };
          if (messageId) {
            await notifier.editTelegramMessage(chatId, messageId, failMsg, { reply_markup: retryMarkup }).catch(() => {});
          } else {
            await notifier.sendTelegramMessage(chatId, failMsg, { reply_markup: retryMarkup }).catch(() => {});
          }
        } catch (_) {}
      }

      try {
        const dataDir = path.join(__dirname, '..', 'data');
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, '.telegram_error_notified'), failReason);
      } catch (e) {}

      try { closeTunnel(); } catch (e) {}
      try { await new Promise((resolve) => server.close(resolve)); } catch (e) {}
      console.error(`[Reposter Runner] ❌ Job #${jobId} failed after ${MAX_CLOUD_ATTEMPTS} attempt(s): ${failReason}`);
      process.exit(1);
    }
  } else {
    console.log(`[Dry Run] Simulated execution of Job #${jobId}`);
  }

  // 6. Cleanup
  console.log('\n[Reposter Runner] 🧹 Cleaning up temporary processes...');
  try {
    closeTunnel();
  } catch (e) {}

  await new Promise((resolve) => server.close(resolve));
  console.log('✅ Server & tunnel closed cleanly.');
  console.log('🎉 Cloud Reposter Execution Finished Successfully!\n');
  process.exit(0);
}

main().catch((err) => {
  console.error('\n❌ Fatal Cloud Reposter Error:', err);
  try {
    const dataDir = path.join(__dirname, '..', 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, '.telegram_error_notified'), err.message || 'Fatal error');
  } catch (e) {}
  process.exit(1);
});
