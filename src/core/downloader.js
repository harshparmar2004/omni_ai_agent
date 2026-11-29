const { exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const { ensureMetaCompliantVideo, ensureMetaCompliantImage, isMetaCompliantVideo } = require('../utils/ffmpegHelper');

/**
 * OmniStudio v7 — Downloader Service
 * Wraps python scripts/instagram_downloader.py (Playwright + yt-dlp guest mode)
 * Normalises media paths, formats, and ensures strict Meta Graph API compliance.
 */

function extractShortcodeFromUrl(url) {
  if (!url) return '';
  const clean = url.trim();
  const m = clean.match(/instagram\.com\/(?:[A-Za-z0-9_.-]+\/)?(?:p|reel|tv)\/([A-Za-z0-9_-]+)/);
  return m ? m[1] : '';
}

function downloadInstagramMedia(url) {
  return new Promise((resolve, reject) => {
    if (!url || typeof url !== 'string' || !url.trim()) {
      return reject(new Error('Instagram URL is required'));
    }

    const shortcode = extractShortcodeFromUrl(url) || `post_${Date.now()}`;
    const cleanUrl = shortcode.startsWith('post_') ? url.trim() : `https://www.instagram.com/p/${shortcode}/`;

    const outputDir = path.join(__dirname, '..', '..', 'public', 'generated', 'downloads');
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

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
