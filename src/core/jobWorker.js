const path = require('path');
const fs = require('fs');
const { getPageById, updateDiscoveredPost, getPublishedCountToday, getLastPublishedTimestamp, getSetting, getPageTemplate, getPublishJobById } = require('../database');
const { updateJobProgress, getJob, listJobs } = require('./jobQueue');
const { downloadInstagramMedia } = require('./downloader');
const { buildCaption, buildAiCaption, buildAiCaptionDetails } = require('./captionBuilder');
const { publishReel, publishCarousel, publishImage, publishStory } = require('./publisher');
const notifier = require('./notifier');
const { resolvePageTheme } = require('../utils/ffmpegHelper');

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * OmniStudio v7 — Shared Publishing Job Worker
 * Concurrency: strictly 1 active job per page at any time.
 * Handles end-to-end execution, in-place Telegram reporting, and retry logic.
 */

class JobWorkerPool {
  constructor() {
    this.activePages = new Set(); // pageIds currently processing a job
    this.isPolling = false;
    this.pollInterval = null;
  }

  start(intervalMs = 3000) {
    if (this.pollInterval) return;
    console.log('[Job Worker] ⚡ Starting shared publishing worker pool...');

    // Recover jobs interrupted by previous restart
    this.recoverInterruptedJobs().catch(e => console.warn('[Job Worker] Recovery notice:', e.message));

    this.pollInterval = setInterval(() => {
      this.tick().catch(e => console.error('[Job Worker Error]:', e));
    }, intervalMs);
  }

  stop() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  async recoverInterruptedJobs() {
    const interrupted = listJobs({ status: ['downloading', 'publishing'] });
    for (const job of interrupted) {
      console.log(`[Job Worker] 🔄 Resetting interrupted job #${job.id} (${job.shortcode}) to queued...`);
      updateJobProgress(job.id, 'queued', 'recovered_from_restart', {
        error: 'Interrupted by server restart; automatically re-queued'
      });
    }
  }

  async tick() {
    if (this.isPolling) return;
    this.isPolling = true;

    try {
      // Find queued jobs
      const queuedJobs = listJobs({ status: 'queued', limit: 10 });
      if (queuedJobs.length === 0) {
        this.isPolling = false;
        return;
      }

      for (const job of queuedJobs) {
        // Enforce 1 active job per page concurrency
        if (this.activePages.has(job.page_id)) {
          continue;
        }

        // Anti-Spam Velocity Guardrail: Enforce minimum interval between published posts per page
        // Prevents rapid burst publishing from triggering Meta algorithmic shadowbans (default: 4 hours)
        const minHours = parseFloat(getSetting('min_publish_interval_hours', '4') || '4');
        if (minHours > 0) {
          const lastPub = getLastPublishedTimestamp(job.page_id);
          if (lastPub) {
            const elapsedMs = Date.now() - new Date(lastPub).getTime();
            const minMs = minHours * 60 * 60 * 1000;
            if (elapsedMs < minMs) {
              const remainingMin = Math.round((minMs - elapsedMs) / 60000);
              console.log(`[Job Worker] ⏳ Velocity Guardrail: Page #${job.page_id} published ${Math.round(elapsedMs / 60000)}m ago. Waiting ${remainingMin}m to protect account trust.`);
              continue;
            }
          }
        }

        // Lock page and process job asynchronously
        this.activePages.add(job.page_id);
        this.processJob(job.id).finally(() => {
          this.activePages.delete(job.page_id);
        });
      }
    } finally {
      this.isPolling = false;
    }
  }

  async updateTelegramProgress(job, lines, replyMarkup = null) {
    // Agent 2 (Watchtower) uses the dedicated 2-message lifecycle (Selection -> Published) in cron_runner.js
    if (!job || job.agent === 'watchtower') {
      return null;
    }
    const { getSetting } = require('../database');
    const chatId = job.telegram_chat_id || getSetting('telegram_chat_id') || process.env.TELEGRAM_CHAT_ID || '5443723531';
    if (!chatId) return;
    const text = lines.join('\n');
    if (job.telegram_message_id) {
      try {
        const res = await notifier.editTelegramMessage(chatId, job.telegram_message_id, text, {
          reply_markup: replyMarkup
        });
        if (res) return res;
      } catch (e) {}
      // Message ID exists; do not spawn a second duplicate message in the chat
      return null;
    }
    const res = await notifier.sendTelegramMessage(chatId, text, {
      reply_markup: replyMarkup
    });
    if (res && res.message_id) {
      job.telegram_message_id = String(res.message_id);
      try {
        const { updatePublishJob } = require('../database');
        updatePublishJob(job.id, { telegram_message_id: String(res.message_id), telegram_chat_id: chatId });
      } catch (e) {}
    }
    return res;
  }

  async processJob(jobId, options = {}) {
    let job = getJob(jobId);
    if (!job) return;
    if (job.status !== 'queued') {
      if (options.forceInstant || job.agent === 'reposter') {
        job = updateJobProgress(jobId, 'queued', 'restarted') || job;
      } else {
        return;
      }
    }

    const page = getPageById(job.page_id);
    if (!page) {
      const err = `Page #${job.page_id} not found in database`;
      updateJobProgress(jobId, 'failed', 'error', { error: err });
      await this.updateTelegramProgress(job, [
        `❌ <b>Publishing Could Not Be Completed</b>`,
        `🔗 <b>Reel:</b> <code>#${job.shortcode || 'reel'}</code>`,
        ``,
        `⚠️ <b>Reason:</b> ${err}`
      ]);
      return;
    }

    // Check page daily quota
    const todayCount = getPublishedCountToday(page.id);
    if (todayCount >= page.daily_quota && job.agent === 'watchtower') {
      console.log(`[Job Worker] ⏸️ Page ${page.handle} reached daily quota (${todayCount}/${page.daily_quota}). Holding job #${job.id}.`);
      updateJobProgress(jobId, 'queued', 'quota_hold', {
        error: `Daily quota reached (${todayCount}/${page.daily_quota}). Waiting for next window.`
      });
      return;
    }

    // Hard safety barrier for Meta Graph API 25-reels/day limit
    if (todayCount >= 24) {
      console.log(`[Job Worker] 🛑 Meta Graph API 25 post barrier triggered (${todayCount}/25). Holding job #${job.id} for safety.`);
      updateJobProgress(jobId, 'queued', 'meta_limit_hold', {
        error: `Meta Graph API 25-reels/day safety barrier active (${todayCount}/25). Post held to prevent account restrictions.`
      });
      return;
    }

    // Check min spacing between posts (Applies exclusively to Agent 2: Watchtower autonomous surveillance)
    // Agent 1 (Telegram / Reposter) publishes immediately on-demand without schedule delays
    if (job.agent === 'watchtower' && page.min_spacing_minutes > 0 && !job.force_instant && !options.forceInstant) {
      const lastPublishedAt = getLastPublishedTimestamp(page.id);
      if (lastPublishedAt) {
        const elapsedMin = (Date.now() - new Date(lastPublishedAt).getTime()) / (1000 * 60);
        if (elapsedMin < page.min_spacing_minutes) {
          const waitMin = Math.ceil(page.min_spacing_minutes - elapsedMin);
          console.log(`[Job Worker] ⏳ Watchtower pacing guard: Waiting ${waitMin}m before next autonomous post on ${page.handle}...`);
          return; // Will automatically pick up in future ticks when cooldown expires
        }
      }
    }

    console.log(`\n======================================================`);
    console.log(`[Job Worker] 🚀 Executing Job #${job.id} for ${page.handle} [Agent: ${job.agent.toUpperCase()}]`);
    console.log(`[Job Worker] Source: ${job.source_url}`);
    console.log(`======================================================\n`);

    const shortcode = job.shortcode || 'reel';
    const renderStepperMsg = (stepNum, statusLine, subDetail = '') => [
      `⚡ <b>Agent 1 (Reposter Engine) Engaged:</b> <code>#${shortcode}</code>`,
      `📱 <b>Destination:</b> <code>${page.handle}</code> (${escapeHtml(page.name)})`,
      ``,
      `✅ <b>1. Ingest:</b> Cloud runner connected & active`,
      `${stepNum > 2 ? '✅' : (stepNum === 2 ? '⏳' : '⚪')} <b>2. Download:</b> ${stepNum > 2 ? '1080p Media Transcoded' : (stepNum === 2 ? 'Downloading & transcoding...' : 'Waiting')}`,
      `${stepNum > 3 ? '✅' : (stepNum === 3 ? '⏳' : '⚪')} <b>3. AI Hook & Copy:</b> ${stepNum > 3 ? 'Viral Caption & Hooks Ready' : (stepNum === 3 ? 'Crafting viral hook & copy...' : 'Waiting')}`,
      `${stepNum >= 4 ? (stepNum === 5 ? '✅' : '⏳') : '⚪'} <b>4. Publishing:</b> ${stepNum === 5 ? 'Published to Feed & Story' : (stepNum === 4 ? (subDetail || 'Publishing Reel & Story...') : 'Waiting (Reel & Story)')}`,
      ``,
      statusLine ? `<i>Status: ${statusLine}</i>` : ''
    ].filter(Boolean);

    try {
      // ── Step 1: Download Media ──────────────────────────────
      job = updateJobProgress(jobId, 'downloading', 'download_starting') || job;
      await this.updateTelegramProgress(job, renderStepperMsg(2, 'Downloading media & applying anti-duplicate transcode...'));

      let mediaPaths = [];
      let rawCaption = job?.caption || '';
      let sourceUploader = '';
      let mediaType = job?.media_type || 'reel';

      try {
        mediaPaths = JSON.parse(job?.media_paths || '[]');
      } catch (e) {
        mediaPaths = [];
      }

      const publicDir = path.join(__dirname, '..', '..', 'public');
      const filesExistOnDisk = mediaPaths.length > 0 && mediaPaths.every(p => {
        const cleanRel = (p || '').replace(/^[/\\]+/, '');
        return fs.existsSync(path.join(publicDir, cleanRel));
      });

      if (!filesExistOnDisk) {
        const dl = await downloadInstagramMedia(job.source_url);
        if (!dl.success || !dl.mediaPaths || dl.mediaPaths.length === 0) {
          throw new Error(dl.error || 'Failed to download media');
        }
        mediaPaths = dl.mediaPaths;
        mediaType = dl.mediaType;
        sourceUploader = dl.uploader;
        if (!rawCaption) rawCaption = dl.caption;

        console.log(`[Job Worker] 📦 Media downloaded for #${job.shortcode} as '${mediaType}'. Proceeding with pipeline.`);

        job = updateJobProgress(jobId, 'downloading', 'download_complete', {
          media_paths: mediaPaths,
          media_type: mediaType
        }) || job;
      }

      // If Watchtower discovered this post/reel from a tracked source account and downloader didn't return uploader,
      // recover the exact source page username from SQLite so brand-swapping always tracks the source page cleanly!
      if (!sourceUploader && job?.discovered_post_id) {
        try {
          const { getDb } = require('../database');
          const srcRow = getDb().prepare(
            'SELECT sa.username FROM discovered_posts dp JOIN source_accounts sa ON dp.source_account_id = sa.id WHERE dp.id = ?'
          ).get(job.discovered_post_id);
          if (srcRow?.username) {
            sourceUploader = srcRow.username;
            console.log(`[Job Worker] 🏷️ Recovered tracked source page username from Watchtower DB: @${sourceUploader}`);
          }
        } catch (_) {}
      }

      await this.updateTelegramProgress(job, renderStepperMsg(3, `1080p ${mediaType.toUpperCase()} ready. Generating viral caption...`));

      // ── Step 2: Build Caption ───────────────────────────────
      job = updateJobProgress(jobId, 'ready', 'caption_building') || job;
      let hookHeadline = job?.hook_headline || '';
      let finalCaption = '';

      // Check if this job inherits from an origin job (multi-page distribution network)
      if (!hookHeadline && job?.origin_job_id) {
        try {
          const origin = getPublishJobById(job.origin_job_id);
          if (origin && origin.hook_headline) {
            hookHeadline = origin.hook_headline;
            console.log(`[Job Worker] 🔗 Reusing master hook headline from origin Job #${job.origin_job_id}: "${hookHeadline}"`);
          }
        } catch (_) {}
      }

      const isInfluencerPage = Boolean(
        page.slug === 'cherry' ||
        page.is_ai_influencer ||
        page.page_type === 'ai_influencer' ||
        page.influencer_profile_id ||
        (page.handle && /cherry|influencer|avatar|model|persona/i.test(page.handle))
      );

      // Raw clean repost pages (e.g. @squid.roblox.tv) repost clean full-screen video/media
      // with zero framed borders, zero watermarks, and zero theme overlays — only proper caption & hashtags!
      const isRawRepostPage = Boolean(
        page.template_preset === 'raw_repost' ||
        page.brand_theme === 'raw_repost' ||
        page.slug === 'squad_roblox' ||
        page.slug === 'squid_roblox' ||
        (page.handle && /(?:squad|squid)\.?roblox/i.test(page.handle))
      );

      const isVideoEssay = !isInfluencerPage && !isRawRepostPage && page && (
        page.slug === 'cult_information' ||
        page.slug === 'flagship' ||
        page.id === 7 || String(page.id) === '7' ||
        page.handle?.includes('cult_information') ||
        page.template_preset === 'video_essay' ||
        page.brand_theme === 'electric_lime' ||
        page.content_type === 'feed_card' ||
        page.content_type === 'video-essay' ||
        page.theme === 'video_essay'
      );

      // Resolve videoPath safely to disk
      let localVideoPath = (mediaPaths && mediaPaths[0]) || '';
      if (localVideoPath && !fs.existsSync(localVideoPath)) {
        const cleanRel = localVideoPath.replace(/^[/\\]+/, '');
        const cand = path.join(__dirname, '..', '..', 'public', cleanRel);
        if (fs.existsSync(cand)) localVideoPath = cand;
      }

      // For video-essay (Cult Information) Reels, prioritize detecting the EXACT on-screen headline from the reel video
      if (isVideoEssay && mediaType === 'reel' && localVideoPath) {
        try {
          const { detectOnScreenHeadline } = require('./videoVisionService');
          const visionRes = await detectOnScreenHeadline(localVideoPath);
          if (visionRes && visionRes.found && visionRes.headline) {
            hookHeadline = visionRes.headline;
            console.log(`[Job Worker] 👁️ Set exact on-screen reel headline: "${hookHeadline}"`);
          }
        } catch (vErr) {
          console.warn(`[Job Worker] On-screen vision check notice: ${vErr.message}`);
        }
      }

      // For Carousels & Images, kick off AI caption generation concurrently so it overlaps with slide editing!
      let captionPromise = null;
      if (job?.caption && job.caption !== rawCaption) {
        finalCaption = job.caption;
      } else if (mediaType === 'carousel' || mediaType === 'image') {
        captionPromise = buildAiCaptionDetails({
          rawCaption,
          sourceUsername: sourceUploader,
          page,
          videoPath: localVideoPath,
          hookHeadline
        });
      } else {
        const copyDetails = await buildAiCaptionDetails({
          rawCaption,
          sourceUsername: sourceUploader,
          page,
          videoPath: localVideoPath,
          hookHeadline
        });
        finalCaption = copyDetails.caption;
        if (!hookHeadline) hookHeadline = copyDetails.hookHeadline || '';
      }

      if (!captionPromise) {
        job = updateJobProgress(jobId, 'ready', 'caption_ready', {
          caption: finalCaption,
          hook_headline: hookHeadline
        }) || job;
      }

      // ── Step 3: Meta Graph API Publishing (Feed first, then Story) ──
      job = updateJobProgress(jobId, 'publishing', 'meta_upload') || job;
      await this.updateTelegramProgress(job, renderStepperMsg(4, 'Uploading Feed container to Instagram...', '⏳ Ingesting Reel video...'));

      let lastProgressUpdate = 0;
      const onProgress = (step, current, total) => {
        if (step === 'polling') {
          const now = Date.now();
          if (now - lastProgressUpdate > 3000 || current === 1 || current === total) {
            lastProgressUpdate = now;
            this.updateTelegramProgress(
              job,
              renderStepperMsg(4, 'Processing media container on Instagram...', `⏳ Verifying Meta container (${current}/${total})...`)
            ).catch(() => {});
          }
        }
      };

      const autoPostStory = getSetting('auto_post_to_story', 'true') === 'true';

      let pubResult = null;
      let processedMediaPaths = [...mediaPaths];
      let feedVideoPath = mediaPaths[0];
      let savedTemplate = null;
      try {
        savedTemplate = getPageTemplate(page.id, page.template_slug || 'default') || getPageTemplate(page.id, 'default');
      } catch (_) {}
      const explicitTheme = savedTemplate?.template_type || page.template_slug || page.template_preset || page.brand_theme;
      let pageTheme = isInfluencerPage ? 'cherry' : resolvePageTheme(page, explicitTheme);
      let storyPromise = null;
      let carouselSwapSummary = '';

      if (mediaType === 'reel') {

        const themeLabels = {
          cherry: 'Cherry Rose-Gold Ambient',
          clubbing: 'Clubbing Cult Neon Green',
          movies: 'Cinematic Movie',
          video_essay: 'Editorial Video-Essay',
          news_broadcast: 'Dainik News Broadcast',
          gta6: 'GTA 6 Vice City',
          minimal: 'Minimalist Clean'
        };
        const themeLabel = themeLabels[pageTheme] || `${pageTheme} Preset`;
        const brandingMode = process.env.FEED_BRANDING_MODE || getSetting('feed_branding_mode') || 'frame';

        updateJobProgress(jobId, 'ready', 'rendering', {
          hook_headline: hookHeadline,
          edit_theme: pageTheme
        });

        // ── AI Influencer Avatar Transformation Layer ──
        if (isInfluencerPage && mediaPaths[0]) {
          try {
            const { transformReelToInfluencer, loadInfluencerProfile } = require('./aiInfluencerService');
            console.log(`[Job Worker] 🍒 Dedicated Cherry Influencer Pipeline active for ${page.handle}: Transforming video with persistent character identity...`);
            const profile = loadInfluencerProfile(page.influencer_profile_id || (page.slug === 'cherry' ? 'cherry' : page.handle) || 'cherry');
            const transformed = await transformReelToInfluencer(mediaPaths[0], profile, { page, hookHeadline });
            if (transformed?.videoPath) {
              const absTransformed = (path.isAbsolute(transformed.videoPath) && fs.existsSync(transformed.videoPath))
                ? transformed.videoPath
                : path.join(__dirname, '..', '..', 'public', transformed.videoPath.replace(/^[/\\]+/, ''));
              if (fs.existsSync(absTransformed)) {
                mediaPaths[0] = absTransformed;
                feedVideoPath = absTransformed;
                processedMediaPaths[0] = absTransformed;
                console.log(`[Job Worker] ✨ AI Influencer transformation complete: ${absTransformed}`);
              }
            }
          } catch (influencerErr) {
            console.warn(`[Job Worker] ⚠️ AI Influencer transformation notice: ${influencerErr.message}`);
          }
        }

        // Pre-Frame Video Brand Swap:
        // ONLY run when brandingMode !== 'frame' (unframed watermark mode)!
        // Skip completely on raw repost pages (e.g. @squid.roblox.tv) & influencer channels!
        if (!isInfluencerPage && !isRawRepostPage && brandingMode !== 'frame' && mediaPaths[0]) {
          try {
            const { brandSwapVideoSlide } = require('./carouselBrandSwapper');
            const vidSwap = await brandSwapVideoSlide(mediaPaths[0], {
              sourceUsername: sourceUploader || '',
              page,
              isCoverSlide: true
            });
            if (vidSwap && vidSwap.swapped && vidSwap.outputPath && fs.existsSync(vidSwap.outputPath)) {
              mediaPaths[0] = vidSwap.outputPath;
              feedVideoPath = vidSwap.outputPath;
              processedMediaPaths[0] = vidSwap.outputPath;
              console.log(`[Job Worker] 🎨 Pre-Frame Reel Brand & Theme Swap applied (${vidSwap.detections.length} mark(s), recolored=${Boolean(vidSwap.themeRecolor?.recolored)} -> ${vidSwap.themeAccent})`);
            }
          } catch (vidSwapErr) {
            console.warn(`[Job Worker] Pre-frame reel brand swap notice: ${vidSwapErr.message}`);
          }
        }

        // For influencer & raw-repost channels (e.g. @squid.roblox.tv), keep Feed Reel 100% full-screen clean video (no theme card or watermark)
        if (!isInfluencerPage && !isRawRepostPage && brandingMode === 'frame') {
          try {
            const { prepareVideoForFeedCard } = require('../utils/ffmpegHelper');
            console.log(`[Job Worker] 🎨 Applying ${themeLabel} Framed Template to Feed Reel for ${page.handle}...`);
            const framed = await prepareVideoForFeedCard(mediaPaths[0], {
              handle: page.handle,
              page,
              pageName: page.name,
              theme: pageTheme,
              hookHeadline,
              sourceUsername: sourceUploader,
              template: savedTemplate
            });
            if (framed) {
              const absCandidate = (path.isAbsolute(framed) && fs.existsSync(framed))
                ? framed
                : path.join(__dirname, '..', '..', 'public', framed.replace(/^[/\\]+/, ''));
              if (fs.existsSync(absCandidate)) {
                feedVideoPath = absCandidate;
                processedMediaPaths[0] = absCandidate;
              }
            }
          } catch (frameErr) {
            console.warn(`[Job Worker] Feed frame notice: ${frameErr.message}`);
          }
        } else if (!isInfluencerPage && !isRawRepostPage && brandingMode === 'watermark') {
          try {
            const { applyBrandedFeedOverlay } = require('../utils/ffmpegHelper');
            console.log(`[Job Worker] 🎨 Applying custom ${themeLabel} watermark to Reel for ${page.handle}...`);
            const branded = await applyBrandedFeedOverlay(mediaPaths[0], { handle: page.handle, theme: pageTheme, page });
            if (branded) {
              const absCandidate = (path.isAbsolute(branded) && fs.existsSync(branded))
                ? branded
                : path.join(__dirname, '..', '..', 'public', branded.replace(/^[/\\]+/, ''));
              if (fs.existsSync(absCandidate)) {
                feedVideoPath = absCandidate;
                processedMediaPaths[0] = absCandidate;
              }
            }
          } catch (wmErr) {
            console.warn(`[Job Worker] Watermark notice: ${wmErr.message}`);
          }
        }

        updateJobProgress(jobId, 'ready', 'render_complete', {
          edited_media_path: feedVideoPath,
          edit_theme: pageTheme,
          edit_meta: {
            theme: pageTheme,
            themeLabel,
            brandingMode,
            hookHeadline,
            originalVideo: mediaPaths[0],
            renderedVideo: feedVideoPath
          }
        });

        // Pipelined Companion Story Generation & Upload:
        // Launch Story processing concurrently with Feed Reel publishing to cut turnaround time in half!
        if (autoPostStory && (mediaPaths[0] || processedMediaPaths[0])) {
          console.log(`[Job Worker] 🚀 Pipelined Story publish launched concurrently for ${page.handle}...`);
          const storyVideoInput = feedVideoPath || processedMediaPaths[0] || mediaPaths[0];
          const storyImageInput = processedMediaPaths[0] || mediaPaths[0];
          storyPromise = publishStory({
            page,
            videoPath: mediaType === 'reel' ? storyVideoInput : null,
            imagePath: (mediaType === 'image' || mediaType === 'carousel') ? storyImageInput : null,
            hookHeadline
          }).catch(storyErr => {
            console.warn(`[Job Worker] ⚠️ Pipelined Story notice: ${storyErr.message}`);
            return null;
          });
        }

        pubResult = await publishReel({
          page,
          videoPath: feedVideoPath,
          caption: finalCaption,
          coverPath: null,
          onProgress
        });
      } else if (mediaType === 'carousel') {
        let carouselPaths = [...mediaPaths];
        if (!isInfluencerPage && !isRawRepostPage) {
          try {
            const { brandSwapCarouselSlides } = require('./carouselBrandSwapper');
            updateJobProgress(jobId, 'ready', 'rendering', { edit_theme: `${pageTheme}_brand_swap` });
            const [swapRes, copyDetails] = await Promise.all([
              brandSwapCarouselSlides(carouselPaths, {
                sourceUsername: sourceUploader || '',
                page,
                appendBrandedClosingSlide: false,
                topicHeadline: hookHeadline || '',
                rawCaption: rawCaption || finalCaption || ''
              }),
              captionPromise || Promise.resolve(null)
            ]);
            if (copyDetails) {
              finalCaption = copyDetails.caption;
              if (!hookHeadline) hookHeadline = copyDetails.hookHeadline || '';
              captionPromise = null;
              job = updateJobProgress(jobId, 'ready', 'caption_ready', { caption: finalCaption, hook_headline: hookHeadline }) || job;
            }
            if (swapRes && swapRes.mediaPaths && swapRes.mediaPaths.length > 0) {
              carouselPaths = swapRes.mediaPaths;
              processedMediaPaths = [...carouselPaths];
              const droppedCnt = swapRes.droppedPromoSlides?.length || 0;
              carouselSwapSummary = `${swapRes.swappedCount}/${carouselPaths.length} slides rebranded (${swapRes.themeAccent || 'brand'})${droppedCnt ? `, ${droppedCnt} promo slide blocked` : ''}`;
              console.log(`[Job Worker] 🎨 Carousel Brand & Theme Engine: ${carouselSwapSummary} -> ${page.handle}`);
            }
          } catch (swapErr) {
            console.warn(`[Job Worker] Carousel brand swap notice: ${swapErr.message}`);
          }
        }
        if (captionPromise) {
          const copyDetails = await captionPromise;
          finalCaption = copyDetails.caption;
          if (!hookHeadline) hookHeadline = copyDetails.hookHeadline || '';
          captionPromise = null;
          job = updateJobProgress(jobId, 'ready', 'caption_ready', { caption: finalCaption, hook_headline: hookHeadline }) || job;
        }
        // Launch Companion Story concurrently with Carousel Upload to eliminate sequential Story wait!
        if (autoPostStory && carouselPaths[0]) {
          const storyLead = carouselPaths[0];
          const isStoryVid = /\.(mp4|mov|webm|mkv)$/i.test(String(storyLead || ''));
          console.log(`[Job Worker] 🚀 Pipelined Carousel Story publish launched concurrently for ${page.handle}...`);
          storyPromise = publishStory({
            page,
            videoPath: isStoryVid ? storyLead : null,
            imagePath: !isStoryVid ? storyLead : null,
            hookHeadline
          }).catch(storyErr => {
            console.warn(`[Job Worker] ⚠️ Pipelined Carousel Story notice: ${storyErr.message}`);
            return null;
          });
        }
        if (carouselPaths.length >= 2) {
          pubResult = await publishCarousel({
            page,
            imagePaths: carouselPaths,
            caption: finalCaption,
            onProgress
          });
        } else if (carouselPaths.length === 1) {
          const onlyPath = carouselPaths[0];
          const isOnlyVid = /\.(mp4|mov|webm|mkv)$/i.test(String(onlyPath || ''));
          pubResult = isOnlyVid
            ? await publishReel({ page, videoPath: onlyPath, caption: finalCaption, coverPath: null, onProgress })
            : await publishImage({ page, imagePath: onlyPath, caption: finalCaption, onProgress });
        } else {
          throw new Error('Carousel has no publishable slides remaining after filtering');
        }
      } else {
        let singleImgPath = mediaPaths[0];
        if (!isInfluencerPage && !isRawRepostPage && singleImgPath) {
          try {
            const { brandSwapCarouselSlides } = require('./carouselBrandSwapper');
            updateJobProgress(jobId, 'ready', 'rendering', { edit_theme: `${pageTheme}_brand_swap` });
            const [swapRes, copyDetails] = await Promise.all([
              brandSwapCarouselSlides([singleImgPath], {
                sourceUsername: sourceUploader || '',
                page
              }),
              captionPromise || Promise.resolve(null)
            ]);
            if (copyDetails) {
              finalCaption = copyDetails.caption;
              if (!hookHeadline) hookHeadline = copyDetails.hookHeadline || '';
              captionPromise = null;
              job = updateJobProgress(jobId, 'ready', 'caption_ready', { caption: finalCaption, hook_headline: hookHeadline }) || job;
            }
            if (swapRes && swapRes.mediaPaths && swapRes.mediaPaths[0]) {
              singleImgPath = swapRes.mediaPaths[0];
              processedMediaPaths[0] = singleImgPath;
            }
          } catch (swapErr) {
            console.warn(`[Job Worker] Image brand swap notice: ${swapErr.message}`);
          }
        }
        if (captionPromise) {
          const copyDetails = await captionPromise;
          finalCaption = copyDetails.caption;
          if (!hookHeadline) hookHeadline = copyDetails.hookHeadline || '';
          captionPromise = null;
          job = updateJobProgress(jobId, 'ready', 'caption_ready', { caption: finalCaption, hook_headline: hookHeadline }) || job;
        }
        // Launch Companion Story concurrently with Single Image Upload!
        if (autoPostStory && singleImgPath) {
          console.log(`[Job Worker] 🚀 Pipelined Image Story publish launched concurrently for ${page.handle}...`);
          storyPromise = publishStory({
            page,
            videoPath: null,
            imagePath: singleImgPath,
            hookHeadline
          }).catch(storyErr => {
            console.warn(`[Job Worker] ⚠️ Pipelined Image Story notice: ${storyErr.message}`);
            return null;
          });
        }
        pubResult = await publishImage({
          page,
          imagePath: singleImgPath,
          caption: finalCaption,
          onProgress
        });
      }

      if (!pubResult || !pubResult.success || !pubResult.ig_media_id) {
        throw new Error(pubResult?.error || 'Publish did not return an Instagram media ID');
      }

      // ── Step 3b: Immediate Telegram Announcement for Feed Reel ────
      const publishedAt = pubResult.published_at || new Date().toISOString();
      job = updateJobProgress(jobId, 'published', 'live', {
        ig_media_id: pubResult.ig_media_id,
        permalink: pubResult.permalink,
        published_at: publishedAt,
        error: ''
      }) || job;

      // Update discovered_posts row if linked
      if (job?.discovered_post_id) {
        try {
          updateDiscoveredPost(job.discovered_post_id, { status: 'published' });
        } catch (e) {}
      }

      const mediaDisplayLabel = mediaType === 'carousel' ? 'Carousel' : (mediaType === 'image' ? 'Post' : 'Reel');
      const initialSuccessLines = [
        `⚡ <b>Agent 1 (Reposter Engine) Engaged:</b> <code>#${shortcode}</code>`,
        `📱 <b>Destination:</b> <code>${page.handle}</code> (${escapeHtml(page.name)})`,
        ``,
        `✅ <b>1. Ingest:</b> Cloud runner connected & active`,
        `✅ <b>2. Download & Brand:</b> ${carouselSwapSummary ? escapeHtml(carouselSwapSummary) : '1080p Media Transcoded'}`,
        `✅ <b>3. AI Hook & Copy:</b> Viral Caption & Hooks Ready`,
        `✅ <b>4. Publishing:</b> Feed ${mediaDisplayLabel} Published Live`,
        autoPostStory ? `⏳ <i>Finalizing companion Instagram Story...</i>` : '',
        ``,
        `🎉 <b>Published Live to Instagram!</b>`,
        `🌐 <b>Live ${mediaDisplayLabel}:</b> <a href="${pubResult.permalink}">${pubResult.permalink}</a>`,
        ``,
        `📝 <b>Instagram Post Caption:</b>`,
        `<blockquote>${escapeHtml(finalCaption)}</blockquote>`
      ].filter(Boolean);

      await this.updateTelegramProgress(job, initialSuccessLines);
      console.log(`[Job Worker] ✅ Feed Reel live at: ${pubResult.permalink}`);

      // ── Step 3c: Finalize Pipelined Instagram Story ──
      let storyResult = null;
      if (storyPromise) {
        try {
          storyResult = await storyPromise;
        } catch (storyErr) {
          console.warn(`[Job Worker] ⚠️ Instagram Story finalize notice: ${storyErr.message}`);
        }
      } else if (autoPostStory && (mediaPaths[0] || processedMediaPaths[0])) {
        try {
          console.log(`[Job Worker] 🌟 Publishing Instagram Story for ${page.handle}...`);
          const primaryStoryMedia = processedMediaPaths[0] || mediaPaths[0];
          const isStoryMediaVideo = mediaType === 'reel' || /\.(mp4|mov|webm|mkv)$/i.test(String(primaryStoryMedia || ''));
          const storyVideoInput = mediaType === 'reel' ? (feedVideoPath || primaryStoryMedia) : primaryStoryMedia;
          storyResult = await publishStory({
            page,
            videoPath: isStoryMediaVideo ? storyVideoInput : null,
            imagePath: !isStoryMediaVideo ? primaryStoryMedia : null,
            hookHeadline
          });
        } catch (storyErr) {
          console.warn(`[Job Worker] ⚠️ Instagram Story fallback notice: ${storyErr.message}`);
        }
      }

      if (storyResult?.success) {
        console.log(`[Job Worker] ✅ Instagram Story published live! Story Media ID: ${storyResult.ig_media_id}`);
        job = updateJobProgress(jobId, 'published', 'live', {
          story_ig_media_id: storyResult.ig_media_id || '',
          story_published_at: storyResult.published_at || null,
          story_status: 'published'
        }) || job;

        const finalSuccessLines = [
          `⚡ <b>Agent 1 (Reposter Engine) Engaged:</b> <code>#${shortcode}</code>`,
          `📱 <b>Destination:</b> <code>${page.handle}</code> (${escapeHtml(page.name)})`,
          ``,
          `✅ <b>1. Ingest:</b> Cloud runner connected & active`,
          `✅ <b>2. Download:</b> 1080p Media Transcoded`,
          `✅ <b>3. AI Hook & Copy:</b> Viral Caption & Hooks Ready`,
          `✅ <b>4. Publishing:</b> Reel & Story Published Live`,
          ``,
          `🎉 <b>Published Live to Instagram!</b>`,
          `🌐 <b>Live Reel:</b> <a href="${pubResult.permalink}">${pubResult.permalink}</a>`,
          `🌟 <b>Story:</b> <a href="${storyResult.story_url}">View on Instagram Story</a>`,
          ``,
          `📝 <b>Instagram Post Caption:</b>`,
          `<blockquote>${escapeHtml(finalCaption)}</blockquote>`
        ].filter(Boolean);

        await this.updateTelegramProgress(job, finalSuccessLines);
      }

      console.log(`[Job Worker] ✅ Job #${job.id} completed! Live at: ${pubResult.permalink}`);

      // ── Step 3d: Standalone Audible Lock-Screen Push Notification ──
      // Telegram does NOT ring or vibrate for edited messages.
      // We send a fresh, standalone message to guarantee the user's phone chimes on their lock screen even when asleep!
      try {
        const { getSetting } = require('../database');
        const alertChatId = job.telegram_chat_id || getSetting('telegram_chat_id') || process.env.TELEGRAM_CHAT_ID;
        if (alertChatId) {
          const alertMsg =
            `🎉 <b>REEL IS LIVE ON INSTAGRAM!</b>\n\n` +
            `📱 <b>Channel:</b> <code>${page.handle}</code> (${escapeHtml(page.name)})\n` +
            `🌐 <b>Live Reel:</b> <a href="${pubResult.permalink}">${pubResult.permalink}</a>\n\n` +
            `💡 <i>Autonomous cloud execution complete — posted while phone was locked.</i>`;
          await notifier.sendTelegramMessage(alertChatId, alertMsg, { disable_notification: false }).catch(() => {});
        }
      } catch (pushErr) {
        console.warn(`[Job Worker] Push alert notice: ${pushErr.message}`);
      }

      // v8 Multi-Tenant Distribution Trigger:
      // If this page belongs to any interconnected distribution groups, fan out to sibling pages!
      try {
        const { planDistribution } = require('./distributionPlanner');
        planDistribution(job.id).catch(distErr => {
          console.warn(`[Job Worker] Distribution fan-out notice on job #${job.id}:`, distErr.message);
        });
      } catch (distE) {}

    } catch (err) {
      console.error(`[Job Worker Error] Job #${job?.id || jobId} failed: ${err.message}`);
      const attempts = ((job && job.attempts) || 0) + 1;
      const isTransient = /ECONNRESET|ETIMEDOUT|timeout|502|503|504|2207001|2207003|2207052|could not be fetched/i.test(err.message);

      if (isTransient && attempts < 3) {
        console.log(`[Job Worker] ⚠️ Transient error on #${job?.id || jobId}. Re-queuing (attempt ${attempts}/3)...`);
        job = updateJobProgress(jobId, 'queued', 'retry_wait', {
          attempts,
          error: `Transient error (attempt ${attempts}): ${err.message}`
        }) || job;
      } else {
        job = updateJobProgress(jobId, 'failed', 'failed', {
          attempts,
          error: err.message
        }) || job;

        // Record notification flag so GitHub Actions failure step doesn't overwrite it
        try {
          const fs = require('fs');
          const dataDir = path.join(__dirname, '..', '..', 'data');
          if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
          fs.writeFileSync(path.join(dataDir, '.telegram_error_notified'), err.message || 'Error');
        } catch (e) {}

        const cleanErr = escapeHtml(err.message);
        const isTokenInvalid = /OAuthException|access token|Session has expired|invalidated because the user changed their password|Code 190|OAuth/i.test(err.message) || err.metaCode === 190;
        const isAgeRestricted = /age[- ]restricted|under 18|limits on who can see/i.test(err.message);
        const isPrivate = /private/i.test(err.message);

        let guidance = '';
        let tip = '💡 <i>Tip: Please ensure the reel is from a public creator and does not have 18+ age restrictions.</i>';

        if (isTokenInvalid) {
          guidance = '\n\n🔑 <b>Meta Access Token Expired/Revoked:</b>\nInstagram session was invalidated (e.g. because account password was changed or session expired). Please generate a fresh token in Meta Developer Portal and update it in Pages Settings or GitHub Secrets.';
          tip = '💡 <i>Tip: Generate a fresh token in Meta Developer Portal, update it in Pages Settings or GitHub Secrets, then tap Retry Now.</i>';
        } else if (isAgeRestricted) {
          guidance = '\n\n🔞 <b>Age-Gated Content:</b> The creator set an 18+ audience limit on this reel. Instagram blocks public downloads for age-gated reels.';
        } else if (isPrivate) {
          guidance = '\n\n🔒 <b>Private Account:</b> Instagram blocks access to private accounts. OmniStudio only processes public reels.';
        } else {
          tip = '💡 <i>Tip: Check target account status or try a different public reel.</i>';
        }

        // Surface exact failure in Telegram with Retry button
        const notifyJob = job || { id: jobId, page_id: page.id, agent: 'reposter' };
        await this.updateTelegramProgress(notifyJob, [
          `❌ <b>Publishing Could Not Be Completed</b>`,
          `📱 <b>Destination:</b> ${escapeHtml(page.name)} (<code>${page.handle}</code>)`,
          `🔗 <b>Reel:</b> <code>#${shortcode}</code>`,
          ``,
          `⚠️ <b>Reason:</b> ${cleanErr}${guidance}`,
          ``,
          tip
        ], {
          inline_keyboard: [
            [{ text: '🔁 Retry Now', callback_data: `post:${page.id}:${shortcode}` }]
          ]
        });
      }
    }
  }
}

const jobWorkerPool = new JobWorkerPool();

module.exports = jobWorkerPool;
