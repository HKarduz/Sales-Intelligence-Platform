# ADA — Architecture & How It Works

ADA is the voice assistant page inside the Sales Intelligence Dashboard. It lets a user talk to live
Salesforce sales data — by voice or text — and answers in a short, witty, spoken persona, with an
animated "orb." This document explains what it is, the methods used, the logic/data flow, the design
decisions, and operational notes (models, deploy, limits).

> One-line summary: **ADA is a browser voice front-end wrapped around an OpenAI tool-calling loop that
> queries live Salesforce through the dashboard's existing connection, with a persona, memory, and an
> audio-reactive orb.**

---

## 1. What ADA is (and is not)

- A **coded agent**: Node/Express server + the OpenAI API. It lives at `/jarvis.html` in the same web app
  as the dashboard and shares the dashboard's Salesforce login.
- **Not** the Sales Intelligence Agent. That one is a no-code **ChatGPT Workspace Agent** (configured in
  ChatGPT, prompt + knowledge + connectors). ADA is built in code on the dashboard server.
- Salesforce-only: ADA can see CRM data (via the dashboard's Salesforce connection). It does **not**
  connect to Glyphic or LetterAI, so it cannot answer about call sentiment, transcripts, or Advantive ONE
  positioning — and it says so when asked.

---

## 2. Components (the methods used)

| Layer | Technology | Purpose |
|---|---|---|
| Page UI | `public/jarvis.html`, `jarvis.css` | The HUD layout, orb, console, branding (ADA) |
| Front-end logic | `public/jarvis.js` (vanilla JS) | Voice I/O, orb animation, chat, memory, greeting |
| Voice input | Browser **Web Speech API** (`SpeechRecognition`) | Mic → text |
| Voice output | Browser **`speechSynthesis`** | ADA's reply → spoken (UK male voice) |
| The orb | HTML `<canvas>` + `requestAnimationFrame` | Idle "breathing"; audio-reactive when listening; pulse when speaking; boot-up animation |
| Audio reactivity | **Web Audio API** (`AnalyserNode` on the mic) | Drives the orb's rings from the user's voice volume |
| Brain | Server endpoint `POST /api/jarvis-chat` | Calls the OpenAI API with persona + tool-calling |
| Data access | **OpenAI function/tool calling** → SOQL via the dashboard's Salesforce connection (jsforce) | Live, grounded answers |
| Identity | `GET /api/jarvis-whoami` → `jarvisCurrentUser()` | Look up the logged-in user → name + role |
| Memory | client conversation array sent as `history` + browser `localStorage` | Context within a chat + persistence across sessions |

All of this is **additive** to the dashboard: new files (`jarvis.*`) plus new endpoints (`/api/jarvis-chat`,
`/api/jarvis-whoami`). It does not modify the dashboard's own pages or endpoints.

---

## 3. Core logic — one conversation turn

1. The user speaks (or types). `SpeechRecognition` transcribes speech to text.
2. The page POSTs `{ message, history }` to `/api/jarvis-chat` (`history` = recent turns, capped, for context).
3. The server builds the prompt:
   - **Persona** (witty, dry, professional; spoken-style; rules below)
   - **Today's date** (computed server-side each request → relative dates like "next 45 days" are always correct)
   - **The user's name & role** (from `jarvisCurrentUser()` → addressed by first name, tone tailored to leadership/manager/rep)
   - **Recent conversation history**
   - **The user's message**
   - **The tool definitions** ADA may call
4. The LLM decides: answer directly, or **call a tool**.
5. If it calls a tool (e.g. `renewals_for("Dennis Okafor")`), the server:
   - resolves the person → their **team** (walks `User.ManagerId` to build the subtree),
   - runs the tool's **SOQL** against Salesforce,
   - returns the real data to the LLM.
6. The LLM reads the data, may call more tools (loop, capped at a few rounds), then writes a short answer.
7. The page renders the answer and **speaks** it; the orb pulses; the turn is saved to `localStorage`.

### Tools ADA can call (each runs SOQL server-side)
- `query_opportunities` — count/list opps for a person (team by default) or org-wide, filtered by open/closed, close month/range, stage.
- `renewals_for` — renewal buckets (Past Due / T-30 / T-45 / T-60 / T-90 / T-120) for a person/team or org.
- `pipeline_for` — pipeline by stage for a person/team or org.
- `deals_at_risk_for` — top at-risk open deals (Salesforce signals) for a person/team or org.
- `find_opportunity` — look up a specific deal by name.
- `score_opportunity` — Selling Health + Data Quality score for one deal (Salesforce-only port of the agent's `score_deal` rubric).
- `win_loss_summary` — substantive vs administrative split, win rate, top loss reasons.
- `crm_hygiene` — blank NextStep / stale activity / late-stage missing competitor counts.

---

## 4. Design decisions (the "why")

- **Tool-calling, not a data dump.** ADA doesn't "know" the numbers; it fetches them live per question. This
  makes answers current and grounded instead of hallucinated, and was the fix for the early version that
  only summarized a static snapshot and gave wrong answers.
- **Reuse the dashboard's plumbing.** Tools use the same Salesforce connection and scope-resolver the
  dashboard already uses — one source of truth for queries.
- **Scope = the person's book.** For a manager, "their opportunities" means their whole team (the
  `ManagerId` subtree), unless the user says "personally."
- **Grounded by rule.** The persona forbids inventing numbers/dates; today's date is injected each request.
- **Honest about limits.** Salesforce-only; it states when something (call sentiment, AONE positioning) is
  outside its reach rather than faking it.
- **Isolated & reversible.** Built as additive files + endpoints without touching the dashboard. Graceful
  fallbacks: missing OpenAI key, failed tool, or unsupported voice all degrade instead of breaking.
- **Personality & presence.** Persona + name-aware greeting on every open + boot sequence + "working…"
  acknowledgements while querying, to feel like an assistant rather than a form.

---

## 5. OpenAI model selection

ADA is latency-sensitive (interactive voice) and does short, structured tool-calling turns, so favor a
**fast, low-cost model** over maximum reasoning. Function calling is supported across the OpenAI lineup.

- **Default (recommended):** a fast "mini/nano" model (e.g. GPT-5.4 nano or a 5.x-mini). Snappy, cheap,
  plenty capable for tool selection + short summaries.
- **Upgrade if answers feel shallow:** GPT-5.4 — strong cost/quality balance.
- **Flagship (GPT-5.5):** overkill/expensive for ADA's use; reserve for heavy analysis.
- **Avoid** slow "reasoning" (o-series) models for live voice — they add latency.

The model is now controlled by the **`OPENAI_MODEL`** env var (in `server.js`, the `/api/jarvis-chat`
block: `process.env.OPENAI_MODEL || 'gpt-4o-mini'`). Set it in Azure App Service application settings to
switch models with **no code change / no redeploy**; if unset, it falls back to `gpt-4o-mini`. The chosen
model must be enabled for the API key by whoever administers OpenAI access. **Recommended:** a current
fast **mini** model (better tool-calling reliability than nano at trivially higher cost for this volume).

> Model names and prices change — confirm current options at the OpenAI pricing/models pages.

---

## 6. Deployment & configuration

- ADA ships with the dashboard via the normal deploy (`deploy-dashboard.ps1` → GitHub `dashboard-deploy`
  branch → Azure). No separate site or URL — it's the `/jarvis.html` page of the same app.
- **Required setting:** `OPENAI_API_KEY` in the Azure App Service application settings (never in git). The
  page and data load without it, but the chat brain replies "reasoning core offline" until it's set.
- Voice is the browser's built-in UK-male voice (quality varies by browser). A future upgrade is ElevenLabs
  for a realistic British voice (needs an ElevenLabs key + a small TTS endpoint; falls back to the browser
  voice if absent).

---

## 7. File map

| File | Role |
|---|---|
| `dashboard/public/jarvis.html` | ADA page markup (header, orb, console) |
| `dashboard/public/jarvis.css` | ADA HUD styling (Advantive palette: Black bg, Frost orb, Orange accents) |
| `dashboard/public/jarvis.js` | Voice I/O, orb animation, chat, memory, greeting, boot/working lines |
| `dashboard/server.js` | `/api/jarvis-chat` (tool-calling brain), `/api/jarvis-whoami`, the tools + persona |

(Note: filenames keep the `jarvis` prefix internally; only the user-visible name is "ADA". The route is
`/jarvis.html`.)

---

## 8. Known limits / future ideas

- Salesforce-only (no Glyphic/LetterAI) — call sentiment & AONE positioning are out of scope.
- Voice realism is limited by the browser's built-in voices → ElevenLabs is the biggest "feel" upgrade.
- Memory is per-browser (`localStorage`) — not shared across devices (would need a datastore).
- Possible next steps: ElevenLabs voice, proactive open ("2 deals slipped overnight — want them?"),
  wake-word/continuous listening, sound design.
