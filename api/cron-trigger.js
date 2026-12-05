const axios = require('axios');

const GITHUB_REPO = process.env.GITHUB_REPOSITORY || 'harshparmar2004/omni_ai_agent';
const ACTIVE_FALLBACK_TG_TOKEN = '8887232624:AAGI8q912YhGLF10wfPc1EtOTR1DFzkVEkI';
const EXPECTED_WEBHOOK_URL = 'https://omni-ai-agent-tawny.vercel.app/api/telegram-webhook';

async function ensureTelegramWebhookAlive() {
  const rawEnv = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const isStaleRevoked = rawEnv.includes('AAEiRpeqL8bGayHVREpp57eaFc_liOfyNUE') || rawEnv.includes('AAEnLK8S434FRjtg70XMZRBZVWrg6PFgHpk');
  const token = (rawEnv && !isStaleRevoked) ? rawEnv : ACTIVE_FALLBACK_TG_TOKEN;
  try {
    const infoRes = await axios.get(`https://api.telegram.org/bot${token}/getWebhookInfo`, { timeout: 6000 });
    const currentUrl = infoRes.data?.result?.url || '';
    if (currentUrl !== EXPECTED_WEBHOOK_URL) {
      await axios.post(
        `https://api.telegram.org/bot${token}/setWebhook`,
        {
          url: EXPECTED_WEBHOOK_URL,
          drop_pending_updates: false,
          allowed_updates: ['message', 'edited_message', 'channel_post', 'edited_channel_post', 'callback_query']
        },
        { timeout: 8000 }
      );
      console.log(`[Vercel Cron] 🛡️ Self-healed Telegram webhook -> ${EXPECTED_WEBHOOK_URL} (was: "${currentUrl}")`);
      return { healed: true, previousUrl: currentUrl, url: EXPECTED_WEBHOOK_URL };
    }
    return { healed: false, url: currentUrl };
  } catch (e) {
    console.warn(`[Vercel Cron] Telegram webhook check notice: ${e.message}`);
    return { healed: false, error: e.message };
  }
}

module.exports = async function handler(req, res) {
  const GITHUB_TOKEN = process.env.GH_DISPATCH_TOKEN || process.env.GITHUB_TOKEN || '';
  // Allow GET and POST for Vercel Cron and external monitors
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  // Optional: Check CRON_SECRET if configured in Vercel
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = req.headers['authorization'];
    if (authHeader !== `Bearer ${cronSecret}`) {
      return res.status(401).json({ error: 'Unauthorized: Invalid CRON_SECRET' });
    }
  }

  if (!GITHUB_TOKEN) {
    console.error('[Vercel Cron Error] GH_DISPATCH_TOKEN is not configured');
    return res.status(500).json({ error: 'Missing GH_DISPATCH_TOKEN in environment variables' });
  }

  const force = req.query?.force === 'true' || req.body?.force === true || req.body?.force === 'true';

  try {
    const wtCandidates = ['393660179', 'watchtower-cron.yml', '.github/workflows/watchtower-cron.yml'];
    let dispatched = false;
    let lastErr = null;

    for (const wf of wtCandidates) {
      try {
        const dispatchUrl = `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/${wf}/dispatches`;
        const dispatchPayload = { ref: 'main' };
        if (force) {
          dispatchPayload.inputs = { force: 'true' };
        }
        await axios.post(
          dispatchUrl,
          dispatchPayload,
          {
            headers: {
              Authorization: `Bearer ${GITHUB_TOKEN}`,
              Accept: 'application/vnd.github.v3+json',
              'User-Agent': 'OmniStudio-Vercel-Cron'
            },
            timeout: 15000
          }
        );
        dispatched = true;
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!dispatched && lastErr) {
      throw lastErr;
    }

    const webhookStatus = await ensureTelegramWebhookAlive();
    const nowUtc = new Date().toISOString();
    console.log(`[Vercel Cron] Dispatched Watchtower workflow successfully at ${nowUtc} (Force: ${force})`);
    return res.status(200).json({
      success: true,
      message: 'Watchtower cron workflow successfully dispatched to GitHub Actions',
      dispatched_at: nowUtc,
      force: force,
      telegram_webhook: webhookStatus
    });
  } catch (err) {
    console.error('[Vercel Cron Error]:', err.response?.data || err.message);
    const detail = err.response?.data?.message || err.message;
    return res.status(500).json({
      success: false,
      error: `Failed to dispatch GitHub Actions workflow: ${detail}`
    });
  }
};
