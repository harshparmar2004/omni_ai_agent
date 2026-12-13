const { getPages, getPageById } = require('../../database');
const { enqueueJob } = require('../../core/jobQueue');
const { extractShortcodeFromUrl } = require('../../core/downloader');

/**
 * OmniStudio v7 — Agent 1: Reposter
 * Turns on-demand shared Instagram links into live posts on target pages.
 */

async function submitLink({
  url,
  pageId = null,
  origin = 'dashboard',
  chatId = '',
  messageId = '',
  reviewCaption = false,
  force = false
}) {
  if (!url || typeof url !== 'string') {
    throw new Error('Valid Instagram URL is required');
  }

  const shortcode = extractShortcodeFromUrl(url);
  if (!shortcode) {
    throw new Error('Could not extract shortcode from Instagram URL');
  }

  // Resolve target page (supports both exact DB id and canonical Telegram page IDs 1..7)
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
  let targetPage = null;
  if (pageId) {
    targetPage = getPageById(pageId);
    if (!targetPage && CANONICAL_SLUGS[Number(pageId)]) {
      const allPages = getPages();
      targetPage = allPages.find(p => p.slug === CANONICAL_SLUGS[Number(pageId)]) || null;
    }
  } else {
    const activePages = getPages({ isActiveOnly: true });
    targetPage = activePages[0];
  }

  if (!targetPage) {
    throw new Error('No active Instagram destination page available');
  }

  const isReelUrl = /\/(?:reel|reels)\//i.test(url);
  const cleanUrl = isReelUrl
    ? `https://www.instagram.com/reel/${shortcode}/`
    : `https://www.instagram.com/p/${shortcode}/`;

  const result = await enqueueJob({
    agent: 'reposter',
    pageId: targetPage.id,
    shortcode,
    sourceUrl: cleanUrl,
    caption: '',
    status: reviewCaption ? 'pending_review' : 'queued',
    telegramChatId: chatId ? String(chatId) : '',
    telegramMessageId: messageId ? String(messageId) : '',
    force
  });

  return {
    success: true,
    page: targetPage,
    shortcode,
    ...result
  };
}

module.exports = {
  submitLink
};
