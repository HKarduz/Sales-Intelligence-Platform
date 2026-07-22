# Sales Intelligence Dashboard + A.D.A.

The **dashboard and voice-assistant surface** of the
[Sales Intelligence Platform](../README.md). It's an always-on, read-only web
view of the same pipeline, renewals, win/loss, and deal-risk data the ChatGPT
agent produces — plus **A.D.A.** (Advantive Data Assistant), a real-time
voice + chat assistant embedded in the page.

> **Portfolio note.** This is a sanitized copy. The agent's scoring logic ships
> with generated sample data (`../data/`, `../generate_fake_data.py`); the live
> dashboard reads Salesforce, so running it yourself needs your own Salesforce
> Connected App (see **Setup**). It's **advisory and read-only** — it never
> writes back to Salesforce.

## What it shows

- **Four KPI tiles** — New Business pipeline, Renewal pipeline (next 12 months, with a far-future guardrail), Substantive Win Rate (90 days), and Open Guardrail Breaks.
- **Deal Risk — Top Open Deals at Risk** — open deals flagged by Salesforce signals: no exec power, single-threaded, stalled, slipped close date, no next step, and **"Pushed Nx"** (close-date changes counted from field history). Sortable columns.
- **Drill-through everywhere** — click any KPI tile, chart bar, or renewal bucket to reveal the underlying deals with clickable Salesforce links. Deal lists have sortable headers and a search that queries **all** matching deals, not just the loaded page.
- **Filters** — a **View** filter (org-wide vs a specific rep/team) and a **Quarter** filter re-scope every panel.
- **Panels** — pipeline by close month, win/loss, Sales Cycle Length by motion (New Business vs Renewal), renewal T-30…T-120 buckets, forecast by category, forecast-vs-closed by product brand, pipeline-vs-won by rep, and an activity calendar (stage changes, tasks, events per day).
- **A.D.A.** — a floating, dashboard-aware assistant (reads the current View/Quarter) plus a full-page version. Voice + chat via the OpenAI Realtime API, grounded in Salesforce, Glyphic call intelligence, and LetterAI content, always citing sources.

## Architecture

```text
Browser (HTML/CSS/JS + Chart.js)          Express + jsforce             External
  |  GET /  → dashboard                         |                          |
  |  GET /api/... ─────────────────────────────►|  SOQL (read-only) ──────►| Salesforce
  |  ◄──────────────────────────── JSON ────────|  ◄────────── records ────|
  |                                             |                          |
  |  A.D.A. (WebRTC) ─► /api/realtime-session ──►| ───────────────────────►| OpenAI Realtime
  |  A.D.A. tools ────► /api/jarvis-tool ────────► Salesforce / Glyphic / LetterAI
```

The frontend never holds credentials or talks to Salesforce directly. The
Express server runs the SOQL and returns JSON, and it brokers A.D.A.'s realtime
session and tool calls — so **no API key ever reaches the browser**. Per-user
Salesforce OAuth scopes every request to the signed-in user.

## Tech stack

- **Backend:** Node.js + Express + jsforce; REST JSON endpoints; per-user Salesforce **OAuth 2.0**.
- **Frontend:** plain HTML/CSS/JS (no build step) + Chart.js.
- **A.D.A.:** OpenAI **Realtime API** (`gpt-realtime`) over **WebRTC**; function/tool-calling across ~15 Salesforce tools plus Glyphic and LetterAI; Whisper transcription.
- **Cloud / DevOps:** Azure App Service, deployed via GitHub Actions.

## Setup (local)

1. **Install Node.js 18+** ([nodejs.org](https://nodejs.org/)), then from `dashboard/`:
   ```bash
   npm install
   ```
2. **Create a Salesforce Connected App** (OAuth) in your own org and copy its Consumer Key / Consumer Secret.
3. **Copy `.env.example` → `.env`** and fill in your values:
   ```
   SF_CLIENT_ID=your_consumer_key
   SF_CLIENT_SECRET=your_consumer_secret
   SF_INSTANCE_URL=https://your-instance.my.salesforce.com
   SF_AUTHORIZE_URL=https://your-instance.my.salesforce.com/services/oauth2/authorize
   SF_TOKEN_URL=https://your-instance.my.salesforce.com/services/oauth2/token
   SF_CALLBACK_URL=http://localhost:3000/oauth/callback
   PORT=3000
   ```
   The Connected App must whitelist `SF_CALLBACK_URL`. `.env` is gitignored.
   *A.D.A. additionally needs an `OPENAI_API_KEY` (and Glyphic / LetterAI keys for those tools) set as environment variables.*
4. **Run** and open the app:
   ```bash
   npm start          # → http://localhost:3000
   ```
   Sign in with Salesforce; the dashboard loads live data. `Ctrl+C` to stop.

## File structure

```
dashboard/
├── package.json          # Project config and dependencies
├── server.js             # Express server, SOQL queries, ADA tools + realtime session
├── .env.example          # Template for environment variables
├── .gitignore
├── README.md             # This file
└── public/
    ├── index.html        # Dashboard page + embedded (floating) A.D.A.
    ├── styles.css         # Styling
    ├── dashboard.js      # Chart.js rendering, API calls, drill-through
    ├── jarvis.html        # Full-page A.D.A. (realtime)
    ├── jarvis-rt.js       # Realtime voice/chat engine (WebRTC + tools)
    └── jarvis-classic.html# Chat-only A.D.A. fallback
```

## Deploying to Azure App Service

The app runs unchanged locally and hosted — the server reads `PORT`,
`SF_CALLBACK_URL`, and OAuth credentials from environment variables (from
`.env` locally, from App Settings on Azure), and `app.set('trust proxy', 1)`
lets OAuth redirects respect Azure's HTTPS termination.

Pattern used: the dashboard code is pushed to a dedicated deploy branch (app
files at the branch root), and Azure's Deployment Center / a GitHub Actions
workflow deploys that branch on every push. On Azure, set the same keys that
live in local `.env` as **App Settings**, and add the Azure callback URL
(`https://<app-name>.azurewebsites.net/oauth/callback`) to the Connected App's
approved callback URLs alongside the localhost one.

## Governance

Advisory and **read-only**, per-user OAuth scoping, every figure traceable to a
Salesforce record, deterministic math, and fail-open integrations — the same
posture as the rest of the platform. No write-back to Salesforce, by design.

---

Built by Harun Karduz · AI & Systems Intern
