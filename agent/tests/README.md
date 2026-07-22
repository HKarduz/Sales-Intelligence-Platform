# Automated tests for the Sales Intelligence ChatGPT Workspace agent

These tests call the **ChatGPT Workspace agent** (the one living in ChatGPT, with
your skills) through its API channel, capture its answers, and grade them
automatically. ADA (the separate voice/dashboard app) is not involved here.

The tool doing the work is **Promptfoo** — a small open-source test runner for AI.
You describe questions and what a good answer looks like; it runs them and reports
pass/fail.

Files here:
- `promptfooconfig.yaml` — the list of test questions and how each is graded.
- `provider.js` — the adapter that sends a question to your agent's API.
- `.env.example` — the tokens/keys you fill in (copy to `.env`).

---

## Step 1 — Turn on the agent's API channel (in ChatGPT)

1. Open the **Sales Intelligence agent** in the ChatGPT agent builder.
2. Add a new **channel** and choose **API**.
3. ChatGPT shows an example request and response for the API. **Keep that tab
   open** — you'll copy two things from it in Step 4:
   - the **endpoint URL**
   - the **field names** it expects (the request) and returns (the response).

## Step 2 — Create the access token (in ChatGPT)

1. Go to **ChatGPT Admin → Access token**.
2. Create a token with the **Workspace Agents** scope.
3. Copy it somewhere safe for Step 3 (you won't see it again).

## Step 3 — Put your keys in a local file

1. In this folder (`agent/tests/`), copy `.env.example` to a new file named `.env`.
2. Fill in:
   - `WORKSPACE_AGENT_TOKEN` — the token from Step 2
   - `WORKSPACE_AGENT_URL` — the endpoint URL from Step 1
   - `OPENAI_API_KEY` — a normal OpenAI key (used only to *grade* answers)
3. `.env` is gitignored, so it won't be committed.

## Step 4 — Install the browser reader (one-time)

The agent's API only returns a **link** to the ChatGPT conversation, not the
answer text. So the runner opens that conversation in a logged-in browser and
reads the reply. Set this up once, from this folder:

```bash
cd agent/tests
npm init -y
npm install playwright
npx playwright install chromium
node login.js
```

`node login.js` opens your real Chrome — log in to ChatGPT normally, then come
back to the terminal and press ENTER. Your session is saved in a `chatgpt-profile`
folder (gitignored). Using real Chrome (not the bundled browser) is what avoids
ChatGPT's bot-detection error. You only redo this if the session later expires.

### If corporate SSO (Okta) blocks the login

Company SSO often refuses a fresh, script-launched browser (device trust lives in
your enrolled browser — usually Edge). Two options:

- **Use Edge:** set `CHATGPT_CHANNEL=msedge` in `.env`, then `node login.js`.
- **Reuse a browser you're already signed into (most reliable):**
  1. Fully quit Edge (no windows, none in the tray).
  2. Launch it with a debug port:
     `& "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --remote-debugging-port=9222`
  3. In that window, sign in to chatgpt.com normally.
  4. Set `CHATGPT_CDP=http://localhost:9222` in `.env`, leave Edge open, and run
     `npx promptfoo@latest eval`. The runner attaches to that window (good for
     runs you start yourself; not for unattended nightly runs).

## Step 5 — Run the tests

You need Node.js (you already have it for the dashboard). From this folder:

```bash
cd agent/tests
npx promptfoo@latest eval
```

To run each question a few times (agents vary run-to-run, so this shows how
consistent it is):

```bash
npx promptfoo@latest eval --repeat 3
```

Each test **triggers the agent and waits for its reply in the browser**, so a run
takes a while (up to a minute or two per question). Keep the case list small at
first. If nothing is read back, see Troubleshooting at the bottom.

## Step 6 — Read the results

- The terminal prints a pass/fail table.
- For a nicer view in your browser:

```bash
npx promptfoo@latest view
```

Green = passed the grader. Red = failed — click it to see the agent's actual
answer and why the grader failed. Fix the skill in ChatGPT, run again.

---

## What's being tested

- **Skill coverage** — a couple of normal questions per skill (pipeline, win/loss,
  renewals). Graded by an LLM judge against a short description of a good answer.
- **Regression cases** — the bugs you already found (FBM call matching, Bimbo
  over-broadening, executive-contact wording, advisory-only refusal, date-span).
  These lock in the fixes so they can't silently come back.
- **Ground-truth (starter)** — one numeric question, graded softly for now.

Add more cases by copying a block in `promptfooconfig.yaml`. Your
`agent/governance/known_inconsistencies.md` is a good source of regression cases.

---

## Level 2 — Hard ground-truth checks (compare numbers to Salesforce)

Right now the numeric question is graded softly ("gives a number"). To make it a
*hard* check, compare the agent's number to the real Salesforce number.

1. `npm install jsforce dotenv` in this folder.
2. Add a small helper `groundtruth.js` that logs into Salesforce and runs the
   same SOQL the skill would (returning the true count).
3. In `promptfooconfig.yaml`, replace that test's `llm-rubric` with a
   `javascript` assertion that calls the helper and checks the agent's number is
   within a small tolerance of the true count.

This turns "did it give a number" into "did it give the *right* number" — the
automated version of the manual cross-checks. Ask and I'll write the helper.

---

## Level 3 — Run it automatically

- **Before publishing a skill change:** run `npx promptfoo@latest eval` and make
  sure the regression cases still pass.
- **On a schedule:** run nightly and post the pass rate to Teams. This is a great
  first n8n workflow (schedule → run eval → summarize → Teams message).

## Note on cost

After the free preview window, Workspace agent runs use Codex credits, and the
grader uses OpenAI tokens. Keep the case list and `--repeat` count sensible so a
full run stays cheap.

---

## Troubleshooting the browser reader

- **"Oops, an error occurred" / "Unexpected token '<' ... not valid JSON" on the
  ChatGPT page** → that's ChatGPT's bot-detection. This setup uses your real
  Chrome to avoid it. If it still happens: make sure Google Chrome is installed
  (the runner prefers it over the bundled browser), delete the `chatgpt-profile`
  folder, and run `node login.js` again in a visible window.
- **"No saved session"** → run `node login.js` and log in first.
- **It opens but reads nothing / "selector may need updating"** → ChatGPT changed
  how it tags messages. Set a different selector in `.env`, e.g.
  `CHATGPT_ASSISTANT_SELECTOR=[data-message-author-role="assistant"]`, or watch it
  work by setting `CHATGPT_HEADLESS=false` to see the page.
- **Blocked / stuck on a challenge in headless mode** → set `CHATGPT_HEADLESS=false`
  in `.env` so a real window is used; re-run `node login.js` if the session expired.
- **The conversation opens but is empty / "you don't have access"** → the agent
  ran under a different identity than the one you logged in as. Make sure you log
  in with the account that owns/*can see* the agent's conversations.
- **Runs feel slow** → that's expected; each test starts the agent and waits for a
  full reply. Trim the case list or run a subset while iterating.
