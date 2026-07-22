# Sales Intelligence Agent — Quick Start

## What this is

A custom ChatGPT-based assistant for Advantive Sales and
Customer Success. It reads from Salesforce, Outlook, and
Glyphic to help you score deal health, prep for meetings,
spot pipeline risk, and surface competitive intelligence —
without writing back to any system on its own.

The agent is **advisory only**. It never updates Salesforce
records, never sends customer-facing email, and never grades
individual reps. Every recommendation is yours to accept,
change, or ignore.

## What the agent will and won't do

Three rules govern every output:

1. **No autonomous actions.** The agent will draft a NextStep
   update for you to paste into Salesforce, and draft an email
   for you to send from Outlook. There is no "execute" button.
2. **Approved-source competitive content only.** Battle cards
   come from curated files reviewed by Sales leadership and
   Legal. The agent will not invent competitive claims or pull
   from random web sources.
3. **Coaching, not evaluation.** Win/loss reports and patterns
   are aggregated by segment, region, product, or competitor.
   Individual rep performance is out of scope.

If a recommendation surprises you, ask the agent to show its
reasoning and the Salesforce records it used. Every output
cites its sources.

## What you can ask it

The agent has nine capabilities. Phrase your question naturally
— the agent routes to the right one.

**Per-deal health score.** *"Score opportunity OPP-12345"* or
*"what's the health on the Cascadian Orchards deal?"*
Returns: two separate scores — **Selling Health** (0-100, real
selling risk) and **Data Quality** (0-100, Salesforce
reliability) — health band per score (Healthy / Watch / At
Risk / Critical), Primary Competitor status, top risk factors,
one recommended action.

**Weekly pipeline review.** *"Run the weekly pipeline review."*
Returns: executive summary with audience routing (Sales
Leadership / Manager / Rep / Sales Ops), Selling Health
distribution chart, Stage distribution chart, action items
grouped by audience (Hygiene / Executive Escalation /
Account-Level Reviews / Coaching), Deal Desk Guardrail
breaks (material + GM-tier), wins and losses, single recommended
focus area.

**CRM hygiene check.** *"Run the CRM hygiene check"* or
*"audit hygiene for my book."*
Returns: field completeness %, gap to the 95% target,
Field-Completeness chart, per-owner fix lists with
deduplication, Sales Ops batch cleanup candidates, leadership
red flags, enablement signals, Glyphic ghost-activity detection.

**Competitive battle card.** *"Pull the Epicor battle card"* or
*"what do we say against NetSuite?"*
Returns: positioning, known weaknesses, Advantive proof points,
recent loss patterns, verbatim customer mentions of competitors
from recent Glyphic calls — all from approved sources.

**Meeting prep brief.** *"Prep me for my 2pm with InfinityQS"*
or *"brief on tomorrow's Northfield Beverage call."*
Returns: account context, open opps, last-activity summary,
Glyphic insights from prior calls, MEDDPICC status,
recommended talking points.

**Win/loss pattern report.** *"What's our loss pattern against
SAP?"* or *"show win patterns this quarter."*
Returns: substantive vs administrative loss split, aggregate
trends only — never named-individual coaching. Win rate
computed from substantive losses only (administrative records
routed to hygiene workflow). Glyphic call themes when
available.

**Closed-deal reality check.** *"Run a closed-deal reality
check"* or *"any Closed Lost deals still talking to us?"*
Returns: premature-close recovery candidates (Closed Lost with
post-close Glyphic engagement) and post-close churn risk on
recent wins (Closed Won with declining post-close sentiment).

**Email & proposal drafting.** *"Draft a follow-up email to
the Acme team after yesterday's call"* or *"help me write the
proposal recap."*
Returns: drafted message in Hamster Revolution style — Bottom
Line First, action-anchored subject line — saved to your
Outlook Drafts folder for review and send. The agent never
sends customer email itself.

**Scheduled report delivery.** *"Schedule the weekly review
to the SI Agent Test channel every Monday at 8am."*
Returns: a configured schedule that posts the weekly pipeline
review or CRM hygiene check to a Teams channel on cadence.
Internal channels only — never customer-facing.

## What different roles get most out of it

**Reps and CSMs** lean on per-deal scoring, meeting prep, and
battle cards. Fastest wins: score any deal you're unsure about
before a forecast call, and use meeting prep instead of
cold-reading the Salesforce record on your way into the call.

**Sales managers** use the weekly pipeline review, CRM hygiene
check, and per-owner action lists for 1:1s and forecast
huddles. Remember the coaching-vs-evaluation rule: discuss
patterns, not scorecards.

**Sales leadership** consumes the weekly pipeline review's
Executive Escalation section and the win/loss pattern reports.
The agent is designed so you can scan in 3 minutes and find
the one thing that matters this week.

## Quality-of-life tips

- Reference deals by Opportunity ID when possible. Names are
  ambiguous; IDs aren't.
- If output looks wrong, ask *"show me the query and the
  records you used"* — the agent will surface its raw inputs.
- Currencies are reported as USD subtotals plus a non-USD
  count. The agent does not silently FX-convert.
- Salesforce links in outputs are clickable.

## Where to get help

- Technical issues, missing data, wrong outputs: [contact — Harun Karduz]
- Feature requests or new use cases: [contact — Harun Karduz]
- Battle card content changes: route through Sales leadership
  and Legal approval (see governance).

This is v1. Capabilities and outputs will evolve based on what
reps and leaders actually use. Push back when something feels
off — that's the fastest path to making it better.