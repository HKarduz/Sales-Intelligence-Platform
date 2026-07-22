/*
 * provider.js  (Path 2 — browser reader)
 *
 * The Workspace agent's API only returns a link to the ChatGPT conversation, not
 * the answer text. So for each test we:
 *   1. trigger the agent via its API  -> get { conversation_url }
 *   2. open that conversation in your logged-in Chrome (Playwright)
 *   3. wait for the agent's reply to finish, read the text
 *   4. hand the text back to the test grader
 *
 * ONE-TIME SETUP (see README):
 *   npm init -y
 *   npm install playwright
 *   npx playwright install chromium
 *   node login.js         # opens Chrome, you log in to ChatGPT (saved profile)
 *
 * Reads from .env: WORKSPACE_AGENT_URL, WORKSPACE_AGENT_TOKEN
 */

const fs = require('fs');
const { launchCtx, PROFILE_DIR } = require('./browser');

const AGENT_URL = process.env.WORKSPACE_AGENT_URL;
const AGENT_TOKEN = process.env.WORKSPACE_AGENT_TOKEN;
// How ChatGPT tags the agent's replies in the page. If the UI changes and reading
// stops working, override with CHATGPT_ASSISTANT_SELECTOR in .env.
const ASSISTANT_SEL = process.env.CHATGPT_ASSISTANT_SELECTOR || '[data-message-author-role="assistant"]';
// Reading runs headless by default; set CHATGPT_HEADLESS=false to watch it.
const HEADLESS = (process.env.CHATGPT_HEADLESS || 'true') !== 'false';

let _ctx = null;

async function getContext() {
  if (_ctx) return _ctx;
  if (!process.env.CHATGPT_CDP && !fs.existsSync(PROFILE_DIR)) {
    throw new Error('No saved session. Either run "node login.js" first, or set CHATGPT_CDP to reuse a running browser.');
  }
  _ctx = await launchCtx(HEADLESS);
  return _ctx;
}

async function triggerAgent(prompt) {
  const res = await fetch(AGENT_URL, {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + AGENT_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ input: prompt })
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { /* leave null */ }
  if (!res.ok || !data || !data.conversation_url) {
    throw new Error('Trigger failed (HTTP ' + res.status + '): ' + text.slice(0, 300));
  }
  return data.conversation_url;
}

// Open the conversation and wait for the agent's LAST reply to stop changing.
async function readAnswer(url) {
  const ctx = await getContext();
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector(ASSISTANT_SEL, { timeout: 120000 });

    // The workspace agent shows short, whimsical status lines before the real
    // answer ("Booting up agent", "Getting agent out of bed", "Calling forth
    // agent"...). Treat any short status-like line as "not the answer yet".
    const looksLikeLoading = (t) =>
      !t || (t.length < 45 && /agent|\.\.\.$|connect|boot|wak(e|ing)|online|out of bed|forth|establish|summon|round|bring/i.test(t));

    let last = '';
    let stable = 0;
    const POLL = 2000, MAX = 120;               // up to ~4 minutes
    for (let i = 0; i < MAX; i++) {
      await page.waitForTimeout(POLL);
      // If ChatGPT is still generating, keep waiting.
      let generating = 0;
      try { generating = await page.locator('[data-testid="stop-button"], button[aria-label*="Stop"]').count(); } catch (e) {}
      const texts = await page.$$eval(ASSISTANT_SEL, els => els.map(e => (e.innerText || '').trim()));
      const cur = texts.length ? texts[texts.length - 1] : '';
      if (generating || looksLikeLoading(cur)) { stable = 0; last = cur; continue; }
      if (cur && cur === last) {
        stable += 1;
        if (stable >= 3) return cur;            // stable ~6s AND a real (non-status) answer
      } else {
        stable = 0;
        last = cur;
      }
    }
    return last || '(no final answer captured — raise the wait, or the UI selector may need updating)';
  } finally {
    await page.close();
  }
}

module.exports = class WorkspaceAgentBrowserProvider {
  id() { return 'sales-intelligence-workspace-agent'; }

  async callApi(prompt) {
    if (!AGENT_URL || !AGENT_TOKEN) {
      return { error: 'Missing WORKSPACE_AGENT_URL or WORKSPACE_AGENT_TOKEN. Fill them in agent/tests/.env' };
    }
    try {
      const url = await triggerAgent(prompt);
      const output = await readAnswer(url);
      return { output };
    } catch (e) {
      return { error: e && e.message ? e.message : String(e) };
    }
  }
};

// Best-effort: close the browser when the test run finishes.
process.on('beforeExit', async () => { try { if (_ctx && !_ctx._isCdp) await _ctx.close(); } catch (e) {} });
