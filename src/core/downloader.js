const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const axios = require('axios');
const { ensureMetaCompliantVideo, ensureMetaCompliantImage, isMetaCompliantVideo } = require('../utils/ffmpegHelper');
const { getApifyCachedMedia, fetchSinglePostViaApify, resolveApifyToken } = require('../agents/watchtower/sourceReaders/guestReader');

/**
 * OmniStudio v7 — Downloader Service
 * Wraps zero-cost Apify CDN cache fast-path + python scripts/instagram_downloader.py
 * + automatic Apify single-post fallback for 100% cloud-IP reliability.
 * Normalises media paths, formats, and ensures strict Meta Graph API compliance.
 */

async function downloadFileFromCdn(url, destPath) {
  const res = await axios.get(url, {
    responseType: 'arraybuffer',
    timeout: 30000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
    }
  });
  const buf = Buffer.from(res.data);
  if (!buf || buf.length < 1024) {
    throw new Error('CDN returned empty or invalid media buffer');
  }
  fs.writeFileSync(destPath, buf);
  return destPath;
}

async function materializeApifyMediaEntry(entry, shortcode, outputDir) {
  if (!entry) return null;
  const publicDir = path.join(__dirname, '..', '..', 'public');
  const mediaPaths = [];
  let isCarousel = false;
  let isVideo = false;

  if (Array.isArray(entry.slides) && entry.slides.length >= 2) {
    isCarousel = true;
    const downloaded = await Promise.all(
      entry.slides.slice(0, 10).map(async (slide, idx) => {
        const isVid = slide.type === 'video';
        const ext = isVid ? '.mp4' : '.jpg';
        const fname = `carousel_${shortcode}_slide_${idx + 1}${ext}`;
        const absDest = path.join(outputDir, fname);
        await downloadFileFromCdn(slide.url, absDest);
        let relUrl = `/generated/downloads/${fname}`;
        if (!isVid) {
          try {
            const compRes = await ensureMetaCompliantImage(absDest);
            if (compRes && compRes.url) relUrl = compRes.url;
          } catch (_) {}
        }
        return relUrl;
      })
    );
    mediaPaths.push(...downloaded);
  } else if (entry.videoUrl) {
    isVideo = true;
    const fname = `reel_${shortcode}.mp4`;
    const absDest = path.join(outputDir, fname);
    await downloadFileFromCdn(entry.videoUrl, absDest);
    console.log('[Downloader] ⚡ Fast path: Skipping redundant pre-transcode pass (prepareVideoForFeedCard will apply branding & Meta encoding).');
    mediaPaths.push(`/generated/downloads/${fname}`);
  } else if (entry.displayUrl) {
    const fname = `photo_${shortcode}.jpg`;
    const absDest = path.join(outputDir, fname);
    await downloadFileFromCdn(entry.displayUrl, absDest);
    let relUrl = `/generated/downloads/${fname}`;
    try {
      const compRes = await ensureMetaCompliantImage(absDest);
      if (compRes && compRes.url) relUrl = compRes.url;
    } catch (_) {}
    mediaPaths.push(relUrl);
  }

  if (mediaPaths.length === 0) return null;
  // Double-check every file actually exists on disk
  const allExist = mediaPaths.every(p => fs.existsSync(path.join(publicDir, String(p).replace(/^[/\\]+/, ''))));
  if (!allExist) return null;

  const mediaType = isCarousel ? 'carousel' : (isVideo ? 'reel' : 'image');
  return {
    success: true,
    shortcode,
    mediaType,
    mediaPaths,
    caption: entry.caption || '',
    uploader: entry.ownerUsername || 'instagram',
    durationSec: 0,
    isVideo,
    isCarousel
  };
}

function extractShortcodeFromUrl(url) {
  if (!url) return '';
  const clean = url.trim();
  const m = clean.match(/instagram\.com\/(?:[A-Za-z0-9_.-]+\/)?(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : '';
}

async function downloadInstagramMedia(url) {
  if (!url || typeof url !== 'string' || !url.trim()) {
    throw new Error('Instagram URL is required');
  }

  const shortcode = extractShortcodeFromUrl(url) || `post_${Date.now()}`;
  const cleanUrl = shortcode.startsWith('post_') ? url.trim() : `https://www.instagram.com/p/${shortcode}/`;

  const outputDir = path.join(__dirname, '..', '..', 'public', 'generated', 'downloads');
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  // Fast Path 0 (Zero-Cost Apify CDN Cache):
  // If Watchtower just scanned this post via Apify, download directly from Instagram CDN in ~2s ($0.00 extra Apify cost)!
  const cachedApify = getApifyCachedMedia(shortcode);
  if (cachedApify) {
    try {
      console.log(`[Downloader] ⚡ Apify CDN Cache HIT for #${shortcode}: streaming directly from CDN ($0.00 extra)...`);
      const fastRes = await materializeApifyMediaEntry(cachedApify, shortcode, outputDir);
      if (fastRes && fastRes.success) {
        console.log(`[Downloader] ✅ Fast CDN download completed: ${fastRes.mediaType} (${fastRes.mediaPaths.length} items) from @${fastRes.uploader}`);
        return fastRes;
      }
    } catch (cacheErr) {
      console.warn(`[Downloader] Apify CDN cache miss/expired (${cacheErr.message}), falling back to standard downloader...`);
    }
  }

  return new Promise((resolve) => {
    const scriptPath = path.join(__dirname, '..', '..', 'scripts', 'instagram_downloader.py');
    const safeUrl = cleanUrl.replace(/"/g, '\\"');
    const safeOutDir = outputDir.replace(/\\/g, '/');
    const command = `python "${scriptPath}" "${safeUrl}" "${safeOutDir}"`;

    console.log(`[Downloader] 📥 Downloading media for ${shortcode}...`);

    exec(command, { timeout: 120000, env: { ...process.env } }, async (error, stdout, stderr) => {
      let rawResult = null;
      try {
        const out = stdout.trim();
        const jsonStart = out.indexOf('{');
        if (jsonStart !== -1) {
          rawResult = JSON.parse(out.slice(jsonStart));
        }
      } catch (parseErr) {
        console.warn(`[Downloader] Parse warning: ${parseErr.message}`);
      }

      if (!rawResult || !rawResult.success) {
        const errMsg = rawResult?.error || stderr || error?.message || 'Failed to download media';
        // Automatic Cloud-Safe Apify Single-Post Fallback (saves manual Telegram links from cloud IP blocks!)
        if (resolveApifyToken()) {
          try {
            console.warn(`[Downloader] ⚠️ Standard downloader failed (${errMsg}). Trying Apify cloud-safe fallback for #${shortcode}...`);
            const apifyEntry = await fetchSinglePostViaApify(cleanUrl);
            if (apifyEntry) {
              const fallbackRes = await materializeApifyMediaEntry(apifyEntry, shortcode, outputDir);
              if (fallbackRes && fallbackRes.success) {
                console.log(`[Downloader] ✅ Apify fallback download completed: ${fallbackRes.mediaType} (${fallbackRes.mediaPaths.length} items) from @${fallbackRes.uploader}`);
                return resolve(fallbackRes);
              }
            }
          } catch (fbErr) {
            console.warn(`[Downloader] Apify fallback notice: ${fbErr.message}`);
          }
        }
        console.error(`[Downloader] ❌ Download failed: ${errMsg}`);
        return resolve({
          success: false,
          error: errMsg,
          shortcode
        });
      }

      // Normalise output
      const publicDir = path.join(__dirname, '..', '..', 'public');
      const isCarousel = Boolean(rawResult.is_carousel || rawResult.type === 'carousel' || (rawResult.slides && rawResult.slides.length > 1));
      const isVideo = !isCarousel && Boolean(rawResult.is_video || rawResult.type === 'video' || rawResult.type === 'reel');
      const mediaType = isCarousel ? 'carousel' : (isVideo ? 'reel' : 'image');

      let mediaPaths = [];

      if (rawResult.slides && rawResult.slides.length > 0) {
        mediaPaths = rawResult.slides.map(s => s.relative_url);
      } else if (rawResult.relative_url) {
        mediaPaths = [rawResult.relative_url];
      }

      // Ensure Meta compliance (skip .mp4/.mov slides in mixed photo+video carousels)
      try {
        if (isVideo && mediaPaths.length > 0) {
          console.log('[Downloader] ⚡ Fast path: Skipping redundant pre-transcode pass (prepareVideoForFeedCard will apply branding & Meta encoding).');
        } else if (mediaPaths.length > 0) {
          for (let i = 0; i < mediaPaths.length; i++) {
            const ext = path.extname(mediaPaths[i]).toLowerCase();
            if (['.mp4', '.mov', '.webm', '.mkv'].includes(ext)) continue;
            const absImgPath = path.join(publicDir, mediaPaths[i].replace(/^\//, ''));
            if (fs.existsSync(absImgPath)) {
              const compRes = await ensureMetaCompliantImage(absImgPath);
              if (compRes && compRes.url) {
                mediaPaths[i] = compRes.url;
              }
            }
          }
        }
      } catch (compErr) {
        console.warn(`[Downloader] Compliance transcode notice: ${compErr.message}`);
      }

      const caption = rawResult.caption || rawResult.title || '';
      const uploader = rawResult.uploader || rawResult.owner || 'instagram';

      console.log(`[Downloader] ✅ Download completed: ${mediaType} (${mediaPaths.length} items) from @${uploader}`);

      return resolve({
        success: true,
        shortcode,
        mediaType,
        mediaPaths,
        caption,
        uploader,
        durationSec: rawResult.duration || 0,
        isVideo,
        isCarousel
      });
    });
  });
}

module.exports = {
  extractShortcodeFromUrl,
  downloadInstagramMedia
};
