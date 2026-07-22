/*
 * browser.js — gets a browser the ChatGPT/Okta login will accept.
 *
 * Corporate SSO (Okta) trusts your real, enrolled browser — usually Microsoft
 * Edge on a managed Windows machine. Two supported modes:
 *
 *   1. Launch a browser with a saved profile (set CHATGPT_CHANNEL=msedge to use
 *      Edge instead of Chrome). Good if SSO signs you in.
 *   2. REUSE a browser you already opened and logged in (best for strict SSO):
 *      set CHATGPT_CDP=http://localhost:9222 and the runner attaches to it
 *      instead of logging in itself.
 */
const { chromium } = require('playwright');

const PROFILE_DIR = process.env.CHATGPT_PROFILE_DIR || './chatgpt-profile';
const CHANNEL = process.env.CHATGPT_CHANNEL || 'chrome';   // 'chrome' or 'msedge'
const CDP = process.env.CHATGPT_CDP || '';                 // e.g. http://localhost:9222

async function launchCtx(headless) {
  // Mode 2: attach to an already-running, already-logged-in browser.
  if (CDP) {
    // Force IPv4 — Node often resolves "localhost" to ::1, but the debug port
    // listens on 127.0.0.1, which caused ECONNREFUSED ::1:9222.
    const endpoint = CDP.replace('localhost', '127.0.0.1');
    const browser = await chromium.connectOverCDP(endpoint);
    const ctx = browser.contexts()[0] || (await browser.newContext());
    ctx._isCdp = true; // so callers know not to close the user's browser
    return ctx;
  }

  // Mode 1: launch our own window with a saved profile.
  const opts = {
    headless: !!headless,
    viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
    ignoreDefaultArgs: ['--enable-automation']
  };
  try {
    return await chromium.launchPersistentContext(PROFILE_DIR, Object.assign({ channel: CHANNEL }, opts));
  } catch (e) {
    // Requested channel not installed -> fall back to Playwright's bundled browser.
    return await chromium.launchPersistentContext(PROFILE_DIR, opts);
  }
}

module.exports = { launchCtx, PROFILE_DIR, CDP };
