const axios = require('axios');
const path = require('path');
const fs = require('fs');
const { getPublicUrlForMedia } = require('./mediaHost');
const { getGraphBase } = require('./tokenManager');

/**
 * OmniStudio v7 — Meta Graph API v21.0 Publisher
 * Clean, production publisher for Reels, Carousels, and Photos.
 * Zero mock mode, zero microservice hijacking, 100% official Meta API.
 */

function formatMetaError(err, context = '') {
  if (err.response?.data?.error) {
    const metaErr = err.response.data.error;
    const msg = metaErr.error_user_msg || metaErr.message || 'Meta API request failed';
    const code = metaErr.code ? ` (Meta Code ${metaErr.code}${metaErr.error_subcode ? `, Subcode ${metaErr.error_subcode}` : ''})` : '';
    const errObj = new Error(`${context ? `${context}: ` : ''}${msg}${code}`);
    errObj.metaCode = metaErr.code;
    errObj.metaSubcode = metaErr.error_subcode;
    errObj.metaType = metaErr.type;
    errObj.response = err.response;
    return errObj;
  }
  return err;
}

function sanitizeToken(token) {
  if (!token) return '';
  return String(token).trim().split(/\s+/)[0].replace(/['"]/g, '');
}

/**
 * Clamp caption cleanly below Instagram's strict 2,200-character limit (Meta Code 36004 / 2207010),
 * preserving the trailing hashtag line whenever possible.
 */
function clampInstagramCaption(rawCaption, maxLen = 2150) {
  const text = String(rawCaption || '').trim();
  if (text.length <= maxLen) return text;
  const lines = text.split('\n');
  const lastLine = lines[lines.length - 1] || '';
  const hasTrailingHashtags = /#\w+/.test(lastLine) && lastLine.length < 280;
  if (hasTrailingHashtags && lines.length > 1) {
    const bodyBudget = maxLen - lastLine.length - 6;
    const body = lines.slice(0, -1).join('\n').slice(0, Math.max(200, bodyBudget)).trimEnd();
    return `${body}...\n\n${lastLine}`.slice(0, maxLen);
  }
  return `${text.slice(0, maxLen - 3).trimEnd()}...`;
}

async function pollContainer(containerId, token, baseUrl, onProgress = null) {
  let isReady = false;
  let attempts = 0;
  const maxAttempts = 80; // Extended to ~180s to prevent timeouts on high-bitrate 1080p video during peak Meta load

  while (!isReady && attempts < maxAttempts) {
    const delay = attempts < 5 ? 1500 : (attempts < 25 ? 2000 : 3000);
    await new Promise(r => setTimeout(r, delay));
    attempts++;

    if (onProgress) {
      onProgress('polling', attempts, maxAttempts);
    }

    try {
      const res = await axios.get(`${baseUrl}/${containerId}`, {
        params: { fields: 'status_code,status,error_message', access_token: token },
        timeout: 10000
      });

      const statusCode = res.data?.status_code;
      const statusMsg = res.data?.status || '';
      const errorMsg = res.data?.error_message || statusMsg || '';

      console.log(`[Publisher] Container status (${attempts}/${maxAttempts}): ${statusCode} ${errorMsg ? `(${errorMsg})` : ''}`);

      if (statusCode === 'FINISHED') {
        isReady = true;
      } else if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
        console.error(`[Publisher] Container failure payload:`, JSON.stringify(res.data));
        throw new Error(`Meta container processing failed: ${statusCode} ${errorMsg ? `(${errorMsg})` : ''}`);
      }
    } catch (pollErr) {
      if (pollErr.message && pollErr.message.includes('Meta container processing failed')) {
        throw pollErr;
      }
      console.warn(`[Publisher] Container status polling warning (${attempts}/${maxAttempts}):`, pollErr.response?.data || pollErr.message);
      if (attempts >= maxAttempts) {
        throw pollErr;
      }
      await new Promise(r => setTimeout(r, 2000));
    }
  }

  if (!isReady) {
    throw new Error(`Meta container processing timed out after ${maxAttempts} attempts (~${maxAttempts * 2.5}s)`);
  }

  return containerId;
}

async function fetchPermalink(igMediaId, token, baseUrl) {
  try {
    const res = await axios.get(`${baseUrl}/${igMediaId}`, {
      params: { fields: 'permalink', access_token: token },
      timeout: 8000
    });
    if (res.data?.permalink) return res.data.permalink;
  } catch (e) {
    // Fallback if permalink field fails
  }
  return `https://www.instagram.com/reel/${igMediaId}/`;
}

/**
 * Check Meta's content_publishing_limit for the page
 */
async function getPublishingLimit(page) {
  const token = sanitizeToken(page.access_token);
  const igUserId = page.ig_user_id;
  const baseUrl = getGraphBase(token);

  try {
    const res = await axios.get(`${baseUrl}/${igUserId}/content_publishing_limit`, {
      params: {
        fields: 'config,quota_usage',
        access_token: token
      },
      timeout: 8000
    });
    return res.data?.data?.[0] || null;
  } catch (err) {
    return null;
  }
}

function resolveLocalMediaPath(filePath) {
  if (!filePath) return '';
  if (fs.existsSync(filePath)) return filePath;
  const candidate = path.join(__dirname, '..', '..', 'public', String(filePath).replace(/^[/\\]+/, ''));
  return fs.existsSync(candidate) ? candidate : '';
}

/**
 * Streams a local video file directly to Meta's rupload CDN via upload_type=resumable
 * (zero Cloudflare tunnel dependency, immune to trycloudflare 502 Bad Gateway errors).
 */
async function tryResumableVideoUpload({ baseUrl, igUserId, token, filePath, extraParams = {} }) {
  const absPath = resolveLocalMediaPath(filePath);
  if (!absPath) return null;
  try {
    const rRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
      params: {
        upload_type: 'resumable',
        ...extraParams,
        access_token: token
      },
      timeout: 25000
    });
    const uploadUri = rRes.data?.uri;
    const containerId = rRes.data?.id;
    if (!uploadUri || !containerId) return null;

    const videoBuffer = fs.readFileSync(absPath);
    await axios.post(uploadUri, videoBuffer, {
      headers: {
        Authorization: `OAuth ${token}`,
        offset: '0',
        file_size: String(videoBuffer.length),
        'Content-Type': 'video/mp4'
      },
      timeout: 90000,
      maxBodyLength: Infinity,
      maxContentLength: Infinity
    });
    console.log(`[Publisher] ✓ Direct resumable video upload completed (${Math.round(videoBuffer.length / 1024)} KB). Container: ${containerId}`);
    return containerId;
  } catch (resumableErr) {
    console.warn(`[Publisher] Resumable upload unavailable (${resumableErr.response?.data?.error?.message || resumableErr.message}), falling back to public URL.`);
    return null;
  }
}

/**
 * Publish a Reel (video)
 */
async function publishReel({ page, videoPath, caption, coverPath = null, onProgress = null }) {
  const token = sanitizeToken(page.access_token);
  const igUserId = page.ig_user_id;
  const baseUrl = getGraphBase(token);

  if (!token || !igUserId) {
    throw new Error(`Page ${page.slug} is missing Meta credentials`);
  }

  if (onProgress) onProgress('uploading', 0, 1);

  // 1. Try Meta Resumable Direct Upload first (Zero tunnel dependency)
  console.log(`[Publisher] ⚡ Attempting direct Meta resumable upload for ${page.handle}...`);
  let containerId = await tryResumableVideoUpload({
    baseUrl,
    igUserId,
    token,
    filePath: videoPath,
    extraParams: {
      media_type: 'REELS',
      caption: clampInstagramCaption(caption),
      thumb_offset: 1500,
      share_to_feed: true
    }
  });

  // 2. Fallback to Hosted Public Video URL
  if (!containerId) {
    const publicVideoUrl = await getPublicUrlForMedia(videoPath);
    console.log(`[Publisher] 🚀 Publishing Reel for ${page.handle} via hosted URL...`);
    console.log(`[Publisher] 🌐 Public video URL: ${publicVideoUrl}`);

    const initParams = {
      media_type: 'REELS',
      video_url: publicVideoUrl,
      caption: caption,
      thumb_offset: 1500,
      share_to_feed: true,
      is_ai_generated: false,
      access_token: token
    };

    if (coverPath) {
      initParams.cover_url = await getPublicUrlForMedia(coverPath);
    }

    let initRes;
    try {
      initRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
        params: initParams,
        timeout: 35000
      });
    } catch (err) {
      if (initParams.is_ai_generated !== undefined || initParams.thumb_offset !== undefined) {
        console.warn(`[Publisher] Retrying reel container creation without optional AI/offset tags: ${err.response?.data?.error?.message || err.message}`);
        delete initParams.is_ai_generated;
        delete initParams.thumb_offset;
        try {
          initRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
            params: initParams,
            timeout: 35000
          });
        } catch (retryErr) {
          throw formatMetaError(retryErr, 'Reel container creation failed');
        }
      } else {
        throw formatMetaError(err, 'Reel container creation failed');
      }
    }

    containerId = initRes.data?.id;
  }

  if (!containerId) {
    throw new Error('Meta API did not return container ID for reel');
  }

  // 3. Poll container status until FINISHED
  await pollContainer(containerId, token, baseUrl, onProgress);

  // 3. Publish container live
  if (onProgress) onProgress('publishing', 1, 1);

  let publishRes;
  try {
    publishRes = await axios.post(`${baseUrl}/${igUserId}/media_publish`, null, {
      params: { creation_id: containerId, access_token: token },
      timeout: 35000
    });
  } catch (pubErr) {
    throw formatMetaError(pubErr, 'Reel media publication failed');
  }

  const igMediaId = publishRes.data?.id;
  if (!igMediaId) {
    throw new Error('Meta API media_publish did not return media ID');
  }

  const permalink = await fetchPermalink(igMediaId, token, baseUrl);
  console.log(`[Publisher] ✅ Reel published live! Media ID: ${igMediaId} | Permalink: ${permalink}`);

  return {
    success: true,
    ig_media_id: igMediaId,
    permalink,
    published_at: new Date().toISOString()
  };
}

/**
 * Publish a Carousel (2-10 items)
 */
async function publishCarousel({ page, imagePaths, caption, onProgress = null }) {
  const token = sanitizeToken(page.access_token);
  const igUserId = page.ig_user_id;
  const baseUrl = getGraphBase(token);

  if (!Array.isArray(imagePaths) || imagePaths.length < 2) {
    throw new Error(`Carousel requires at least 2 images, got ${imagePaths?.length || 0}`);
  }

  if (onProgress) onProgress('uploading_items', 0, imagePaths.length);

  // 1. Create child items in gentle tunnel-safe batches of 2 (preserves exact slide order, avoids trycloudflare burst drops,
  // and enforces Meta's strict 4:5..1.91:1 JPEG compliance on every image slide!)
  const { ensureMetaCompliantImage } = require('../utils/ffmpegHelper');
  const { ensureTunnelOnline } = require('./tunnelService');
  await ensureTunnelOnline().catch(() => {});

  const maxItems = Math.min(10, imagePaths.length);
  const childIds = new Array(maxItems);
  const videoChildIds = [];
  let completedCount = 0;

  const createSingleChild = async (i) => {
    let itemPath = imagePaths[i];
    const isVideoItem = /\.(mp4|mov|webm|mkv)$/i.test(String(itemPath || ''));
    if (!isVideoItem && itemPath) {
      try {
        const comp = await ensureMetaCompliantImage(itemPath);
        if (comp && comp.url) itemPath = comp.url;
      } catch (_) {}
    }
    // For VIDEO carousel slides, try Meta Resumable Direct Upload FIRST (eliminates trycloudflare 502 Bad Gateway!)
    if (isVideoItem) {
      console.log(`[Publisher] ⚡ Attempting direct resumable upload for Carousel video slide ${i + 1}...`);
      const directChildId = await tryResumableVideoUpload({
        baseUrl,
        igUserId,
        token,
        filePath: itemPath,
        extraParams: {
          media_type: 'VIDEO',
          is_carousel_item: true
        }
      });
      if (directChildId) {
        childIds[i] = directChildId;
        videoChildIds.push(directChildId);
        completedCount++;
        if (onProgress) onProgress('uploading_items', completedCount, maxItems);
        return;
      }
    }

    let publicUrl = await getPublicUrlForMedia(itemPath);
    let childRes;
    try {
      let lastErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        const childParams = isVideoItem
          ? {
              media_type: 'VIDEO',
              video_url: publicUrl,
              is_carousel_item: true,
              access_token: token
            }
          : {
              image_url: publicUrl,
              is_carousel_item: true,
              access_token: token
            };
        try {
          childRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
            params: childParams,
            timeout: 30000
          });
          lastErr = null;
          break;
        } catch (attemptErr) {
          lastErr = attemptErr;
          const metaCode = attemptErr.response?.data?.error?.code;
          const metaSubcode = attemptErr.response?.data?.error?.error_subcode;
          const isTransientFetch = metaCode === 9004 || metaSubcode === 2207052 || !attemptErr.response;
          if (isTransientFetch && attempt < 3) {
            const backoffMs = attempt * 3500;
            console.warn(`[Publisher] ⏳ Carousel item ${i + 1} transient fetch error (Meta ${metaCode}/${metaSubcode}). Healing tunnel & retrying in ${backoffMs / 1000}s (attempt ${attempt + 1}/3)...`);
            await new Promise(r => setTimeout(r, backoffMs));
            try {
              await ensureTunnelOnline();
              publicUrl = await getPublicUrlForMedia(itemPath);
            } catch (_) {}
            continue;
          }
          throw attemptErr;
        }
      }
      if (lastErr) throw lastErr;
    } catch (itemErr) {
      throw formatMetaError(itemErr, `Carousel child item ${i + 1} creation failed`);
    }

    const childId = childRes.data?.id;
    if (!childId) throw new Error(`Failed to create carousel child item ${i + 1}`);
    childIds[i] = childId;
    if (isVideoItem) videoChildIds.push(childId);
    completedCount++;
    if (onProgress) onProgress('uploading_items', completedCount, maxItems);
  };

  const uploadBatchSize = 2;
  for (let start = 0; start < maxItems; start += uploadBatchSize) {
    const batch = [];
    for (let i = start; i < Math.min(maxItems, start + uploadBatchSize); i++) {
      const staggerMs = (i - start) * 350;
      batch.push(
        staggerMs > 0
          ? new Promise(r => setTimeout(r, staggerMs)).then(() => createSingleChild(i))
          : createSingleChild(i)
      );
    }
    await Promise.all(batch);
  }

  // Poll all video carousel child containers concurrently instead of sequentially!
  if (videoChildIds.length > 0) {
    await Promise.all(videoChildIds.map(vid => pollContainer(vid, token, baseUrl, onProgress)));
  }

  // 2. Create parent container
  if (onProgress) onProgress('creating_carousel', 0, 1);
  let carouselRes;
  try {
    carouselRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
      params: {
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption: clampInstagramCaption(caption),
        is_ai_generated: false,
        access_token: token
      },
      timeout: 25000
    });
  } catch (carErr) {
    throw formatMetaError(carErr, 'Carousel container creation failed');
  }

  const containerId = carouselRes.data?.id;
  if (!containerId) throw new Error('Meta API did not return carousel parent container ID');

  // 3. Poll parent container
  await pollContainer(containerId, token, baseUrl, onProgress);

  // 4. Publish live
  if (onProgress) onProgress('publishing', 1, 1);
  let publishRes;
  try {
    publishRes = await axios.post(`${baseUrl}/${igUserId}/media_publish`, null, {
      params: { creation_id: containerId, access_token: token },
      timeout: 25000
    });
  } catch (pubErr) {
    throw formatMetaError(pubErr, 'Carousel media publication failed');
  }

  const igMediaId = publishRes.data?.id;
  if (!igMediaId) throw new Error('Meta API media_publish did not return media ID for carousel');

  const permalink = await fetchPermalink(igMediaId, token, baseUrl);
  console.log(`[Publisher] ✅ Carousel published live! Media ID: ${igMediaId} | Permalink: ${permalink}`);

  return {
    success: true,
    ig_media_id: igMediaId,
    permalink,
    published_at: new Date().toISOString()
  };
}

/**
 * Publish a single Image
 */
async function publishImage({ page, imagePath, caption, onProgress = null }) {
  const token = sanitizeToken(page.access_token);
  const igUserId = page.ig_user_id;
  const baseUrl = getGraphBase(token);

  if (onProgress) onProgress('uploading', 0, 1);
  const publicUrl = await getPublicUrlForMedia(imagePath);

  let initRes;
  try {
    initRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
      params: {
        image_url: publicUrl,
        caption: clampInstagramCaption(caption),
        is_ai_generated: false,
        access_token: token
      },
      timeout: 25000
    });
  } catch (imgErr) {
    throw formatMetaError(imgErr, 'Image container creation failed');
  }

  const containerId = initRes.data?.id;
  if (!containerId) throw new Error('Meta API did not return container ID for image');

  await pollContainer(containerId, token, baseUrl, onProgress);

  if (onProgress) onProgress('publishing', 1, 1);
  let publishRes;
  try {
    publishRes = await axios.post(`${baseUrl}/${igUserId}/media_publish`, null, {
      params: { creation_id: containerId, access_token: token },
      timeout: 25000
    });
  } catch (pubErr) {
    throw formatMetaError(pubErr, 'Image media publication failed');
  }

  const igMediaId = publishRes.data?.id;
  if (!igMediaId) throw new Error('Meta API media_publish did not return media ID for image');

  const permalink = await fetchPermalink(igMediaId, token, baseUrl);
  console.log(`[Publisher] ✅ Image published live! Media ID: ${igMediaId} | Permalink: ${permalink}`);

  return {
    success: true,
    ig_media_id: igMediaId,
    permalink,
    published_at: new Date().toISOString()
  };
}

/**
 * Publish an Instagram Story (Video or Image)
 * Meta Graph API v21.0 - media_type: 'STORIES'
 * Note: Stories do NOT accept captions.
 */
async function publishStory({ page, videoPath = null, imagePath = null, hookHeadline = '', onProgress = null }) {
  const token = sanitizeToken(page.access_token);
  const igUserId = page.ig_user_id;
  const baseUrl = getGraphBase(token);

  if (!token || !igUserId) {
    throw new Error(`Page ${page.slug} is missing Meta credentials`);
  }

  if (!videoPath && !imagePath) {
    throw new Error('Either videoPath or imagePath is required to publish a Story');
  }

  const isVideo = Boolean(videoPath);
  let publicMediaUrl = '';

  const isRawRepostPage = Boolean(
    page.template_preset === 'raw_repost' ||
    page.brand_theme === 'raw_repost' ||
    page.slug === 'squad_roblox' ||
    page.slug === 'squid_roblox' ||
    (page.handle && /(?:squad|squid)\.?roblox/i.test(page.handle))
  );
  const isCherryPage = page.slug === 'cherry' || page.id === 5 || String(page.id) === '5' || (page.handle && page.handle.includes('cherry')) || page.is_ai_influencer || page.influencer_profile_id === 'cherry';
  const isClubbingPage = page.slug === 'clubbing' || page.id === 3 || String(page.id) === '3' || (page.handle && page.handle.includes('club'));
  const isMoviePage = page.slug === 'movies' || page.id === 2 || String(page.id) === '2' || (page.handle && page.handle.includes('movie'));
  const isVideoEssayPage = page.slug === 'cult_information' || page.slug === 'ai_curation' || page.id === 4 || String(page.id) === '4' || (page.handle && (page.handle.includes('cult') || page.handle.includes('evolving')));
  const pageTheme = isCherryPage ? 'cherry' : (isClubbingPage ? 'clubbing' : (isMoviePage ? 'movies' : (isVideoEssayPage ? 'video_essay' : 'gta6')));

  let storyResumableId = null;
  if (isVideo) {
    let safeVideoPath = videoPath;
    if (!isRawRepostPage) {
      const { prepareVideoForStory } = require('../utils/ffmpegHelper');
      safeVideoPath = await prepareVideoForStory(videoPath, { handle: page.handle, page, theme: pageTheme, hookHeadline });
    }
    storyResumableId = await tryResumableVideoUpload({
      baseUrl,
      igUserId,
      token,
      filePath: safeVideoPath,
      extraParams: { media_type: 'STORIES' }
    });
    if (!storyResumableId) {
      publicMediaUrl = await getPublicUrlForMedia(safeVideoPath);
    }
  } else {
    if (isRawRepostPage) {
      const { ensureMetaCompliantImage } = require('../utils/ffmpegHelper');
      const safeImg = await ensureMetaCompliantImage(imagePath);
      publicMediaUrl = await getPublicUrlForMedia(safeImg || imagePath);
    } else {
      const { prepareImageForStory } = require('../utils/ffmpegHelper');
      const safeImagePath = await prepareImageForStory(imagePath, { handle: page.handle, page, theme: pageTheme, hookHeadline });
      publicMediaUrl = await getPublicUrlForMedia(safeImagePath);
    }
  }

  console.log(`[Publisher] 🌟 Publishing Instagram Story for ${page.handle} via ${baseUrl}...`);
  if (publicMediaUrl) {
    console.log(`[Publisher] 🌐 Public story media URL: ${publicMediaUrl}`);
  }

  const cleanHandle = page.handle ? page.handle.replace(/^@/, '') : '';

  let initRes;
  if (storyResumableId) {
    initRes = { data: { id: storyResumableId } };
  } else {
    const initParams = {
      media_type: 'STORIES',
      is_ai_generated: false,
      access_token: token
    };

    if (isVideo) {
      initParams.video_url = publicMediaUrl;
    } else {
      initParams.image_url = publicMediaUrl;
    }

    if (onProgress) onProgress('uploading_story', 0, 1);

    // 1. Create Story Media Container
    try {
      initRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
        params: initParams,
        timeout: 35000
    });
  } catch (err) {
    if (initParams.is_ai_generated !== undefined) {
      console.warn(`[Publisher] Retrying story container creation without is_ai_generated tag: ${err.response?.data?.error?.message || err.message}`);
      delete initParams.is_ai_generated;
      try {
        initRes = await axios.post(`${baseUrl}/${igUserId}/media`, null, {
          params: initParams,
          timeout: 35000
        });
      } catch (retryErr) {
        throw formatMetaError(retryErr, 'Story container creation failed');
      }
      } else {
        throw formatMetaError(err, 'Story container creation failed');
      }
    }
  }

  const containerId = initRes.data?.id;
  if (!containerId) {
    throw new Error('Meta API did not return container ID for Story');
  }

  // 2. Poll container status until FINISHED
  await pollContainer(containerId, token, baseUrl, onProgress);

  // 3. Publish Story Container Live
  if (onProgress) onProgress('publishing_story', 1, 1);

  let publishRes;
  try {
    publishRes = await axios.post(`${baseUrl}/${igUserId}/media_publish`, null, {
      params: { creation_id: containerId, access_token: token },
      timeout: 35000
    });
  } catch (pubErr) {
    throw formatMetaError(pubErr, 'Story media publication failed');
  }

  const igMediaId = publishRes.data?.id;
  if (!igMediaId) {
    throw new Error('Meta API media_publish did not return media ID for Story');
  }

  const storyUrl = cleanHandle ? `https://www.instagram.com/stories/${cleanHandle}/` : 'https://www.instagram.com/';
  console.log(`[Publisher] ✅ Story published live! Media ID: ${igMediaId} | Story URL: ${storyUrl}`);

  return {
    success: true,
    ig_media_id: igMediaId,
    story_url: storyUrl,
    published_at: new Date().toISOString()
  };
}

module.exports = {
  publishReel,
  publishCarousel,
  publishImage,
  publishStory,
  getPublishingLimit
};
