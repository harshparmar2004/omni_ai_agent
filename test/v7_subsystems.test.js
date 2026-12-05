const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { getDb, getPages, getSourceAccounts, listPublishJobs, getSetting } = require('../src/database');
const { buildCaption, cleanRawCaption, extractHashtags } = require('../src/core/captionBuilder');
const { enqueueJob, getJob, listJobs, updateJobProgress, deleteJob } = require('../src/core/jobQueue');
const { maskToken } = require('../src/core/tokenManager');
const { evaluateAndSelectPosts } = require('../src/agents/watchtower/selector');

test('OmniStudio v7 Subsystems Test Suite', async (t) => {
  await t.test('1. Database v7 Schema Integrity', () => {
    const db = getDb();
    assert.ok(db, 'Database should be initialized');

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
    const expectedTables = ['pages', 'source_accounts', 'discovered_posts', 'publish_jobs', 'agent_runs', 'settings'];
    for (const tbl of expectedTables) {
      assert.ok(tables.includes(tbl), `Table ${tbl} should exist in v7 schema`);
    }

    const pages = getPages();
    assert.ok(Array.isArray(pages), 'getPages should return an array');
    assert.ok(pages.length > 0, 'Should have at least 1 migrated target page');
    const primary = pages.find(p => p.slug === 'gta6' || p.username === 'gta6_updates_007');
    assert.ok(primary, 'Primary target page @gta6_updates_007 must exist');

    const sources = getSourceAccounts();
    assert.ok(Array.isArray(sources), 'getSourceAccounts should return an array');
  });

  await t.test('2. Core Caption Builder & Attribution Sanitization', () => {
    const rawCaption = "🔥 GTA 6 Trailer Breakdown! Link in bio for full video!! Comment LINK below to get the secret doc! DM me NOW! #gta6 #gaming #gta6";
    const built = buildCaption({
      rawCaption,
      sourceUsername: 'rockstargames',
      page: {
        attribution_enabled: 1,
        slug: 'gta6',
        handle: '@gta6_updates_007',
        default_hashtags: '#rockstargames #gtavi'
      }
    });

    assert.ok(built, 'Should generate caption');
    assert.ok(!built.includes('@rockstargames'), 'Zero Credits Rule: Should not include external attribution');
    assert.ok(!built.toLowerCase().includes('comment link'), 'Should strip spam comment CTA');
    assert.ok(!built.toLowerCase().includes('dm me now'), 'Should strip spam DM CTA');
    assert.ok(built.includes('#gta6'), 'Should preserve relevant hashtags');
    assert.ok(built.includes('#rockstargames'), 'Should append page default hashtags');
    assert.ok(built.length <= 2200, 'Must not exceed Meta 2200 char limit');
  });

  await t.test('3. Core Token Manager Security & Masking', () => {
    const sampleToken = 'IGAAYJvfGkRZCRBZAFpwOTN2ZAE8abcdef';
    const masked = maskToken(sampleToken);
    assert.ok(masked.startsWith('IGAA...'), 'Should mask token securely with prefix');
    assert.ok(masked.endsWith('cdef'), 'Should preserve last 4 chars');
    assert.ok(!masked.includes('OTN2ZAE8'), 'Must hide internal secret characters');
    assert.equal(maskToken(''), '');
  });

  await t.test('4. Watchtower Selector Functionality', async () => {
    const { selectDualLaneLatestWinners } = require('../src/agents/watchtower/selector');
    assert.equal(typeof evaluateAndSelectPosts, 'function', 'evaluateAndSelectPosts must be an exported function');
    assert.equal(typeof selectDualLaneLatestWinners, 'function', 'selectDualLaneLatestWinners must be exported');

    // Verify Per-Account Latest-5 + Separate Post/Reel balancing when Reels are behind (4 Posts, 0 Reels today)
    const now = Date.now();
    const mockCandidates = [
      { id: 1, source_username: 'technology', media_type: 'carousel', shortcode: 'P1', postTimeMs: now - 1000, isFresh: true },
      { id: 2, source_username: 'evolving.ai', media_type: 'carousel', shortcode: 'P2', postTimeMs: now - 2000, isFresh: true },
      { id: 3, source_username: 'theaifocus', media_type: 'reel', shortcode: 'R1', postTimeMs: now - 3000, isFresh: true },
      { id: 4, source_username: 'artificialintelligenceee', media_type: 'reel', shortcode: 'R2', postTimeMs: now - 4000, isFresh: true }
    ];
    const picked = selectDualLaneLatestWinners(mockCandidates, 4, { posts24h: 4, reels24h: 0 }, 5);
    assert.equal(picked.winners.length, 4, 'Should pick all 4 balanced slots');
    assert.equal(picked.winners[0].isReel, true, 'Must prioritize Reel first when reels24h <= posts24h');
    assert.equal(picked.selectedReels, 2, 'Must select 2 Reels');
    assert.equal(picked.selectedPosts, 2, 'Must select 2 Posts');
    assert.equal(new Set(picked.winners.map(w => w.source_username)).size, 4, 'Must cover all 4 distinct source accounts');
  });

  await t.test('5. Shared Publishing Core Job Queue Operations', async () => {
    const testShortcode = 'TEST_SC_' + Date.now();
    const enqueueRes = await enqueueJob({
      agent: 'reposter',
      pageId: 1,
      shortcode: testShortcode,
      sourceUrl: `https://www.instagram.com/reel/${testShortcode}/`,
      caption: 'Unit Test Reel #test',
      status: 'pending_review'
    });

    assert.ok(enqueueRes.job?.id, 'Should return enqueued job id');
    const jobId = enqueueRes.job.id;

    const retrieved = getJob(jobId);
    assert.equal(retrieved.shortcode, testShortcode);
    assert.equal(retrieved.status, 'pending_review');

    // Update progress
    updateJobProgress(jobId, 'queued', 'approved');
    const updated = getJob(jobId);
    assert.equal(updated.status, 'queued');
    assert.equal(updated.current_step, 'approved');

    // Clean up test job
    deleteJob(jobId);
    assert.equal(getJob(jobId), undefined);
  });

  await t.test('6. Clubbing Cult Universal Neon Green Aesthetic Template & Caption Formatting', async () => {
    const { generateFeedPostOverlay, generateStoryOverlay, generateFeedWatermark } = require('../src/utils/ffmpegHelper');
    const fs = require('fs');

    // 1. Caption Builder
    const rawCaption = "Wildest festival drop ever at Tomorrowland! Follow @tomorrowland for more! Comment TRACK for link. #rave #edm";
    const built = buildCaption({
      rawCaption,
      sourceUsername: 'tomorrowland',
      page: {
        id: 3,
        slug: 'clubbing',
        name: 'Clubbing Cult',
        handle: '@clubbingcult'
      }
    });

    assert.ok(built.includes('@clubbingcult'), 'Should include Clubbing Cult handle');
    assert.ok(built.includes('Rate this track/set'), 'Should include clubbing engagement prompt');
    assert.ok(built.includes('party crew'), 'Should include clubbing save CTA');
    assert.ok(built.includes('#clubbing'), 'Should include #clubbing hashtag');
    assert.ok(!built.includes('@tomorrowland'), 'Should strip competitor mention');

    // 2. 9:16 Vertical Cyberpunk HUD Template: Full-Scale Exact 9:16 Ratio & @clubbingcult at Top
    const vPath = await generateFeedPostOverlay('clubbingcult', {
      cardX: 126, cardY: 215, cardW: 828, cardH: 1472, isVertical: true, theme: 'clubbing'
    });
    assert.ok(fs.existsSync(vPath), 'Vertical cyber overlay must exist');
    assert.ok(fs.statSync(vPath).size > 10000, 'Vertical cyber overlay must be valid PNG');

    // 3. 16:9 Landscape Adaptive Cyberpunk HUD Template
    const lPath = await generateFeedPostOverlay('clubbingcult', {
      cardX: 80, cardY: 701, cardW: 920, cardH: 518, isVertical: false, theme: 'clubbing'
    });
    assert.ok(fs.existsSync(lPath), 'Landscape cyber overlay must exist');

    // 4. 1:1 Square Adaptive Cyberpunk HUD Template
    const sqPath = await generateFeedPostOverlay('clubbingcult', {
      cardX: 110, cardY: 530, cardW: 860, cardH: 860, isVertical: false, theme: 'clubbing'
    });
    assert.ok(fs.existsSync(sqPath), 'Square cyber overlay must exist');

    // 5. Story Card Overlay
    const sPath = generateStoryOverlay('clubbingcult', {
      cardX: 72, cardY: 240, cardW: 936, cardH: 1440, theme: 'clubbing'
    });
    assert.ok(fs.existsSync(sPath), 'Story overlay must exist');

    // 6. Branded Watermark Badge
    const wmPath = generateFeedWatermark('clubbingcult', { theme: 'clubbing' });
    assert.ok(fs.existsSync(wmPath), 'Watermark badge must exist');
  });

  await t.test('7. Cloud Runner & Container Initialization Latency Optimization', () => {
    const { hasDirectCloudflared } = require('../src/core/tunnelService');
    assert.equal(typeof hasDirectCloudflared, 'function', 'hasDirectCloudflared helper must be exported');
    const directAvailable = hasDirectCloudflared();
    assert.equal(typeof directAvailable, 'boolean', 'hasDirectCloudflared must return a boolean without throwing');

    // Verify Docker & Cloud Run deployment manifests
    const dockerfilePath = path.join(__dirname, '..', 'Dockerfile');
    const dockerignorePath = path.join(__dirname, '..', '.dockerignore');
    const deployScriptPath = path.join(__dirname, '..', 'deploy-cloudrun.sh');

    assert.ok(fs.existsSync(dockerfilePath), 'Dockerfile must exist');
    assert.ok(fs.existsSync(dockerignorePath), '.dockerignore must exist');
    assert.ok(fs.existsSync(deployScriptPath), 'deploy-cloudrun.sh must exist');

    const dockerContent = fs.readFileSync(dockerfilePath, 'utf8');
    assert.ok(dockerContent.includes('cloudflared'), 'Dockerfile must pre-bake native cloudflared');
    assert.ok(dockerContent.includes('yt-dlp'), 'Dockerfile must pre-bake yt-dlp');
    assert.ok(dockerContent.includes('server.js'), 'Dockerfile must boot server.js');

    // Verify GitHub Actions workflows contain node_modules caching and direct cloudflared
    const repostJobPath = path.join(__dirname, '..', '.github', 'workflows', 'repost-job.yml');
    const cronJobPath = path.join(__dirname, '..', '.github', 'workflows', 'watchtower-cron.yml');

    const repostYml = fs.readFileSync(repostJobPath, 'utf8');
    assert.ok(repostYml.includes('node-cache'), 'repost-job.yml must cache node_modules');
    assert.ok(repostYml.includes('cloudflared'), 'repost-job.yml must install native cloudflared');
    assert.ok(repostYml.includes('pip-cache'), 'repost-job.yml must cache pip packages');

    const cronYml = fs.readFileSync(cronJobPath, 'utf8');
    assert.ok(cronYml.includes('node-cache'), 'watchtower-cron.yml must cache node_modules');
    assert.ok(cronYml.includes('cloudflared'), 'watchtower-cron.yml must install native cloudflared');
  });

  await t.test('8. Dedicated Cult Information Video-Essay Template & Automated Copywriting Engine', async () => {
    const { generateFeedPostOverlay, generateEvolvingAiOverlay } = require('../src/utils/ffmpegHelper');
    const { buildAiCaptionDetails, buildCaption } = require('../src/core/captionBuilder');
    const { getPageBySlug } = require('../src/database');
    const fs = require('fs');

    // 1. Verify Page Schema Seed
    const cultPage = getPageBySlug('cult_information') || getPageBySlug('ai_curation');
    assert.ok(cultPage, 'cult_information page must exist in database');
    assert.equal(cultPage.handle, '@cult_information');
    assert.equal(cultPage.name, 'Cult Information');

    // 2. Caption & Viral Hook Builder
    const rawCaption = "Nvidia announces next-gen Blackwell Ultra GPU with 288GB HBM3e memory. Follow @nvidia for more info! Link in bio. #tech #ai";
    const details = await buildAiCaptionDetails({
      rawCaption,
      sourceUsername: 'nvidia',
      page: cultPage
    });

    assert.ok(details.caption, 'Should produce video-essay caption');
    assert.ok(details.hookHeadline, 'Should generate a viral hook headline');
    assert.ok(details.caption.includes('@cult_information'), 'Should include Cult Information handle');
    assert.ok(details.caption.includes('Follow @cult_information for daily mind-blowing tech, history, untold phenomena & deep knowledge.'), 'Should include clean single-line Cult follow CTA');
    assert.ok(!details.caption.includes('Save this reel'), 'Should omit repetitive save-CTA spam lines on Cult Information');
    assert.ok(!details.caption.includes('@nvidia'), 'Zero credits: should strip competitor handle');

    // 3. Cult Information 1080x1920 Video-Essay Overlay Generation with Highlighted Words
    const overlayPath = await generateFeedPostOverlay('cult_information', {
      cardX: 0,
      cardY: 656,
      cardW: 1080,
      cardH: 608,
      isVertical: false,
      theme: 'video_essay',
      page: cultPage,
      hookHeadline: "NVIDIA Just Unveiled The World's First **1-Million-Token** Neural Supercluster"
    });

    assert.ok(fs.existsSync(overlayPath), 'Cult Information overlay file must exist');
    assert.ok(fs.statSync(overlayPath).size > 10000, 'Overlay PNG must be a valid non-empty graphic');
  });

  await t.test('9. Decimal-Safe Headline Preservation & Competitor Letterbox Detection', async () => {
    const { isLetterboxedReel } = require('../src/utils/ffmpegHelper');
    const { buildAiCaptionDetails } = require('../src/core/captionBuilder');
    const { getPageBySlug } = require('../src/database');

    const cultPage = getPageBySlug('cult_information') || { name: 'Cult Information', handle: '@cult_information' };

    // 1. Decimal number preservation in headline ($12.93 BILLION)
    const captionWithDecimals = "NVIDIA is spending $12.93 BILLION on next-generation AI hardware. Link in bio! #tech";
    const details1 = await buildAiCaptionDetails({
      rawCaption: captionWithDecimals,
      sourceUsername: 'techinsider',
      page: cultPage
    });

    assert.ok(details1.hookHeadline.includes('12.93'), 'Must preserve decimal number 12.93 and not truncate at period');
    assert.ok(!details1.hookHeadline.endsWith('$12'), 'Must not truncate at $12');

    // 2. Decimal number preservation ($1.12)
    const captionWithDecimals2 = "OpenAI slashed API inference prices down to $1.12 per million tokens. #ai";
    const details2 = await buildAiCaptionDetails({
      rawCaption: captionWithDecimals2,
      sourceUsername: 'openai',
      page: cultPage
    });

    assert.ok(details2.hookHeadline.includes('1.12'), 'Must preserve decimal number 1.12 and not truncate at period');
    assert.ok(!details2.hookHeadline.endsWith('$1'), 'Must not truncate at $1');

    // 3. Auto-highlighting formatting
    assert.ok(details1.hookHeadline.includes('**'), 'Hook headline should contain highlighted keywords with **');

    // 4. Competitor Letterbox Detection Export
    assert.equal(typeof isLetterboxedReel, 'function', 'isLetterboxedReel must be an exported function');
  });

  await t.test('10. Video Vision Service & On-Screen Reel OCR Subsystem', async () => {
    const { extractSnapshotFrame, detectOnScreenHeadline } = require('../src/core/videoVisionService');
    const { generateFeedPostOverlay } = require('../src/utils/ffmpegHelper');
    const fs = require('fs');

    assert.equal(typeof extractSnapshotFrame, 'function', 'extractSnapshotFrame must be exported');
    assert.equal(typeof detectOnScreenHeadline, 'function', 'detectOnScreenHeadline must be exported');

    // Handle missing or invalid video path safely
    const missingRes = await detectOnScreenHeadline('/non/existent/video.mp4');
    assert.equal(missingRes.found, false);
    assert.equal(missingRes.reason, 'file_not_found');

    // Verify 740px deep blackout overlay generation for competitor text elimination
    const deepOverlay = await generateFeedPostOverlay('cult_information', {
      cardX: 0,
      cardY: 740,
      cardW: 1080,
      cardH: 680,
      isVertical: true,
      theme: 'video_essay',
      hookHeadline: "Scientists Made The First **Living Thing** Built For **Mars**"
    });

    assert.ok(fs.existsSync(deepOverlay), 'Deep blackout overlay file must exist');
    assert.ok(fs.statSync(deepOverlay).size > 10000, 'Deep blackout overlay must be non-empty PNG');
  });

  await t.test('11. Deterministic Active Video Auto-Cropper & Competitor Text Elimination', async () => {
    const { detectActiveVideoBounds, generateEvolvingAiOverlay } = require('../src/utils/ffmpegHelper');
    const { createCanvas } = require('@napi-rs/canvas');
    const fs = require('fs');

    assert.equal(typeof detectActiveVideoBounds, 'function', 'detectActiveVideoBounds must be an exported function');

    // 1. Safe handling on missing file
    const safeRes = await detectActiveVideoBounds('/non/existent/video.mp4');
    assert.equal(safeRes.isLetterboxed, false);
    assert.equal(safeRes.startY, 0);

    // 2. Synthetic letterboxed video test frame (1080x1920 with 16:9 video at Y=656 to 1264 and text lines at Y=230)
    const testCanvas = createCanvas(1080, 1920);
    const ctx = testCanvas.getContext('2d');
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 1080, 1920);

    // Floating text span (simulating competitor title: 20px high)
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(100, 230, 400, 20);

    // Active video footage span (simulating 16:9 video: 608px high, rich brightness and colors)
    ctx.fillStyle = '#4488AA';
    ctx.fillRect(0, 656, 1080, 608);

    const tmpFrame = path.join(__dirname, 'temp_test_letterbox_frame.png');
    fs.writeFileSync(tmpFrame, testCanvas.toBuffer('image/png'));

    try {
      const bounds = await detectActiveVideoBounds(tmpFrame);
      assert.equal(bounds.isLetterboxed, true, 'Must detect letterboxing');
      assert.ok(bounds.height >= 550 && bounds.height <= 650, `Detected video height should be ~608px, got ${bounds.height}`);
      assert.ok(bounds.startY >= 640 && bounds.startY <= 670, `Detected startY should be ~656px, got ${bounds.startY}`);
      // Assert that the floating text at Y=230 was completely excluded from the video bounds!
      assert.ok(bounds.startY > 300, 'Floating text at Y=230 must be excluded from active video bounds');
    } finally {
      if (fs.existsSync(tmpFrame)) fs.unlinkSync(tmpFrame);
    }
  });

  await t.test('12. Dynamic Cult Electric Lime Color Highlighting Across Short & Long Reel Headlines', () => {
    const { parseHeadlineTokens } = require('../src/utils/ffmpegHelper');

    // 1. Low word count (5 words): must highlight 2 words (~40%)
    const shortHeadline = 'Brain Chips Are Now Reality';
    const shortTokens = parseHeadlineTokens(shortHeadline);
    const shortHighlights = shortTokens.filter(t => t.highlight);
    assert.equal(shortHighlights.length, 2, '5-word headline must have 2 words highlighted in Cult color theme');

    // 2. Medium word count (7 words): must highlight 3 words (~43%)
    const medHeadline = 'Mystery Of The 2000-Year-Old Greek Computer Solved';
    const medTokens = parseHeadlineTokens(medHeadline);
    const medHighlights = medTokens.filter(t => t.highlight);
    assert.equal(medHighlights.length, 3, '7-word headline must have 3 words highlighted in Cult color theme');

    // 3. Standard headline with explicit markup but only 1 highlighted word: must augment to 4 words (~36%)
    const singleMarked = 'These Robotic Arms Are powered by **Algae**. Watch How They Move';
    const singleTokens = parseHeadlineTokens(singleMarked);
    const singleHighlights = singleTokens.filter(t => t.highlight);
    assert.equal(singleHighlights.length, 4, '11-word headline must augment to 4 words highlighted in Cult color theme');
    assert.ok(singleHighlights.some(t => t.text.includes('Algae')), 'Must preserve original highlighted word');
    assert.ok(singleHighlights.some(t => t.text.includes('Robotic')), 'Must augment with high-impact keyword Robotic');

    // 4. Long headline (17 words): must highlight 6 words in Cult color theme
    const longHeadline = 'China Built The World\'s First AI Hospital Town Where Patients Are Treated By Robots In Real Time';
    const longTokens = parseHeadlineTokens(longHeadline);
    const longHighlights = longTokens.filter(t => t.highlight);
    assert.equal(longHighlights.length, 6, '17-word headline must highlight 6 words in Cult color theme');

    // 5. No consecutive 3-word highlight run (max run <= 2) to maintain typography aesthetics
    for (let i = 0; i < longTokens.length - 2; i++) {
      const threeInARow = longTokens[i].highlight && longTokens[i + 1].highlight && longTokens[i + 2].highlight;
      assert.ok(!threeInARow, 'Must never create 3 consecutive highlighted words in a row');
    }
  });

  await t.test('13. Foolproof Headline Asterisk Elimination & Tabular Spec Sheet Debris Rejection', () => {
    const { parseHeadlineTokens } = require('../src/utils/ffmpegHelper');

    // 1. Problem string from screenshot: glued asterisks and quad stars must NEVER leak into token text
    const problemInput = 'Claude Fable **5.2** Claude Opus **5.5** **$81.10** **1** hs**56m****52s** **$45.97** **3** h **11m** **26s**';
    const tokens = parseHeadlineTokens(problemInput);

    // Assert that NO token contains any asterisk characters
    for (const token of tokens) {
      assert.ok(!token.text.includes('*'), `Token "${token.text}" must NOT contain any asterisks`);
      assert.ok(token.text.length > 0, 'Token text must not be empty');
    }

    // 2. Assert that hs, 56m, and 52s are separated into clean individual tokens
    const tokenTexts = tokens.map(t => t.text);
    assert.ok(tokenTexts.includes('hs'), 'Must extract hs as separate token');
    assert.ok(tokenTexts.includes('56m'), 'Must extract 56m as separate token');
    assert.ok(tokenTexts.includes('52s'), 'Must extract 52s as separate token');

    // 3. Stray asterisks or triple stars
    const strayInput = '***Breaking News*** with stray ** asterisks * everywhere';
    const strayTokens = parseHeadlineTokens(strayInput);
    for (const token of strayTokens) {
      assert.ok(!token.text.includes('*'), `Stray token "${token.text}" must not contain any asterisks`);
    }
  });

  await t.test('14. Interactive Destination Page Selection Keyboard & Callback Routing', async () => {
    const handler = require('../api/telegram-webhook');
    const { buildPageSelectionKeyboard, getPagesList } = handler;

    const pages = await getPagesList();
    const shortcode = 'TEST_SHORTCODE_123';
    const keyboard = buildPageSelectionKeyboard(shortcode, pages);

    // 1. Must generate a 2-column grid of target pages plus a cancel button
    assert.ok(Array.isArray(keyboard), 'Keyboard must be an array of rows');
    assert.ok(keyboard.length >= 3, 'Must have at least 2 rows of pages plus 1 cancel row');

    // Flatten buttons
    const allButtons = keyboard.flat();
    assert.ok(allButtons.some(b => b.text.includes('Cult Information') && b.callback_data === `post:4:${shortcode}`), 'Cult Information button must exist');
    assert.ok(allButtons.some(b => b.text.includes('Movie Series 365') && b.callback_data === `post:2:${shortcode}`), 'Movie Series 365 button must exist');
    assert.ok(allButtons.some(b => b.text.includes('GTA 6') && b.callback_data === `post:1:${shortcode}`), 'GTA 6 button must exist');
    assert.ok(allButtons.some(b => b.text.includes('Clubbing Cult') && b.callback_data === `post:3:${shortcode}`), 'Clubbing Cult button must exist');
    assert.ok(allButtons.some(b => b.text.includes('Cancel') && b.callback_data === `cancel:${shortcode}`), 'Cancel button must exist');

    // 2. Inbound reel link without explicit page MUST prompt for page selection, not auto-dispatch to page 4
    let jsonResult = null;
    let statusCode = null;
    const mockRes = {
      status(code) {
        statusCode = code;
        return {
          json(payload) {
            jsonResult = payload;
            return payload;
          }
        };
      }
    };
    const mockReq = {
      method: 'POST',
      body: {
        update_id: 99999,
        message: {
          message_id: 1234,
          chat: { id: 5443723531 },
          from: { id: 5443723531, username: 'testuser' },
          text: 'https://www.instagram.com/reel/DgFnrysA-Uk/'
        }
      }
    };
    await handler(mockReq, mockRes);
    assert.strictEqual(statusCode, 200);
    assert.strictEqual(jsonResult?.ok, true);
    assert.strictEqual(jsonResult?.prompt_page_selection, true, 'Must prompt for page selection when reel link is sent');
    assert.strictEqual(jsonResult?.shortcode, 'DgFnrysA-Uk');
  });

  await t.test('15. Extended Meta Container Polling & Audible Lock-Screen Notifications', () => {
    const publisherCode = fs.readFileSync(path.join(__dirname, '../src/core/publisher.js'), 'utf8');
    const jobWorkerCode = fs.readFileSync(path.join(__dirname, '../src/core/jobWorker.js'), 'utf8');
    const repostSingleCode = fs.readFileSync(path.join(__dirname, '../scripts/repost_single.js'), 'utf8');

    // 1. Extended Container Polling to 80 attempts (~180s)
    assert.ok(publisherCode.includes('maxAttempts = 80'), 'Meta container polling must support up to 80 attempts');
    assert.ok(publisherCode.includes('delay = attempts < 5 ? 1500 : (attempts < 25 ? 2000 : 3000)'), 'Tiered delay backoff must be implemented');

    // 2. Audible notification with disable_notification: false on live publish
    assert.ok(jobWorkerCode.includes('disable_notification: false'), 'jobWorker must trigger audible notification with disable_notification: false');
    assert.ok(repostSingleCode.includes('disable_notification: false'), 'repost_single must trigger audible notification with disable_notification: false');
    assert.ok(jobWorkerCode.includes('REEL IS LIVE ON INSTAGRAM'), 'jobWorker must broadcast high-visibility LIVE confirmation');
    assert.ok(repostSingleCode.includes('REEL IS LIVE ON INSTAGRAM'), 'repost_single must broadcast high-visibility LIVE confirmation');
  });

  await t.test('16. Pipeline Acceleration: Downloader Bypass, Workflow Slimming & Parallel Story Pipeline', () => {
    const downloaderCode = fs.readFileSync(path.join(__dirname, '../src/core/downloader.js'), 'utf8');
    const workflowCode = fs.readFileSync(path.join(__dirname, '../.github/workflows/repost-job.yml'), 'utf8');
    const jobWorkerCode = fs.readFileSync(path.join(__dirname, '../src/core/jobWorker.js'), 'utf8');

    // 1. Downloader fast path bypasses redundant initial transcode
    assert.ok(downloaderCode.includes('Skipping redundant pre-transcode pass'), 'Downloader must skip redundant pre-transcode pass for video reels');

    // 2. Workflow slims pip install to fast packages only (yt-dlp requests)
    assert.ok(workflowCode.includes('pip install --quiet --prefer-binary --no-compile yt-dlp requests'), 'Workflow must only install lightweight stream downloader');
    assert.ok(!workflowCode.includes('yt-dlp requests playwright'), 'Workflow must NOT block on heavy Playwright installation');

    // 3. Companion Story publishing runs concurrently with Feed Reel
    assert.ok(jobWorkerCode.includes('storyPromise = publishStory'), 'jobWorker must launch story pipeline in parallel');
    assert.ok(jobWorkerCode.includes('Pipelined Story publish launched concurrently'), 'jobWorker must log pipelined story launch');

    // 4. Zero-Latency OCR Memoization & Direct Hook Passthrough
    const visionServiceCode = fs.readFileSync(path.join(__dirname, '../src/core/videoVisionService.js'), 'utf8');
    const llmServiceCode = fs.readFileSync(path.join(__dirname, '../src/core/llmService.js'), 'utf8');
    const ffmpegCode = fs.readFileSync(path.join(__dirname, '../src/utils/ffmpegHelper.js'), 'utf8');
    const repostSingleCode = fs.readFileSync(path.join(__dirname, '../scripts/repost_single.js'), 'utf8');

    assert.ok(visionServiceCode.includes('_visionCache'), 'videoVisionService must maintain in-memory memoization cache');
    assert.ok(llmServiceCode.includes('if (hookHeadline)'), 'llmService must bypass repeat vision OCR if hookHeadline is already provided');
    assert.ok(jobWorkerCode.includes('hookHeadline'), 'jobWorker must pass hookHeadline directly to buildAiCaptionDetails');

    // 5. High-Speed Encoding: Removal of CPU-heavy dynaudnorm and addition of fastdecode tune
    assert.ok(!ffmpegCode.includes('dynaudnorm'), 'ffmpegHelper must eliminate CPU-choking dynaudnorm audio filter');
    assert.ok(ffmpegCode.includes("'-tune', 'fastdecode'"), 'ffmpegHelper must enable fastdecode tuning');

    // 6. Parallel Tunnel Launch and Link Submission
    assert.ok(repostSingleCode.includes('Promise.all'), 'repost_single must launch tunnel and ingest in parallel');
  });

  await t.test('17. High-Fidelity Reel Headline OCR & Complete Word Preservation Subsystem', () => {
    const cvScript = fs.readFileSync(path.join(__dirname, '../src/utils/opencvTextDetector.py'), 'utf8');
    const visionServiceCode = fs.readFileSync(path.join(__dirname, '../src/core/videoVisionService.js'), 'utf8');
    const { parseHeadlineTokens } = require('../src/utils/ffmpegHelper');

    // 1. OpenCV Contour Bounding Box & Sample Timestamp Fidelity
    assert.ok(cvScript.includes('w > width * 0.12'), 'OpenCV detector must allow single-word / narrow headline lines (w > width * 0.12)');
    assert.ok(cvScript.includes('aspect > 0.75'), 'OpenCV detector must allow square and stacked text lines (aspect > 0.75)');
    assert.ok(cvScript.includes('sample_timestamps = [0.5, 0.8, 1.2, 1.6, 2.0]'), 'OpenCV detector must sample across 5 intro frames up to 2.0s');
    assert.ok(cvScript.includes('clahe_roi = cv2.createCLAHE'), 'OpenCV detector must use CLAHE enhanced grayscale for high-contrast OCR');

    // 2. Vision Service Zero-Word-Loss Filters
    assert.ok(!visionServiceCode.includes('^[a-zA-Z0-9]{1,3}\\s+(?=[A-Z])'), 'Vision service must NEVER strip 1-3 letter starting words (Why, How, The, AI)');
    assert.ok(!visionServiceCode.includes('currentWordCount >= 11'), 'Vision service must NOT truncate headlines prematurely at 11 words');
    assert.ok(visionServiceCode.includes('isAlreadyRoi'), 'localOcrHeadlineDetection must preserve full height of pre-isolated ROI images');
    assert.ok(visionServiceCode.includes('{ isRoi: true }'), 'detectOnScreenHeadline must signal isRoi: true for OpenCV crops');

    // 3. Verbatim Multi-Line Headline Word Preservation Simulation
    const fullViralHeadline = "Why China Built The World's First AI Hospital Town Where Patients Are Treated By Robots In Real Time";
    const words = fullViralHeadline.split(/\s+/);
    assert.equal(words.length, 18, 'Headline must have 18 words');
    assert.equal(words[0], 'Why', 'First word must be "Why"');
    assert.equal(words[words.length - 1], 'Time', 'Last word must be "Time"');

    // Verify tokenization retains every single word without truncation
    const tokens = parseHeadlineTokens(fullViralHeadline);
    const tokenWords = tokens.flatMap(t => t.text.split(/\s+/)).filter(Boolean);
    assert.equal(tokenWords.length, 18, 'All 18 words must be tokenized without loss');
    assert.equal(tokenWords[0], 'Why', 'First token must be "Why"');
    assert.equal(tokenWords[tokenWords.length - 1], 'Time', 'Last token must be "Time"');
  });

  await t.test('18. Authentic Multi-Ratio GTA 6 Story Template & Passthrough Subsystem', () => {
    const { computeStoryCardGeometry, generateStoryOverlay } = require('../src/utils/ffmpegHelper');
    const jobWorkerCode = fs.readFileSync(path.join(__dirname, '../src/core/jobWorker.js'), 'utf8');
    const ffmpegHelperCode = fs.readFileSync(path.join(__dirname, '../src/utils/ffmpegHelper.js'), 'utf8');

    // 1. Multi-Ratio Geometry Responsiveness
    const g16x9 = computeStoryCardGeometry(1920, 1080);
    assert.equal(g16x9.cardW, 1032, '16:9 card width must be 1032px');
    assert.equal(g16x9.cardH, 580, '16:9 card height must be 580px');
    assert.equal(g16x9.cardX, 24, '16:9 card X must be centered at 24px');
    assert.equal(g16x9.cardY, 670, '16:9 card Y must be centered at 670px');

    const g1x1 = computeStoryCardGeometry(1080, 1080);
    assert.equal(g1x1.cardW, 1000, '1:1 card width must be 1000px');
    assert.equal(g1x1.cardH, 1000, '1:1 card height must be 1000px');

    const g9x16 = computeStoryCardGeometry(1080, 1920);
    assert.equal(g9x16.cardW, 860, '9:16 card width must be 860px');
    assert.equal(g9x16.cardH, 1528, '9:16 card height must be 1528px');

    // 2. Story Overlay Generation with GTA 6 Signature Elements
    const gtaOverlay = generateStoryOverlay('gta6_updates_007', {
      inputWidth: 1920,
      inputHeight: 1080,
      theme: 'gta6',
      page: { slug: 'gta6', name: 'GTA 6 Updates 007' }
    });
    assert.ok(fs.existsSync(gtaOverlay), 'GTA 6 Story Overlay file must exist');

    // 3. Story Video Feed Passthrough in jobWorker
    assert.ok(
      jobWorkerCode.includes("storyVideoInput = feedVideoPath || processedMediaPaths[0] || mediaPaths[0]"),
      'jobWorker must pass edited feedVideoPath to publishStory'
    );

    // 4. Zero Distortion Aspect Ratio Fitting in prepareVideoForStory
    assert.ok(
      ffmpegHelperCode.includes('force_original_aspect_ratio=increase,crop=${geom.cardW}:${geom.cardH}[card]'),
      'prepareVideoForStory must use force_original_aspect_ratio=increase,crop to prevent video stretching'
    );
  });

  await t.test('19. Social Media Header & Logo Purging for Clean On-Screen Headline Detection', async () => {
    const { detectOnScreenHeadline, extractHeadlineBlocksFromOcr, isCompetitorAccountName } = require('../src/core/videoVisionService');

    // 1. Rigorous competitor account name purging validation
    assert.ok(isCompetitorAccountName('theaifocus'), 'theaifocus must be detected as competitor account');
    assert.ok(isCompetitorAccountName('@theaifocus'), '@theaifocus must be detected as competitor account');
    assert.ok(isCompetitorAccountName('The AI Focus'), 'The AI Focus must be detected as competitor account');
    assert.ok(isCompetitorAccountName('evolving.ai'), 'evolving.ai must be detected as competitor account');
    assert.ok(!isCompetitorAccountName('AI Just Designed A Real Rocket Engine'), 'Editorial headline must NOT be flagged as competitor account');
    assert.ok(!isCompetitorAccountName('Jensen Huang returns into office'), 'Editorial headline must NOT be flagged as competitor account');

    // 2. OCR text block purging with competitor logo, handle, and headline
    const sampleOcr = "(CO) rain\n\n@theaifocus\nAl Just Designed A Real Rocket Engine\nFrom Scratch With Zero Human Engineers";
    const blocks = extractHeadlineBlocksFromOcr(sampleOcr);
    assert.equal(blocks.length, 1, 'Only genuine headline block must be extracted');
    assert.ok(blocks[0].includes('AI Just Designed A Real Rocket Engine'), 'Headline must be isolated');
    assert.ok(blocks[0].includes('Zero Human Engineers'), 'Headline must be complete');
    assert.ok(!/theaifocus/i.test(blocks[0]), 'Competitor name must be completely purged');
    assert.ok(!/@/.test(blocks[0]), 'Competitor handle must be purged');

    // 3. Live image inspection on uploaded reel frame
    const userUploadedImg = 'C:/Users/harsh parmar/.gemini/antigravity/brain/b0ce8539-8cbf-49fc-a919-749c1c07e5af/.user_uploaded/media_1795848025362_3ebe3f12.jpg';
    if (fs.existsSync(userUploadedImg)) {
      const imgRes = await detectOnScreenHeadline(userUploadedImg, { forceFresh: true });
      assert.ok(imgRes.found, 'Must find headline in uploaded frame');
      assert.ok(imgRes.rawTitle.includes('AI Just Designed A Real Rocket Engine'), 'Must extract Rocket Engine headline');
      assert.ok(imgRes.rawTitle.includes('Zero Human Engineers'), 'Must preserve full headline');
      assert.ok(!/theaifocus/i.test(imgRes.headline), 'Must NOT contain theaifocus');
      assert.ok(!/@/.test(imgRes.headline), 'Must NOT contain @handle');
      assert.ok(imgRes.headline.includes('**'), 'Must contain Cult brand highlights');
    }

    const videoPath = 'public/generated/downloads/reel_DgFnrysA-Uk.mp4';
    if (fs.existsSync(videoPath)) {
      const result = await detectOnScreenHeadline(videoPath, { forceFresh: true });
      assert.ok(result.found, 'Headline hook must be detected');
      assert.ok(!/evolving/i.test(result.headline), 'Competitor logo/account name must NOT appear in headline');
      assert.ok(!/@/.test(result.headline), 'Competitor handles must NOT appear in headline');
      assert.ok(!/k\.\s*red/i.test(result.headline), 'Random UI debris must NOT appear in headline');
      assert.ok(result.rawTitle.includes('Jensen Huang'), 'rawTitle must contain Jensen Huang');
      assert.ok(result.rawTitle.includes('returns into office'), 'rawTitle must contain returns into office');
      assert.ok(result.headline.includes('**'), 'headline must contain brand highlights');
    }
  });

  await t.test('20. Dynamic Single-Line Auto-Fitting & Anti-Orphan Layout Engine', async () => {
    const { generateEvolvingAiOverlay } = require('../src/utils/ffmpegHelper');
    const overlayPath = await generateEvolvingAiOverlay('cult_information', {
      hookHeadline: '**Jensen** Huang as he **returns** into **office**',
      cardX: 0,
      cardY: 640,
      cardW: 1080,
      cardH: 608
    });
    assert.ok(fs.existsSync(overlayPath), 'Overlay PNG must exist');

    // Test anti-orphan wrapping rule
    const { wrapTokens } = require('../src/utils/ffmpegHelper');
    const { createCanvas } = require('@napi-rs/canvas');
    const canvas = createCanvas(1080, 1920);
    const ctx = canvas.getContext('2d');
    ctx.font = '800 48px Arial';
    // Construct tokens where last word would greedily orphan
    const sampleTokens = [
      { text: 'Artificial' }, { text: 'Intelligence' }, { text: 'is' },
      { text: 'rapidly' }, { text: 'reshaping' }, { text: 'our' }, { text: 'entire' }, { text: 'future' }
    ];
    const wrapped = wrapTokens(ctx, sampleTokens, 600);
    if (wrapped.length > 1) {
      const lastLine = wrapped[wrapped.length - 1];
      assert.ok(lastLine.length >= 2, 'Anti-orphan rule must guarantee at least 2 words on final line');
    }
  });

  await t.test('21. Dedicated Dainik Bhaskar News Broadcast Template, Keyboard & Editorial Pipeline', async () => {
    // 1. Pages config & Telegram Auto-Targeting
    const pages = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'config', 'pages.json'), 'utf8'));
    const newsPage = pages.find(p => p.id === '6' || p.slug === 'news');
    assert.ok(newsPage, 'Page 6 (news) must exist in config/pages.json');
    assert.strictEqual(newsPage.slug, 'news');
    assert.strictEqual(newsPage.template_preset, 'news_broadcast');
    assert.strictEqual(newsPage.handle, '@dainik_news24');

    const { resolveAutoTargetPage } = require('../api/telegram-webhook');
    assert.strictEqual(resolveAutoTargetPage('https://instagram.com/reel/123 p:6'), '6');
    assert.strictEqual(resolveAutoTargetPage('https://instagram.com/reel/123 @dainik_news24'), '6');
    assert.strictEqual(resolveAutoTargetPage('https://instagram.com/reel/123 dainik samachar'), '6');

    // 2. Theme Resolution & Multi-Ratio Fit-Inside Black Box Geometry
    const { resolvePageTheme, generateNewsBroadcastOverlay, generateFeedPostOverlay, computeNewsVideoFitGeometry } = require('../src/utils/ffmpegHelper');
    assert.strictEqual(resolvePageTheme(newsPage), 'news_broadcast');
    assert.strictEqual(resolvePageTheme('@dainik_news24'), 'news_broadcast');
    assert.strictEqual(resolvePageTheme('news'), 'news_broadcast');
    assert.strictEqual(resolvePageTheme({}, 'news_broadcast'), 'news_broadcast');

    // Verify 16:9, 1:1, 4:5, 9:16, and irregular aspect ratios dynamically resize the red-outlined cutout with ZERO black bars
    const ratioCases = [
      { w: 1920, h: 1080 }, // 16:9
      { w: 1080, h: 1080 }, // 1:1
      { w: 1080, h: 1350 }, // 4:5
      { w: 1080, h: 1920 }, // 9:16
      { w: 1000, h: 730 }   // irregular 1.37:1
    ];
    for (const rc of ratioCases) {
      const g = computeNewsVideoFitGeometry(rc.w, rc.h);
      assert.strictEqual(g.boxW, g.fitW, 'Cutout width must match video width exactly (zero horizontal black bars)');
      assert.strictEqual(g.boxH, g.fitH, 'Cutout height must match video height exactly (zero vertical black bars)');
      assert.ok(g.cardW <= 988 && g.cardH <= 1004, 'Cutout must stay safely within max broadcast bounds (988x1004)');
      assert.strictEqual(g.cardW % 2, 0, 'Fitted width must be even');
      assert.strictEqual(g.cardH % 2, 0, 'Fitted height must be even');
      assert.strictEqual(g.logoCenterY, 172, 'Top channel name lockup must remain proudly anchored at top');
      assert.strictEqual(g.bannerY, 246, 'Red headline card must remain anchored at top');
      assert.strictEqual(g.pillCenterY, 1716, 'Bottom brand pill must stay locked');
      assert.strictEqual(g.stripeY, 1792, 'Bottom red stripe must stay locked');
      assert.ok(g.cardY >= g.bannerY + g.bannerH + 38, 'Cutout must have clean breathing room below red headline card');
      const expectedRatio = rc.w / rc.h;
      const actualRatio = g.fitW / g.fitH;
      assert.ok(Math.abs(expectedRatio - actualRatio) < 0.02, `Aspect ratio drift too large for ${rc.w}x${rc.h}: ${expectedRatio} vs ${actualRatio}`);
    }

    // 3. News Overlay Generation (ABP News TV broadcast template)
    const overlayPath = await generateNewsBroadcastOverlay('dainik_news24', {
      hookHeadline: '**Jensen Huang** Returns Into Office As **CEO** Of NVIDIA Board',
      pageName: 'Dainik News 24',
      cardX: 82,
      cardY: 608,
      cardW: 916,
      cardH: 1004
    });
    assert.ok(fs.existsSync(overlayPath), 'News broadcast overlay PNG must exist on disk');
    const stats = fs.statSync(overlayPath);
    assert.ok(stats.size > 20000, 'Overlay PNG must be fully rendered (>20KB)');

    // 4. Feed Post Overlay Delegation
    const delegatedOverlay = await generateFeedPostOverlay('dainik_news24', {
      theme: 'news_broadcast',
      hookHeadline: 'Historic Leadership Announcement In Special Broadcast',
      cardX: 82,
      cardY: 608,
      cardW: 916,
      cardH: 1004
    });
    assert.ok(fs.existsSync(delegatedOverlay), 'Delegated news overlay must exist');

    // 5. Dedicated News Copywriting Engine
    const { generateAiCaption } = require('../src/core/llmService');
    const captionResult = await generateAiCaption({
      rawCaption: 'NVIDIA Board confirms Jensen Huang returns to office as CEO following strategic transformation. #nvidia #tech',
      sourceUsername: 'competitor_channel',
      page: newsPage,
      hookHeadline: '**Jensen Huang** Returns Into Office As **CEO** Of NVIDIA Board'
    });
    assert.ok(captionResult.caption, 'News caption must be generated');
    assert.ok(captionResult.caption.includes('Follow @dainik_news24'), 'News caption must include @dainik_news24 follow CTA');
    assert.ok(!captionResult.caption.includes('competitor_channel'), 'Competitor channel must be purged');
    assert.ok(captionResult.caption.includes('#breakingnews') || captionResult.caption.includes('#latestnews') || captionResult.caption.includes('#dainiknews'), 'Must include news hashtags');
    assert.strictEqual(captionResult.hookHeadline, '**Jensen Huang** Returns Into Office As **CEO** Of NVIDIA Board');

    // 6. Caption Builder Direct Formatting & HTML Entity / Competitor Purging
    const { buildCaption } = require('../src/core/captionBuilder');
    const builtCaption = buildCaption({
      rawCaption: '&#039;Prime Minister addresses assembly&#039; #AajTakGJ #ABPNews (Viral Reel, Aaj Tak, Trending) View all 1,229 comments',
      sourceUsername: 'other_news',
      page: newsPage
    });
    assert.ok(builtCaption.includes('Follow @dainik_news24'), 'buildCaption must format for Dainik News 24');
    assert.ok(!builtCaption.includes('other_news'), 'buildCaption must strip competitor handle');
    assert.ok(!builtCaption.includes('&#039;') && !builtCaption.includes('&;'), 'HTML entities must be cleanly decoded');
    assert.ok(!/aajtak|abpnews/i.test(builtCaption), 'Competitor TV news hashtags must be purged');
    assert.ok(!/View all 1,229 comments/i.test(builtCaption), 'Scraped Instagram comment count tail must be stripped');
    assert.ok(builtCaption.includes('#breakingnews') || builtCaption.includes('#dainiknews'), 'Must include default news hashtags');

    // 7. Deployed Cloud Runner & Workflow Page 6 Readiness Check
    const { analyzeNewsReelLayout } = require('../src/utils/ffmpegHelper');
    assert.strictEqual(typeof analyzeNewsReelLayout, 'function', 'Universal multi-frame news layout analyzer must be exported');
    const workflowYml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'repost-job.yml'), 'utf8');
    assert.ok(workflowYml.includes('NEWS_META_ACCESS_TOKEN'), 'GitHub Actions workflow must pass NEWS_META_ACCESS_TOKEN');
    assert.ok(workflowYml.includes('Dainik News 24'), 'GitHub Actions workflow pageMap must include Page 6 Dainik News 24');
    const runnerJs = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'repost_single.js'), 'utf8');
    assert.ok(runnerJs.includes("slug: 'news'") && runnerJs.includes('NEWS_META_ACCESS_TOKEN'), 'Cloud runner must seed Page 6 news account');
  });

  await t.test('22. Universal Carousel & Photo Brand-Swap Pipeline (@technology / @pubity / @wealth)', async () => {
    const os = require('os');
    const { createCanvas, loadImage } = require('@napi-rs/canvas');
    const {
      brandSwapCarouselSlides,
      matchCompetitorHandleWords,
      resolveThemeAccent,
      rgbToHsl
    } = require('../src/core/carouselBrandSwapper');
    const { cleanRawCaption, buildCaption } = require('../src/core/captionBuilder');

    // 0. Per-Page Signature Theme Accent Resolution
    assert.strictEqual(resolveThemeAccent({ slug: 'cult_information', name: 'Cult Information' }).hex, '#CCFF00');
    assert.strictEqual(resolveThemeAccent({ slug: 'clubbing', name: 'Clubbing Cult' }).hex, '#39FF14');
    assert.strictEqual(resolveThemeAccent({ slug: 'movies', name: 'Movie Series 365' }).hex, '#FFB703');
    assert.strictEqual(resolveThemeAccent({ slug: 'news', name: 'Dainik News 24' }).hex, '#FF1E2D');
    assert.strictEqual(resolveThemeAccent({ slug: 'gta6', name: 'GTA 6 Updates 007' }).hex, '#F72585');

    // 1. Universal Handle Matcher (exact, @handle, fuzzy OCR, multi-word, negative non-matches)
    const sampleWords = [
      { text: 'TECHNOLOGY', confidence: 95, bbox: { x0: 420, y0: 910, x1: 660, y1: 932 } },
      { text: 'NVIDIA', confidence: 96, bbox: { x0: 80, y0: 960, x1: 300, y1: 1050 } }
    ];
    const exactMatch = matchCompetitorHandleWords(sampleWords, 'technology');
    assert.strictEqual(exactMatch.length, 1, 'Must match exact competitor handle');
    assert.strictEqual(exactMatch[0].score, 1.0);

    const fuzzyMatch = matchCompetitorHandleWords(
      [{ text: 'TECHN0LOGY', confidence: 88, bbox: { x0: 850, y0: 18, x1: 1060, y1: 36 } }],
      '@technology'
    );
    assert.strictEqual(fuzzyMatch.length, 1, 'Must fuzzy-match single-char OCR noise');

    const multiWordMatch = matchCompetitorHandleWords(
      [
        { text: 'THE', confidence: 90, bbox: { x0: 100, y0: 20, x1: 150, y1: 40 } },
        { text: 'AI', confidence: 92, bbox: { x0: 160, y0: 20, x1: 195, y1: 40 } },
        { text: 'FOCUS', confidence: 94, bbox: { x0: 205, y0: 20, x1: 290, y1: 40 } }
      ],
      'the_ai_focus'
    );
    assert.strictEqual(multiWordMatch.length, 1, 'Must match adjacent multi-word competitor handle');

    const noMatch = matchCompetitorHandleWords(
      [{ text: 'ROCKET', confidence: 95, bbox: { x0: 100, y0: 980, x1: 260, y1: 1040 } }],
      'technology'
    );
    assert.strictEqual(noMatch.length, 0, 'Must NOT false-match unrelated headline words');

    // 2. End-to-End Pure-Node Brand Swap on Synthetic Cover (with divider bar) + Inner Slide (corner watermark)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-brandswap-'));
    try {
      // Slide 1: Editorial cover with horizontal white divider bar ──── TECHNOLOGY ────
      const c1 = createCanvas(1080, 1350);
      const ctx1 = c1.getContext('2d');
      const grad = ctx1.createLinearGradient(0, 0, 0, 1350);
      grad.addColorStop(0, '#1a2740');
      grad.addColorStop(0.65, '#101824');
      grad.addColorStop(1, '#05070a');
      ctx1.fillStyle = grad;
      ctx1.fillRect(0, 0, 1080, 1350);
      // Flanking thin white divider lines
      ctx1.fillStyle = '#FFFFFF';
      ctx1.fillRect(90, 919, 320, 3);
      ctx1.fillRect(670, 919, 320, 3);
      ctx1.font = '900 26px Arial';
      ctx1.textAlign = 'center';
      ctx1.textBaseline = 'middle';
      ctx1.fillText('TECHNOLOGY', 540, 920);
      // Giant two-tone headline below: white + @technology cyan-blue accent word
      ctx1.font = '900 88px Arial';
      ctx1.fillStyle = '#FFFFFF';
      ctx1.fillText('GOOGLE', 310, 1050);
      ctx1.fillStyle = '#28AEFF';
      ctx1.fillText('GEMINI', 760, 1050);
      ctx1.fillStyle = '#FFFFFF';
      ctx1.fillText('GOES VIRAL NOW', 540, 1170);
      const s1Path = path.join(tmpDir, 'slide_1.jpg');
      fs.writeFileSync(s1Path, c1.toBuffer('image/jpeg'));

      // Slide 2: Inner screenshot with top-right TECHNOLOGY watermark on black bar
      const c2 = createCanvas(1080, 1350);
      const ctx2 = c2.getContext('2d');
      ctx2.fillStyle = '#000000';
      ctx2.fillRect(0, 0, 1080, 1350);
      ctx2.fillStyle = '#181818';
      ctx2.fillRect(80, 140, 920, 1050);
      ctx2.fillStyle = '#FFFFFF';
      ctx2.font = '900 22px Arial';
      ctx2.textAlign = 'right';
      ctx2.textBaseline = 'top';
      ctx2.fillText('TECHNOLOGY', 1055, 18);
      const s2Path = path.join(tmpDir, 'slide_2.jpg');
      fs.writeFileSync(s2Path, c2.toBuffer('image/jpeg'));

      const outDir = path.join(tmpDir, 'out');
      const cultPage = { id: '4', slug: 'cult_information', name: 'Cult Information', handle: '@cult_information' };
      const swapRes = await brandSwapCarouselSlides([s1Path, s2Path], {
        sourceUsername: 'technology',
        page: cultPage,
        outputDir: outDir
      });

      assert.strictEqual(swapRes.swappedCount, 2, 'Both cover divider-bar slide and inner watermark slide must be swapped');
      assert.strictEqual(swapRes.recoloredCount, 1, 'Cover slide blue headline accent must be recolored into Cult Electric Lime');
      assert.strictEqual(swapRes.themeAccent, '#CCFF00', 'Cult Information theme accent must resolve to #CCFF00');
      assert.strictEqual(swapRes.mediaPaths.length, 2, 'Must return updated paths for all slides');
      assert.ok(fs.existsSync(swapRes.mediaPaths[0]) && fs.existsSync(swapRes.mediaPaths[1]), 'Rebranded slide JPGs must exist');
      assert.ok(swapRes.slideReports[0].detections.some(d => d.hasDivider), 'Cover slide must detect and redraw horizontal divider bar');
      assert.strictEqual(swapRes.slideReports[0].themeRecolor.recolored, true, 'Cover slide must recolor competitor blue accent');
      assert.strictEqual(swapRes.slideReports[0].themeRecolor.targetHex, '#CCFF00');
      assert.strictEqual(swapRes.slideReports[1].detections.some(d => d.hasDivider), false, 'Inner corner watermark must NOT falsely draw divider bar');
      assert.strictEqual(swapRes.slideReports[1].themeRecolor.recolored, false, 'Inner UI screenshot must NOT be falsely recolored');

      // Pixel-level proof: confirm blue headline word "GEMINI" is now Cult Electric Lime (~72 deg) with zero blue left
      const outImg1 = await loadImage(swapRes.mediaPaths[0]);
      const vc = createCanvas(1080, 1350);
      const vctx = vc.getContext('2d');
      vctx.drawImage(outImg1, 0, 0);
      const vdata = vctx.getImageData(580, 1010, 360, 100).data;
      let limePx = 0, bluePx = 0;
      for (let i = 0; i < vdata.length; i += 4) {
        const hsl = rgbToHsl(vdata[i], vdata[i + 1], vdata[i + 2]);
        if (hsl.s > 0.5 && hsl.l > 0.25) {
          if (hsl.h >= 55 && hsl.h <= 92) limePx++;
          if (hsl.h >= 180 && hsl.h <= 240) bluePx++;
        }
      }
      assert.ok(limePx > 500, `Recolored headline must contain vivid Cult Electric Lime pixels (got ${limePx})`);
      assert.strictEqual(bluePx, 0, `Zero competitor blue pixels should remain in headline (got ${bluePx})`);

      // Blind mode proof (empty sourceUsername — universal for ANY post without knowing source page)
      const blindRes = await brandSwapCarouselSlides([s1Path], {
        sourceUsername: '',
        page: cultPage,
        outputDir: path.join(tmpDir, 'blind')
      });
      assert.strictEqual(blindRes.recoloredCount, 1, 'Universal theme recolorer must still work even with empty sourceUsername');
      assert.strictEqual(blindRes.slideReports[0].themeRecolor.targetHex, '#CCFF00');

      // All-White Editorial Headline proof (e.g. @evolving.ai with ──── EVOLVING [AI] ──── + 100% white headline)
      const c3 = createCanvas(1080, 1350);
      const ctx3 = c3.getContext('2d');
      ctx3.fillStyle = '#080A0D';
      ctx3.fillRect(0, 0, 1080, 1350);
      ctx3.fillStyle = '#999999';
      ctx3.fillRect(40, 919, 340, 2);
      ctx3.fillRect(700, 919, 340, 2);
      ctx3.fillStyle = '#FFFFFF';
      ctx3.font = '900 24px Arial';
      ctx3.textAlign = 'center';
      ctx3.textBaseline = 'middle';
      ctx3.fillText('EVOLVING AI', 540, 920);
      ctx3.font = '900 66px Arial';
      ctx3.fillText('ELON MUSK SAYS WE ARE IN', 540, 1020);
      ctx3.fillText('THE SINGULARITY IN 7 DAYS', 540, 1110);
      const s3Path = path.join(tmpDir, 'slide_evolving_white.jpg');
      fs.writeFileSync(s3Path, c3.toBuffer('image/jpeg'));

      const whiteRes = await brandSwapCarouselSlides([s3Path], {
        sourceUsername: 'evolving.ai',
        page: cultPage,
        outputDir: path.join(tmpDir, 'evolving_white')
      });
      assert.strictEqual(whiteRes.swappedCount, 1, 'All-white @evolving.ai style cover must be brand-swapped');
      assert.strictEqual(whiteRes.recoloredCount, 1, 'All-white headline must automatically highlight power words in Cult Electric Lime');
      assert.strictEqual(whiteRes.slideReports[0].themeRecolor.mode, 'all_white_keyword_highlight');
      assert.strictEqual(whiteRes.slideReports[0].themeRecolor.targetHex, '#CCFF00');
      assert.ok(whiteRes.slideReports[0].themeRecolor.words.length >= 2, 'Must highlight >= 2 editorial power words');

      // Universal Trailing Competitor Promo/Newsletter/App Outro Auto-Dropper proof (e.g. @evolving.ai Slide 19)
      const cPromo = createCanvas(1080, 1350);
      const ctxP = cPromo.getContext('2d');
      ctxP.fillStyle = '#06090F';
      ctxP.fillRect(0, 0, 1080, 1350);
      ctxP.fillStyle = '#FFFFFF';
      ctxP.font = '900 44px Arial';
      ctxP.textAlign = 'left';
      ctxP.fillText('EVOLVING AI INSIGHTS', 80, 140);
      ctxP.font = '900 68px Arial';
      ctxP.fillText('Join the #1 AI Newsletter', 80, 320);
      ctxP.font = '700 42px Arial';
      ctxP.fillText('120,000+ readers', 80, 500);
      ctxP.fillText('Always free', 80, 590);
      ctxP.fillText('Never miss a thing in AI', 80, 680);
      ctxP.fillStyle = '#1890FF';
      ctxP.fillRect(80, 1050, 440, 90);
      ctxP.fillStyle = '#FFFFFF';
      ctxP.font = '900 40px Arial';
      ctxP.fillText('Subscribe for Free', 110, 1108);
      ctxP.fillText('LINK IN BIO', 80, 1230);
      const sPromoPath = path.join(tmpDir, 'slide_promo_outro.jpg');
      fs.writeFileSync(sPromoPath, cPromo.toBuffer('image/jpeg'));

      const promoFilterRes = await brandSwapCarouselSlides([s3Path, s2Path, sPromoPath], {
        sourceUsername: 'evolving.ai',
        page: cultPage,
        outputDir: path.join(tmpDir, 'promo_filtered')
      });
      assert.strictEqual(promoFilterRes.droppedPromoSlides.length, 1, 'Trailing competitor newsletter/app promo slide MUST be auto-dropped');
      assert.strictEqual(promoFilterRes.mediaPaths.length, 2, 'Genuine cover & content slide must be preserved after dropping promo slide');
      assert.ok(promoFilterRes.droppedPromoSlides[0].score >= 8, 'Promo slide must score decisively high');

      // Stacked Profile Header (Circular Avatar + "Evolving AI" + Blue Checkmark + "@evolving.ai") erasure proof
      const cHdr = createCanvas(1080, 1350);
      const ctxH = cHdr.getContext('2d');
      ctxH.fillStyle = '#07080A';
      ctxH.fillRect(0, 0, 1080, 1350);
      // Draw circular avatar logo on left of top-right header
      ctxH.strokeStyle = '#FFFFFF';
      ctxH.lineWidth = 4;
      ctxH.beginPath();
      ctxH.arc(810, 50, 32, 0, Math.PI * 2);
      ctxH.stroke();
      // Draw stacked "Evolving AI" + blue verified checkmark + "@evolving.ai"
      ctxH.fillStyle = '#FFFFFF';
      ctxH.font = '900 28px Arial';
      ctxH.textAlign = 'left';
      ctxH.fillText('Evolving AI', 862, 46);
      ctxH.fillStyle = '#1D9BF0'; // Blue verified checkmark circle
      ctxH.beginPath();
      ctxH.arc(1038, 36, 12, 0, Math.PI * 2);
      ctxH.fill();
      ctxH.fillStyle = '#AAAAAA';
      ctxH.font = '700 20px Arial';
      ctxH.fillText('@evolving.ai', 862, 74);
      const sHdrPath = path.join(tmpDir, 'slide_evolving_header.jpg');
      fs.writeFileSync(sHdrPath, cHdr.toBuffer('image/jpeg'));

      const hdrRes = await brandSwapCarouselSlides([sHdrPath], {
        sourceUsername: 'evolving.ai',
        page: cultPage,
        outputDir: path.join(tmpDir, 'hdr_out')
      });
      assert.strictEqual(hdrRes.swappedCount, 1, 'Stacked profile header slide must be cleanly swapped');
      // Verify the blue verified checkmark at (1038, 36) AND circular avatar left arc at (778, 50) are 100% erased!
      const hdrOutImg = await loadImage(hdrRes.mediaPaths[0]);
      const hc = createCanvas(1080, 1350);
      const hctx = hc.getContext('2d');
      hctx.drawImage(hdrOutImg, 0, 0);
      const chkData = hctx.getImageData(1022, 22, 32, 28).data;
      let blueChkPx = 0;
      for (let i = 0; i < chkData.length; i += 4) {
        const r = chkData[i], g = chkData[i + 1], b = chkData[i + 2];
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const hsl = rgbToHsl(r, g, b);
        if (chroma >= 45 && hsl.s > 0.5 && hsl.l > 0.15 && hsl.h >= 185 && hsl.h <= 235) blueChkPx++;
      }
      assert.strictEqual(blueChkPx, 0, `Blue verified checkmark must be 100% erased (found ${blueChkPx} blue px)`);

      // Video-Front Cover Slide (.mp4 Slide 1) proof: animated top + static divider bar & blue headline bottom
      const { spawnSync } = require('child_process');
      const vidCoverPath = path.join(tmpDir, 'slide_1_cover.mp4');
      const ffBuild = spawnSync('ffmpeg', [
        '-y', '-loop', '1', '-i', s1Path, '-t', '2',
        '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
        vidCoverPath
      ], { stdio: 'pipe', timeout: 25000 });
      if (ffBuild.status === 0 && fs.existsSync(vidCoverPath)) {
        const vidCoverRes = await brandSwapCarouselSlides([vidCoverPath], {
          sourceUsername: 'technology',
          page: cultPage,
          outputDir: path.join(tmpDir, 'vid_cover_out')
        });
        assert.strictEqual(vidCoverRes.swappedCount, 1, 'Video-front cover slide (.mp4) must swap divider bar & recolor headline');
        assert.strictEqual(vidCoverRes.recoloredCount, 1, 'Video-front cover slide must recolor blue accent to #CCFF00');
        assert.strictEqual(vidCoverRes.slideReports[0].isVideo, true);
        assert.ok(vidCoverRes.mediaPaths[0].endsWith('.mp4') && fs.existsSync(vidCoverRes.mediaPaths[0]), 'Output must be a valid .mp4 video');

        // Inner Video Slide (Slide 2, isCoverSlide=false) with static blue bottom headline (e.g. DgVaZAtkyKi Slides 2,3,5,6,7,10)
        const cInnerVid = createCanvas(1080, 1350);
        const ctxIV = cInnerVid.getContext('2d');
        ctxIV.fillStyle = '#000000';
        ctxIV.fillRect(0, 0, 1080, 1350);
        ctxIV.fillStyle = '#FFFFFF';
        ctxIV.font = '900 22px Arial';
        ctxIV.textAlign = 'right';
        ctxIV.fillText('TECHNOLOGY', 1055, 28);
        ctxIV.fillStyle = '#223344';
        ctxIV.fillRect(60, 110, 960, 680);
        ctxIV.font = '900 84px Arial';
        ctxIV.textAlign = 'center';
        ctxIV.fillStyle = '#FFFFFF';
        ctxIV.fillText('MARK', 240, 940);
        ctxIV.fillStyle = '#28AEFF';
        ctxIV.fillText('ZUCKERBERG', 700, 940);
        ctxIV.fillStyle = '#FFFFFF';
        ctxIV.fillText('PLAYED GTA 6 LIVE', 540, 1060);
        const innerJpg = path.join(tmpDir, 'inner_vid_frame.jpg');
        fs.writeFileSync(innerJpg, cInnerVid.toBuffer('image/jpeg'));
        const innerMp4 = path.join(tmpDir, 'slide_2_inner.mp4');
        const ffInner = spawnSync('ffmpeg', [
          '-y', '-loop', '1', '-i', innerJpg, '-t', '2',
          '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
          innerMp4
        ], { stdio: 'pipe', timeout: 25000 });
        if (ffInner.status === 0 && fs.existsSync(innerMp4)) {
          const innerRes = await brandSwapCarouselSlides([s1Path, innerMp4], {
            sourceUsername: 'technology',
            page: cultPage,
            outputDir: path.join(tmpDir, 'inner_vid_out')
          });
          assert.strictEqual(innerRes.swappedCount, 2, 'Both Slide 1 cover and Slide 2 inner video must be swapped');
          assert.strictEqual(innerRes.recoloredCount, 2, 'Slide 2 inner video static blue headline MUST also be recolored to #CCFF00');
          assert.strictEqual(innerRes.slideReports[1].themeRecolor.targetHex, '#CCFF00');
        }
      }

      // 3-Panel Collage Bleed-Free Recoloring + Always-Underneath Handle Lockup Check (DgZSzJ3m6RL regression guard!)
      const cCol = createCanvas(1080, 1350);
      const colCtx = cCol.getContext('2d');
      colCtx.fillStyle = '#181C24';
      colCtx.fillRect(0, 0, 1080, 450);
      // Panel 2: Vivid blue sky background that MUST NOT bleed green!
      colCtx.fillStyle = '#2196F3';
      colCtx.fillRect(0, 450, 1080, 320);
      colCtx.fillStyle = '#0B0F17';
      colCtx.fillRect(0, 770, 1080, 130);
      // Panel 3: Vivid blue suit/backdrop that MUST NOT bleed green!
      colCtx.fillStyle = '#1565C0';
      colCtx.fillRect(0, 900, 1080, 310);
      colCtx.fillStyle = '#0B0F17';
      colCtx.fillRect(0, 1210, 1080, 140);
      // Top-right TECHNOLOGY watermark
      colCtx.fillStyle = '#FFFFFF';
      colCtx.font = '900 26px Arial';
      colCtx.textAlign = 'right';
      colCtx.fillText('TECHNOLOGY', 1062, 40);
      // 3 separate two-tone headline lines (Panel 1, Panel 2, Panel 3)
      const drawColLine = (segs, y) => {
        colCtx.font = '900 44px Arial';
        colCtx.textAlign = 'left';
        const tw = segs.reduce((s, g) => s + colCtx.measureText(g.t).width, 0);
        let x = Math.round((1080 - tw) / 2);
        for (const g of segs) {
          colCtx.fillStyle = g.c;
          colCtx.fillText(g.t, x, y);
          x += colCtx.measureText(g.t).width;
        }
      };
      drawColLine([{ t: 'STARTED ', c: '#FFFFFF' }, { t: 'AMAZON', c: '#29B6F6' }, { t: ' AT 30', c: '#FFFFFF' }], 410);
      drawColLine([{ t: 'BILLIONAIRE AT ', c: '#FFFFFF' }, { t: '41', c: '#29B6F6' }], 855);
      drawColLine([{ t: 'TRILLIONAIRE AT ', c: '#FFFFFF' }, { t: '54', c: '#29B6F6' }], 1300);

      const colPath = path.join(tmpDir, 'slide_3panel_collage.jpg');
      fs.writeFileSync(colPath, cCol.toBuffer('image/jpeg', 94));
      const colRes = await brandSwapCarouselSlides([colPath], {
        sourceUsername: 'technology',
        page: cultPage,
        outputDir: path.join(tmpDir, 'col_out')
      });
      assert.strictEqual(colRes.swappedCount, 1, '3-panel collage slide must be swapped');
      assert.strictEqual(colRes.recoloredCount, 1, '3-panel collage headlines must be recolored');
      assert.ok((colRes.slideReports[0].themeRecolor.recoloredBoxes || []).length >= 3, 'All 3 panels (AMAZON, 41, 54) must be tightly recolored');

      // Assert ZERO green bleed in Panel 2 blue sky (y=520..700) AND verify #CCFF00 handle rendered below CULT INFORMATION in top-right!
      const colOutImg = await loadImage(colRes.mediaPaths[0]);
      const colChkC = createCanvas(1080, 1350);
      const colChkCtx = colChkC.getContext('2d');
      colChkCtx.drawImage(colOutImg, 0, 0);
      const skyData = colChkCtx.getImageData(100, 520, 880, 160).data;
      let skyLimeBleed = 0;
      for (let i = 0; i < skyData.length; i += 4) {
        const hsl = rgbToHsl(skyData[i], skyData[i + 1], skyData[i + 2]);
        if (hsl.s > 0.45 && hsl.h >= 50 && hsl.h <= 105) skyLimeBleed++;
      }
      assert.strictEqual(skyLimeBleed, 0, `Blue sky in Panel 2 MUST have ZERO green/lime bleed (found ${skyLimeBleed})`);

      // Verify #CCFF00 Instagram handle (@cult_information) was stamped right below CULT INFORMATION in top-right corner
      const cornerData = colChkCtx.getImageData(820, 36, 255, 58).data;
      let cornerLimeHandlePx = 0;
      for (let i = 0; i < cornerData.length; i += 4) {
        const hsl = rgbToHsl(cornerData[i], cornerData[i + 1], cornerData[i + 2]);
        if (hsl.s > 0.65 && hsl.l > 0.30 && hsl.h >= 55 && hsl.h <= 95) cornerLimeHandlePx++;
      }
      assert.ok(cornerLimeHandlePx >= 40, `Top-right corner MUST render #CCFF00 @cult_information handle below brand name (found ${cornerLimeHandlePx} lime px)`);

      // Universal ANY-AI-page (@theaireport with empty sourceUsername) + Tweet White-Card Guard + Meme Non-Cover Guard + Organized Closing Slide!
      const cAnyAi = createCanvas(1080, 1350);
      const anyCtx = cAnyAi.getContext('2d');
      anyCtx.fillStyle = '#243B55';
      anyCtx.fillRect(0, 0, 1080, 920);
      anyCtx.fillStyle = '#FFFFFF';
      anyCtx.font = '700 24px Arial';
      anyCtx.textAlign = 'right';
      anyCtx.fillText('@theaireport', 1052, 48);
      anyCtx.fillStyle = '#06070A';
      anyCtx.fillRect(0, 920, 1080, 430);
      anyCtx.fillStyle = '#FFFFFF';
      anyCtx.font = '900 54px Arial';
      anyCtx.textAlign = 'center';
      anyCtx.fillText('OPENAI JUST RELEASED A NEW', 540, 1020);
      anyCtx.fillText('AUTONOMOUS CODING AGENT', 540, 1095);
      anyCtx.fillText('FOR $20 PER MONTH', 540, 1170);
      const anyAiPath = path.join(tmpDir, 'slide_any_ai_page.jpg');
      fs.writeFileSync(anyAiPath, cAnyAi.toBuffer('image/jpeg', 93));

      // Tweet with cream white card + bottom timestamp (must NOT tint white paper or overwrite timestamp!)
      const cTw = createCanvas(1080, 1350);
      const twCtx = cTw.getContext('2d');
      twCtx.fillStyle = '#000000';
      twCtx.fillRect(0, 0, 1080, 1350);
      twCtx.fillStyle = '#FFFFFF';
      twCtx.font = '700 28px Arial';
      twCtx.fillText('Dario Amodei', 120, 115);
      twCtx.fillStyle = '#888888';
      twCtx.font = '500 24px Arial';
      twCtx.fillText('@DarioAmodei · 2h', 120, 150);
      twCtx.fillStyle = '#F5F4EF';
      twCtx.fillRect(40, 680, 1000, 500);
      twCtx.fillStyle = '#181818';
      twCtx.font = '700 84px Georgia, serif';
      twCtx.fillText('the Frontier,', 95, 1020);
      twCtx.fillText('Part 2', 95, 1120);
      twCtx.fillStyle = '#888888';
      twCtx.font = '500 26px Arial';
      twCtx.fillText('3:01 PM · Nov 28, 2026 · 1.6M Views', 40, 1295);
      const twPath = path.join(tmpDir, 'slide_tweet_white_card.jpg');
      fs.writeFileSync(twPath, cTw.toBuffer('image/jpeg', 93));

      // Last meme slide ("FROM MAKING DANGEROUS AI" — must NOT get fake divider bar!)
      const cMeme = createCanvas(1080, 1350);
      const mmCtx = cMeme.getContext('2d');
      mmCtx.fillStyle = '#000000';
      mmCtx.fillRect(0, 0, 1080, 1350);
      mmCtx.fillStyle = '#2B2B2B';
      mmCtx.fillRect(150, 240, 840, 840);
      mmCtx.fillStyle = '#FFFFFF';
      mmCtx.font = '900 72px Arial';
      mmCtx.textAlign = 'center';
      mmCtx.fillText('FROM MAKING DANGEROUS AI', 570, 1030);
      const mmPath = path.join(tmpDir, 'slide_meme_last.jpg');
      fs.writeFileSync(mmPath, cMeme.toBuffer('image/jpeg', 93));

      const aiCarRes = await brandSwapCarouselSlides([anyAiPath, twPath, mmPath], {
        sourceUsername: '',
        page: cultPage,
        outputDir: path.join(tmpDir, 'any_ai_out'),
        appendBrandedClosingSlide: true,
        topicHeadline: 'Anthropic CEO Dario Amodei warns governments must slow down AI',
        useAiVision: false
      });
      assert.strictEqual(aiCarRes.mediaPaths.length, 4, '3 content slides + 1 organized Cult Information closing slide = 4 slides');
      assert.strictEqual(aiCarRes.slideReports[0].swapped, true, 'Unknown AI page @theaireport must be auto-tracked & swapped');
      assert.strictEqual(aiCarRes.slideReports[0].themeRecolor.recolored, true, 'All-white dark-card headline on Slide 1 must be highlighted in #CCFF00');
      assert.strictEqual(aiCarRes.slideReports[1].swapped, false, 'Tweet with white card & timestamp must NOT be corrupted');
      assert.strictEqual(aiCarRes.slideReports[2].swapped, false, 'Last meme slide must NOT get a false mid-slide divider bar');
      assert.ok(aiCarRes.closingSlidePath && fs.existsSync(aiCarRes.closingSlidePath), 'Organized closing outro slide must be created on disk');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // 3. Caption Credit-Stripping Word-Boundary Safety
    const rawTechCap = 'The new AI platform was criticised for using extra resources. Media: TechyAizen on X #technology';
    const cleaned = cleanRawCaption(rawTechCap, 'technology');
    assert.ok(cleaned.includes('criticised'), 'cleanRawCaption must NOT corrupt "criticised" via "cr" prefix');
    assert.ok(cleaned.includes('resources'), 'cleanRawCaption must NOT corrupt "resources" via "source" substring');
    assert.ok(!/TechyAizen/i.test(cleaned), 'cleanRawCaption must strip "Media: TechyAizen on X" credit');

    const finalCap = buildCaption({
      rawCaption: rawTechCap,
      sourceUsername: 'technology',
      page: { id: '2', slug: 'ai', name: 'Cult Information', handle: '@cult.information' }
    });
    assert.ok(finalCap.includes('resources') && finalCap.includes('criticised'));
    assert.ok(finalCap.includes('@cult.information'), 'Final caption must include destination page CTA');

    // 4. Production Pipeline Wiring Check (jobWorker.js, publisher.js mixed carousel, instagram_downloader.py GraphSidecar)
    const workerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'jobWorker.js'), 'utf8');
    assert.ok(workerSrc.includes('brandSwapCarouselSlides'), 'jobWorker.js must invoke brandSwapCarouselSlides in production');
    assert.ok(workerSrc.includes('brandSwapVideoSlide'), 'jobWorker.js must invoke brandSwapVideoSlide on standalone Reels');
    assert.ok(workerSrc.includes("mediaType === 'carousel'") && workerSrc.includes("mediaType === 'image'"), 'jobWorker.js must cover both carousel and single image posts');
    assert.ok(workerSrc.includes('isStoryMediaVideo'), 'jobWorker.js must route video-front carousel Stories through videoPath');
    const pubSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'publisher.js'), 'utf8');
    assert.ok(pubSrc.includes("media_type: 'VIDEO'") && pubSrc.includes('is_carousel_item: true'), 'publisher.js must support mixed photo+video carousels');
    const dlPySrc = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'instagram_downloader.py'), 'utf8');
    assert.ok(dlPySrc.includes('GraphSidecar') && dlPySrc.includes('edge_sidecar_to_children'), 'instagram_downloader.py must parse GraphSidecar carousels cleanly without hijacking as 1-video reel');
    assert.ok(dlPySrc.includes('backfill_missing_carousel_videos') && dlPySrc.includes('item_vid_versions'), 'instagram_downloader.py must recover missing carousel video slides as real .mp4 files in embed, yt-dlp, and Playwright');
  });
});



