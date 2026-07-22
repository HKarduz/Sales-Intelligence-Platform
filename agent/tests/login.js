/*
 * login.js — run this ONCE.
 * Opens your real Chrome to ChatGPT with a saved profile. Log in normally
 * (password, MFA, whatever your org uses). When you can see your normal ChatGPT
 * home page, come back to the terminal and press ENTER. Your session is saved in
 * the profile folder (gitignored), so the test runner stays logged in as you.
 */
const { launchCtx, PROFILE_DIR } = require('./browser');

(async () => {
  const ctx = await launchCtx(false); // visible window so you can log in
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto('https://chatgpt.com/');

  console.log('\n>>> A Chrome window opened. Log in to ChatGPT there.');
  console.log('>>> Once you can see your normal ChatGPT home page, come back and press ENTER here.\n');
  await new Promise((resolve) => process.stdin.once('data', resolve));

  console.log('\nSession saved in ' + PROFILE_DIR + '. You can close the window. Setup done.');
  await ctx.close();
  process.exit(0);
})();
