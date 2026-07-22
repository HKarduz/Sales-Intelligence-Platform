# Sales Intelligence Platform

A three-surface AI platform for a B2B sales org — one shared, governed
intelligence layer delivered through **(1) a ChatGPT Workspace agent**,
**(2) a live Salesforce web dashboard**, and **(3) A.D.A., a real-time
voice + chat assistant** embedded in that dashboard. It reads Salesforce,
call intelligence (Glyphic), LetterAI, Outlook, and Microsoft Teams to score
deal health, track the renewal portfolio, prepare meeting briefs, surface
approved competitive intelligence, coach reps, and post recurring reports to
Teams. Built by Harun Karduz (AI & Systems Intern) during a summer internship
at Advantive.

Everything is **advisory and read-only** — it never writes to Salesforce,
never sends customer email, and never grades individual reps.

> **📌 Public / portfolio version.** This repository runs on **fake, generated
> sample data** — no real Advantive, customer, or CRM data is included. The
> account names, deals, contacts, and numbers under `data/` are synthetic
> (see `generate_fake_data.py`), and all credentials are placeholders in the
> `.env.example` files. It's a sanitized copy of my internship project, shared
> to show how it's built; it runs standalone against the sample data without
> any company systems or secrets.

## Architecture

Three surfaces, one intelligence layer. The same read-only data logic and
governance power all three — each surface is just a different way in.

```mermaid
flowchart LR
  subgraph Sources["Data sources (read-only)"]
    SF[Salesforce]
    GL[Glyphic / calls]
    LA[LetterAI]
    OL[Outlook]
    TM[Teams]
  end
  subgraph Core["Intelligence layer — advisory, governed"]
    Q[SOQL queries]
    P[Deterministic Python scoring]
    SK[Modular skills / tools]
  end
  subgraph Surfaces
    AG[ChatGPT Workspace Agent]
    DB[Web Dashboard · Chart.js]
    ADA[A.D.A. · voice + chat]
  end
  Sources --> Core --> Surfaces
```

- **ChatGPT Workspace Agent** — modular skills exposed through natural-language prompts; all math runs through deterministic Python (identical inputs → identical numbers).
- **Web dashboard** — Node.js + Express + jsforce backend on Azure App Service; a plain HTML/CSS/JS + Chart.js frontend; **per-user Salesforce OAuth** so each viewer sees only their own book.
- **A.D.A.** — a voice + chat assistant on the dashboard using the **OpenAI Realtime API** (WebRTC) with tool-calling across ~15 Salesforce tools plus Glyphic and LetterAI. The floating version reads the current on-screen dashboard view.

*(This public copy runs on generated sample data — no external systems or secrets required.)*

## Tech stack & skills

| Area | Details |
|---|---|
| **Languages** | JavaScript (Node.js), Python, HTML/CSS, SOQL |
| **Backend** | Node.js + Express, jsforce (Salesforce API), REST JSON endpoints, OAuth 2.0 (per-user) |
| **Frontend** | Vanilla HTML/CSS/JS, Chart.js; drill-through tables with client- and server-side search + column sorting; responsive dashboard UI |
| **AI / voice** | OpenAI Realtime API (`gpt-realtime`) over WebRTC for live voice; function/tool-calling; Whisper transcription; ChatGPT Workspace Agents with modular skills; prompt engineering + governance guardrails |
| **Integrations** | Salesforce, Glyphic (call intelligence), LetterAI (MCP over streamable HTTP), Microsoft Outlook, Microsoft Teams |
| **Cloud / DevOps** | Azure App Service, GitHub Actions CI/CD, environment-based secrets |
| **Data** | Deterministic scoring in Python; synthetic data generation (`generate_fake_data.py`) for this public build |
| **Design practices** | Advisory / read-only by design, source citation on every claim, determinism on math, per-user data scoping, fail-open integrations |

## What's been built

### Skills

| Skill | What it does |
|---|---|
| `per-deal-health-scoring` | Single-deal deep dive. Selling Health and Data Quality reported as separate scores, with fired rules and point deductions. Glyphic-enriched. Late-stage Primary Competitor disclosure. RFP routing line when NextStep, opp name, or stage signals an active RFP. |
| `weekly-pipeline-review` | Pipeline health summary, audience-aware (Leadership / Manager / Rep / Sales Ops). At-risk deals, top stalled deals, Deal Desk Guardrail breaks, Sales Cycle by motion, Competitor Capture chart. |
| `crm-hygiene-check` | Data-quality sweep across blank NextStep, stale activity, missing competitor on late-stage deals, Contact Roles, plus per-owner fix lists. Account-level Glyphic ghost-activity detection. |
| `win-loss-pattern` | Closed-deal pattern analysis with substantive-vs-administrative loss split, Sales Cycle Length (Type-split: New Business vs Renewal), Lost-without-competitor KPI, Glyphic transcript discrepancy callouts. |
| `closed-deal-reality-check` | Premature Closed Lost candidates (post-close Glyphic engagement) plus post-close churn risk on recent wins. Five-category admin filter. |
| `battle-card` | Competitor-specific brief tied to a deal or general inquiry. Approved-source-only positioning. Surfaces verbatim Glyphic customer mentions and transcript-derived discrepancy reads. Now augmented with LetterAI approved-content matches. |
| `meeting-prep` | Pre-meeting brief blending Salesforce + Outlook + Glyphic. Transcript-derived insight per call reviewed. |
| `deal-desk-analysis` | Discount leakage, payment-term concessions, guardrail-break analysis on bookings. Aggregate dollar view of concessions. |
| `renewal-t-x-automation` | Renewal portfolio by T-30 / T-45 / T-60 / T-90 / Past Due, month pressure rollup, manager concentration, USD + FX rollup, past-due triage with Action lines. |
| `at-risk-open-accounts` | LLM-judgment churn warning on OPEN deals based on Glyphic transcript signals. Manager-tier coaching artifact. Different from closed-deal recovery. |
| `advantive-one-positioning` | Per-rep coaching score on Advantive ONE positioning across recent Glyphic calls. Five equally weighted factors (Mention, Timing, Pain anchoring, Feature specificity, Customer engagement). |
| `email-proposal-drafting` | Customer-facing email drafts saved to Outlook drafts. Reads prior email thread with the recipient, detects replies after the last Glyphic call, mirrors the customer's salutation pattern. Hamster Revolution style. Never sends. |
| `enablement-content-lookup` | LetterAI Knowledge Base wrapper. Invoked by other skills as enrichment and directly by user prompts asking for approved content — even when "LetterAI" is not named. |
| `scheduled-report-delivery` | Teams post automation. DM mode is the default; channel mode is opt-in. Users schedule recurring reports through the ChatGPT Workspace Agent's Automations tab. |
| `how-to-use` | In-agent meta-help so anyone can ask "what can you do?" and get a role-aware tour. |

### Knowledge files

| File | Purpose |
|---|---|
| `Sales_Intelligence_Agent_Playbook.pdf` | Role-based usage playbook. Lives at the repo root and is also uploaded to the agent so users can ask "show me the role playbook" and get a role-tailored summary. |
| `agent/knowledge/battle_cards/amtech.md` | Competitive battle card — Amtech (packaging mfg) |
| `agent/knowledge/battle_cards/netsuite.md` | Competitive battle card — NetSuite (distribution) |
| `agent/knowledge/battle_cards/sap.md` | Competitive battle card — SAP (Food & Bev / enterprise) |
| `agent/knowledge/battle_cards/epicor.md` | Competitive battle card — Epicor (distribution) |
| `agent/knowledge/battle_cards/_watch_list.md` | Long-tail competitors (Aptean, NorthScope, Insequence, Fishbowl, Acumatica, QC Calc, Siemens) |

### Governance and documentation

| Artifact | Purpose |
|---|---|
| `agent/instructions.md` | Master operating instructions — role classification, scope inference, hierarchy traversal, governance rules, link formatting, owner-classification taxonomy, audience routing, per-rep naming policy, library-agnostic chart rules, role playbook lookup. |
| `agent/USER_GUIDE.md` | End-user quick-start guide for reps, managers, and leadership. |
| `agent/governance/scoring_rubric_review.md` | Original rubric one-pager sent to stakeholders. |
| `agent/governance/stakeholder_meeting_prep.md` | Reference for the current rubric values, governance items, and per-LoB rollout positions. |
| `agent/governance/per_lob_agents_v2_design.md` | Design doc for per-LoB rollout (Packaging, Manufacturing, Distribution, Quality). |
| `agent/governance/known_inconsistencies.md` | Living document tracking same-prompt-different-output cases (true LLM non-determinism, not bugs). |

### Dashboard + ADA

A complementary web dashboard for stakeholders who want to glance
at the data without chatting with the agent, plus **ADA** (Advantive
Data Assistant) — a voice + chat assistant embedded in the dashboard.
Both pull live from Salesforce using the same SOQL logic the agent
uses, and are deployed on Azure App Service with **per-user Salesforce
OAuth**, so every viewer sees only their own book of business.

| Item | State |
|---|---|
| Hosting | Deployed on **Azure App Service** (Node.js + Express + jsforce backend, plain HTML + Chart.js frontend). Advantive brand colors (Dark Navy `#011E41`, Orange `#FF5F00`, Sky Blue `#80CAFF`). |
| Salesforce auth | Per-user OAuth (each session runs as the signed-in user). |
| KPI tiles | New Business pipeline, Renewal pipeline (next 12 mo, far-future guardrail), Substantive Win Rate (90d), Open Guardrail Breaks. |
| Deal Risk | Open deals flagged by Salesforce signals: no exec power, single-threaded, stalled, slipped close date, no next step, and **"Pushed Nx"** (close-date changes counted from field history). Sortable columns. |
| Drill-through | Every headline number is clickable to reveal the underlying deals with Salesforce links; deal lists have sortable column headers. |
| Filters | **View** (org-wide vs a specific rep or team) and **Quarter** re-scope every panel. |
| Panels | Pipeline by close month, Win/Loss, Sales Cycle Length (New Business vs Renewal), renewal T-X buckets, and an activity calendar (stage changes, tasks, events per day — sortable). |
| ADA | Floating dashboard-aware assistant (reads the current View/Quarter) plus a full-page assistant. OpenAI Realtime API for live voice + chat tool-calling. Grounds answers in Salesforce, Glyphic call intelligence, and LetterAI approved content. **Advisory only** — never writes to Salesforce. |

## Architecture principles

- **Advisory only.** Never sends customer communications, never
  writes to Salesforce, never takes autonomous actions. Every
  recommendation is human-actionable, not executed.
- **Salesforce as source of truth.** Read-only. Every claim
  cites a record link. No invented data.
- **Determinism on math.** Scoring runs through canonical Python
  functions the agent executes verbatim. No LLM-interpreted
  arithmetic.
- **Approved content only for competitive intel.** No web
  research, no fabricated competitor claims. Glyphic surfaces
  what the customer said; positioning content comes from
  approved battle cards and the LetterAI Knowledge Base.
- **Coaching, not individual evaluation.** Per-rep names appear
  only in leader-scoped factual data delivered to that rep's
  own manager — never in judgmental narrative, never in
  aggregate coaching.
- **Honest about uncertainty.** The agent explicitly states
  when data is missing, when caps are hit, when Glyphic
  coverage is sparse, or when sample sizes are too small to
  generalize.
- **Fail open on integrations.** If LetterAI, Outlook, Glyphic,
  or Teams is unreachable, the agent falls back to the next-
  best source rather than blocking the user.

## Connected data sources

- **Salesforce** (Advantive production org) — opportunities,
  accounts, contacts, owner classification, hierarchy
  traversal via `User.ManagerId`, loss reasons, NextStep,
  competitor capture. SOQL queries baked into skills for
  determinism.
- **Glyphic** — call narratives, sentiment, action items,
  MEDDPICC signals, competitor mentions, full transcripts.
  Drives churn detection on open accounts, AONE positioning
  scoring, Glyphic-rescue logic on stale Salesforce activity,
  transcript-derived discrepancy callouts.
- **LetterAI Knowledge Base** — approved talk tracks, objection
  handling, sales decks, competitive guidance, RFP automation.
  Called automatically when the user's prompt asks for
  enablement content, even when "LetterAI" is not named.
- **Microsoft Outlook** — calendar context for meeting prep,
  prior-thread context for follow-up drafts (reply detection,
  salutation matching, recipient verification), Drafts folder
  for outbound emails (never sends).
- **Microsoft Teams** — direct MCP integration with `Send chat
  message` and `Send channel message`. DM is the default
  delivery mode; channel is opt-in. Internal channels and
  DMs only — the agent refuses any external recipient.

## Stakeholders

| Person | Role | State |
|---|---|---|
| Jordan Vasquez | Senior Business Systems Engineer | Repo owner. Reviewed early iterations, feedback incorporated. |
| Jeffery Breisch | Director of Revenue Operations | Primary stakeholder. Rubric and governance review. |
| Marcus Halden | Sr. Manager, Revenue Operations | Validated the two-score rubric (Selling Health + Data Quality) and the Glyphic transcript-derived insight pattern. |
| Cody Tran | Systems Administrator, IT | Reviewed early iterations, feedback incorporated. Mentor on the dashboard project. |
| Dennis Okafor | Sales Leadership | Drove the renewal pipeline view (T-X buckets, manager rollup, past-due triage) and the leadership-shape of the Monday brief. |
| Priya Ramanathan | Sales Manager | Drove the per-rep Monday Team Coaching Brief, the AONE positioning scoring skill, the at-risk-open-accounts skill, and the move of the Friday Hygiene Check from 4 PM to noon. |

## Project structure

```
sales-intelligence-agent/
├── README.md                                       # This file
├── Sales_Intelligence_Agent_Playbook.pdf           # Role playbook (uploaded to agent)
├── .gitignore
│
├── agent/
│   ├── instructions.md                             # Master operating instructions
│   ├── USER_GUIDE.md                               # End-user quick-start
│   │
│   ├── skills/                                     # Modular ChatGPT Agent skills
│   │   ├── per-deal-health-scoring/SKILL.md
│   │   ├── weekly-pipeline-review/SKILL.md
│   │   ├── crm-hygiene-check/SKILL.md
│   │   ├── win-loss-pattern/SKILL.md
│   │   ├── closed-deal-reality-check/SKILL.md
│   │   ├── battle-card/SKILL.md
│   │   ├── meeting-prep/SKILL.md
│   │   ├── deal-desk-analysis/SKILL.md
│   │   ├── renewal-t-x-automation/SKILL.md
│   │   ├── at-risk-open-accounts/SKILL.md
│   │   ├── advantive-one-positioning/SKILL.md
│   │   ├── email-proposal-drafting/SKILL.md
│   │   ├── enablement-content-lookup/SKILL.md
│   │   ├── scheduled-report-delivery/SKILL.md
│   │   └── how-to-use/SKILL.md
│   │
│   ├── knowledge/
│   │   └── battle_cards/
│   │       ├── amtech.md
│   │       ├── netsuite.md
│   │       ├── sap.md
│   │       ├── epicor.md
│   │       └── _watch_list.md
│   │
│   └── governance/
│       ├── scoring_rubric_review.md
│       ├── stakeholder_meeting_prep.md
│       ├── per_lob_agents_v2_design.md
│       └── known_inconsistencies.md
│
├── dashboard/                                      # Web dashboard + ADA (Azure App Service)
│   ├── package.json
│   ├── server.js                                   # Express + jsforce; ADA tools, Realtime session, LetterAI client
│   ├── .env.example                                # Salesforce / OpenAI / LetterAI credentials template
│   ├── README.md
│   └── public/
│       ├── index.html                              # Advantive-branded dashboard + embedded ADA
│       ├── styles.css                              # Advantive color palette
│       ├── dashboard.js                            # Chart.js rendering + API calls + drill-through
│       ├── jarvis.html                             # Full-page ADA (realtime)
│       ├── jarvis-rt.js                            # Realtime voice/chat engine (WebRTC + tools)
│       └── jarvis-classic.html                     # Classic chat-only ADA (fallback)
│
├── data/                                           # Fake Salesforce JSON (Python-era testing)
│
├── research/
│   └── competitive_analysis_airspeed.md            # Glyphic / Airspeed / LetterAI competitive notes
│
├── deal_health_scorer.py                           # Python reference for scoring rules
└── generate_fake_data.py                           # Generates the fake data
```

## Built-in skills documentation

Each skill is self-documenting via its `SKILL.md` file in
`agent/skills/<skill-name>/`. The skill files include trigger
phrases, scope, required SOQL / Glyphic / LetterAI / Outlook /
Teams queries, output structure, validation checklists, and
governance rules specific to that capability.

For end-user orientation by role, see
`Sales_Intelligence_Agent_Playbook.pdf` at the repo root, or
just ask the agent: *"Show me the role playbook."*

---

Built by: Harun Karduz — Advantive AI & Systems Intern
