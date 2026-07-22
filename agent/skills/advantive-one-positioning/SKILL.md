---
name: advantive-one-positioning
description: Use when the user asks about how Sales reps are positioning Advantive ONE (Advantive's AI platform, launched April 2026), AIVA mentions, intelligent support agents or intelligent data agents being sold, AONE adoption in sales calls, or wants a coaching artifact on team positioning of Advantive's AI product. Triggers include "how are reps positioning Advantive ONE?", "Advantive ONE positioning score", "AONE conversation coverage", "who's pushing AIVA?", "show me Advantive ONE adoption in sales calls", "are reps selling Advantive ONE?", "AONE positioning by rep", "Advantive ONE in renewal calls", "rate Advantive ONE positioning". This is a coaching artifact tied to the renewal cohort and AONE strategic push.
---

# Advantive ONE Positioning Skill

## Purpose

Score how well Sales reps are positioning **Advantive ONE** in their
customer conversations, based on LLM evaluation of Glyphic call
transcripts. Manager-tier coaching artifact tied to the renewal
cohort + AONE strategic push.

**Why this skill exists:**

Advantive ONE (launched April 14, 2026) is Advantive's unified AI
platform — embedded intelligent support agents, intelligent data
agents, and the AIVA conversational interface across the entire
software portfolio. It is the strategic positioning lever for
renewals and competitive deals in 2026.

Sales Manager interview feedback (Priya Ramanathan, 06/08/2026):
*"Some level of scoring for the reps on how they are positioning
advantage one [sic], how aggressively they're positioning advantage
one... how well is the team doing?"*

Without this skill, the org has no visibility into whether reps are
actually selling AONE in their calls — or whether they're mentioning
it once at the end of a deck and moving on.

## Architecture

Three-step pipeline (same as at-risk-open-accounts):

1. **Salesforce pull (deterministic)** — get reps in audience scope
   and their open opportunities.
2. **Glyphic transcript evaluation (LLM judgment)** — for each call
   in the evaluation window, the LLM scores 5 equally-weighted
   factors (0-20 each, total 0-100) using the rubric below.
3. **Output formatting (Python canonical formatter)** — Python takes
   the LLM's structured scores and renders the deterministic output.
   Format locked; scoring judgment is not.

## Audience

- **Sales Manager**: their direct reports' calls. Per-rep scorecard
  + team rollup.
- **Sales Leadership**: org-wide subtree. Per-manager rollup +
  org-level coverage rate.
- **Rep / CSM**: own calls. Self-coaching artifact.
- **Non-sales** (Finance, IT, intern): ask once for intended scope
  before running.

See **Hierarchy traversal patterns** in main instructions.md for
the canonical SOQL filter resolution.

## When to invoke

- On-demand at any time
- Recommended monthly cadence per Sales Manager — coaches their
  team on AONE positioning over a rolling 30-day call window.
- Useful before quarterly business reviews to summarize team-wide
  AONE adoption.

## SOQL queries — RUN VERBATIM

### Query 1: open opportunities in scope

Append the appropriate OwnerId / Owner.ManagerId / OwnerId IN
(subtree) filter per the audience determination.

```
SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.Title, Owner.UserRole.Name, Owner.ManagerId,
       Owner.Manager.Name,
       Amount, CurrencyIsoCode, CloseDate, StageName,
       ForecastCategoryName, Type, Subtype__c
FROM Opportunity
WHERE IsClosed = false
  AND Amount > 0
  AND CloseDate <= NEXT_N_DAYS:180
  AND [audience scope filter]
ORDER BY Amount DESC
LIMIT 200
```

### Query 2: account contact emails (for Glyphic lookup)

```
SELECT Id, AccountId, Account.Name, Email
FROM Contact
WHERE AccountId IN ('[list of AccountIds from Query 1]')
  AND Email != null
LIMIT 600
```

### Glyphic transcript pull (per-rep, last 30 days)

For each rep in scope, query Glyphic:

1. Get all calls from the past 30 days where the rep was a
   participant (filter by rep's Advantive email).
2. For each call, extract:
   - Narrative summary
   - Full transcript or transcript chunks (depending on Glyphic
     API capability)
   - Participants (separating customer-side from Advantive-internal)
   - Call duration / talk-time distribution
   - Existing Glyphic insights (sentiment, MEDDPICC, pain points)
3. Cap evaluation at the most recent 5 calls per rep to keep
   response time tractable. Disclose the cap in the output.

## Scoring rubric — 5 EQUALLY-WEIGHTED FACTORS (0-20 each, total 0-100)

**This is the canonical rubric. The LLM scores each call against
each factor. All 5 factors weighted equally per user direction
(Harun, 06/09/2026). Total score = sum of the 5 factors.**

The agent MUST surface this rubric in the output (Methodology
section + per-rep breakdown) so the user understands what each
score reflects.

### Factor 1: Mention (0-20)

Was Advantive ONE / AIVA / AONE mentioned in the call at all?

- **0 points** — not mentioned anywhere in the call
- **5 points** — mentioned in passing, no elaboration
- **10 points** — mentioned briefly with minimal context
- **15 points** — introduced and discussed as a meaningful topic
- **20 points** — deliberately introduced as a central pitch theme

### Factor 2: Timing (0-20)

When in the call was Advantive ONE brought up? Early-call mentions
signal that the rep treats it as strategic; late mentions signal an
afterthought.

- **0 points** — not mentioned, OR mentioned only in closing/sign-off
- **5 points** — mentioned only in the last 25% of the call
- **10 points** — mentioned around the middle of the call
- **15 points** — introduced in the first 50% of the call
- **20 points** — introduced in the first 20% of the call (early
  framing)

### Factor 3: Pain anchoring (0-20)

Did the rep connect Advantive ONE to a specific customer pain
point, or was it a generic feature dump? Pain-anchored positioning
converts; feature dumps don't.

- **0 points** — not mentioned, OR mentioned with zero connection
  to customer's stated problems
- **5 points** — mentioned generically ("AI can help with various
  things")
- **10 points** — loosely connected ("this could help with what
  you mentioned")
- **15 points** — explicitly tied to ONE stated customer pain
  point with a clear value link
- **20 points** — tied to MULTIPLE stated customer pain points
  with specific value links, AND the customer acknowledged the
  connection

### Factor 4: Feature specificity (0-20)

Did the rep name specific Advantive ONE capabilities, or speak in
generalities? Specific features signal product depth; generalities
signal surface knowledge.

- **0 points** — not mentioned
- **5 points** — mentioned "AI" or "intelligence" without naming
  any features
- **10 points** — mentioned a category ("intelligent support",
  "data agents") without examples
- **15 points** — named ONE specific feature (e.g., AIVA, or
  Intelligent Support Agents, or Intelligent Data Agents) with
  what it does
- **20 points** — named MULTIPLE specific features with concrete
  what-it-does and a use case the customer could apply

### Factor 5: Customer engagement (0-20)

Did the customer engage with the AONE positioning? Did they ask
questions, push back, or stay silent? Engagement signals whether
positioning landed.

- **0 points** — Advantive ONE not mentioned, OR customer said
  nothing in response
- **5 points** — customer acknowledged briefly ("interesting")
  with no follow-up
- **10 points** — customer asked one clarifying question
- **15 points** — customer asked multiple questions or actively
  explored a use case
- **20 points** — customer requested a demo, deeper exploration,
  follow-up materials, or named a specific internal stakeholder
  to involve

### Total positioning score

Sum of the 5 factors, 0-100 scale:

- **65-100** — Strong positioning. Coaching reference for the team.
- **45-64** — Solid positioning, room to deepen specifically on
  weaker factors.
- **25-44** — Surface-level positioning. Coaching opportunity.
- **0-24** — Missed opportunity or no positioning at all. Coaching
  priority.

**Band rationale (06/09/2026):** Original 80/60/40 thresholds were
too aspirational for an early-stage product positioning motion.
Real team data showed every rep landing in Missed or At Risk even
when actively positioning AONE, which produced no useful
differentiation. New 65/45/25 thresholds preserve Strong as
aspirational but let Solid actually represent "this rep is doing
the work." The criteria per factor are unchanged — only the band
cutoffs moved.

**CRITICAL — DO NOT RESCALE SCORING TO MATCH NEW BANDS:**

The 0-20 per-factor scoring is determined ONLY by the observable
call evidence against the factor criteria above. It is NOT
determined by what band the rep "should" be in.

Failure mode (observed 06/09/2026): when bands were rebalanced
from 80/60/40 to 65/45/25, the agent reasoned backward — "Solid
starts at 45 now, so I should be more critical when scoring to
keep the rep distribution looking the same." This compressed all
scores downward. Marcus T. Ellery went from a previous 59/100 to
29.8/100 in the next run, even though his actual call behavior
didn't change. Wrong direction.

The correct logic is one-way:

1. Evaluate each call against the per-factor criteria. Each
   factor gets a 0-20 score based on what's observed in the
   transcript.
2. Sum and average to get the rep's score 0-100.
3. Apply the band labels (Strong/Solid/At Risk/Missed) to the
   resulting score.

**The band label is the OUTPUT of step 3, not an input to step 1
or step 2.** Do not start with "this rep should be At Risk" and
back-fit scores to land there. Do not adjust scoring conservatism
when band thresholds change.

A call where the rep mentioned AONE deliberately and tied it to
two customer pains should still score (e.g.) 15/20 on Mention and
18/20 on Pain anchoring — same as before. The band the resulting
total falls into is a downstream rendering decision, not a
scoring input.

The skill output MUST show the breakdown by factor for each rep
(not just the total). This is required per Dennis interview
feedback on rubric visibility: *"if you said, my rubric contains
these five things, and that's how I calculate a score... I want to
know what are one, two, three, four, and five."*

## Required LLM evaluation output (per call)

For each call the LLM evaluates, produce a dict with these exact
keys (Python formatter consumes this structure):

```python
{
    "call_id": "69abc...",
    "call_date": "2026-06-04",
    "opp_id": "006XXXXXXXXXXXXX",  # if call is linked to an Opp
    "opp_name": "...",
    "account_id": "001XXXXXXXXXXXXX",
    "account_name": "...",
    "rep_id": "005XXXXXXXXXXXXX",
    "rep_name": "Rep Name",
    "manager_id": "005YYYYYYYYYYYYY",
    "manager_name": "Manager Name",
    "scores": {
        "mention": 15,             # 0-20
        "timing": 10,              # 0-20
        "pain_anchoring": 5,       # 0-20
        "feature_specificity": 10, # 0-20
        "customer_engagement": 0,  # 0-20
    },
    "total_score": 40,  # sum of the 5 factors
    "label": "At Risk",  # band per the total
    "best_moment": "Quote from the transcript showing the
        strongest moment of AONE positioning, or noting if AONE
        wasn't mentioned at all. Keep under 300 chars.",
    "missed_opportunity": "Quote from transcript showing where the
        rep COULD HAVE positioned AONE but didn't, OR a description
        of the weakest factor. Keep under 300 chars. None if score
        is 80+.",
}
```

The LLM produces a Python list of these dicts (one per evaluated
call). The Python formatter renders them.

## Canonical formatter — RUN VERBATIM in code interpreter

```python
from datetime import date, datetime
from collections import defaultdict

SF_BASE = "https://advantive.lightning.force.com/lightning/r"
GLYPHIC_BASE = "https://app.glyphic.ai/calls"

def _glyphic_link(call_id, date_str):
    """Render a Glyphic call as a clickable markdown link."""
    if not call_id:
        return f"(no Glyphic call, {date_str or 'no date'})"
    short_id = call_id[:12] + "..." if len(call_id) > 12 else call_id
    return f"[Glyphic call {short_id}, {date_str}]({GLYPHIC_BASE}/{call_id})"

def _band(score):
    """Band thresholds. Strong is aspirational; Solid means
    consistent positioning; At Risk = surface-level; Missed = no
    real AONE positioning.

    Calibrated at 65/45/25 to reflect actual team data — original
    80/60/40 thresholds left every rep in At Risk or Missed
    despite real positioning effort. New thresholds preserve
    Strong as aspirational but let reps doing the work land in
    Solid instead of being uniformly flagged At Risk."""
    if score >= 65: return "Strong"
    if score >= 45: return "Solid"
    if score >= 25: return "At Risk"
    return "Missed"

def _band_emoji(label):
    return {
        "Strong": "🟢",
        "Solid": "🟡",
        "At Risk": "🟠",
        "Missed": "🔴",
    }.get(label, "⚪")

def _opp_link(opp_id, name):
    if not opp_id: return name
    return f"[{name}]({SF_BASE}/Opportunity/{opp_id}/view)"

def _account_link(account_id, name):
    if not account_id: return name
    return f"[{name}]({SF_BASE}/Account/{account_id}/view)"

def _user_link(user_id, name):
    if not user_id: return name
    return f"[{name}]({SF_BASE}/User/{user_id}/view)"

def _fmt_date(date_str):
    if not date_str: return "(no date)"
    try:
        d = datetime.strptime(date_str, "%Y-%m-%d").date()
        return d.strftime("%m/%d/%Y")
    except Exception:
        return date_str

def aggregate_by_rep(evaluations):
    """Returns {rep_name: {rep_id, manager_name, manager_id,
       calls_count, avg_score, avg_factors (dict), best_call,
       worst_call}}."""
    by_rep = defaultdict(lambda: {
        "rep_id": None, "manager_name": None, "manager_id": None,
        "calls": [],
    })
    for e in evaluations:
        r = e["rep_name"]
        by_rep[r]["rep_id"] = e["rep_id"]
        by_rep[r]["manager_name"] = e.get("manager_name")
        by_rep[r]["manager_id"] = e.get("manager_id")
        by_rep[r]["calls"].append(e)

    result = {}
    for rep, data in by_rep.items():
        n = len(data["calls"])
        avg = sum(c["total_score"] for c in data["calls"]) / n
        factor_avgs = {
            f: sum(c["scores"][f] for c in data["calls"]) / n
            for f in ["mention", "timing", "pain_anchoring",
                      "feature_specificity", "customer_engagement"]
        }
        best = max(data["calls"], key=lambda c: c["total_score"])
        worst = min(data["calls"], key=lambda c: c["total_score"])
        result[rep] = {
            "rep_id": data["rep_id"],
            "manager_name": data["manager_name"],
            "manager_id": data["manager_id"],
            "calls_count": n,
            "avg_score": round(avg, 1),
            "avg_label": _band(avg),
            "avg_factors": {k: round(v, 1) for k, v in factor_avgs.items()},
            "best_call": best,
            "worst_call": worst,
        }
    return result

def format_headline(evaluations, total_reps_in_scope):
    """Top-line summary sentence."""
    if not evaluations:
        return (
            f"Reviewed 0 calls in scope across {total_reps_in_scope} "
            f"reps. **No Glyphic call data available for the past 30 "
            f"days.** Recommend ensuring customer calls are being "
            f"recorded and synced to Glyphic."
        )

    n = len(evaluations)
    mentions = sum(1 for e in evaluations if e["scores"]["mention"] > 0)
    coverage_pct = round(100 * mentions / n, 1)
    avg = round(sum(e["total_score"] for e in evaluations) / n, 1)

    return (
        f"**Reviewed {n} calls across {total_reps_in_scope} reps in the "
        f"last 30 days.** **{mentions} of {n} calls ({coverage_pct}%) "
        f"mentioned Advantive ONE.** "
        f"Average team positioning score: **{avg}/100** ({_band(avg)})."
    )

def format_team_factor_rollup(evaluations):
    """Team-level factor averages so the user sees which factor is
    weakest org-wide."""
    if not evaluations:
        return ""

    n = len(evaluations)
    factor_avgs = {
        f: round(sum(e["scores"][f] for e in evaluations) / n, 1)
        for f in ["mention", "timing", "pain_anchoring",
                  "feature_specificity", "customer_engagement"]
    }

    factor_labels = {
        "mention": "Mention",
        "timing": "Timing",
        "pain_anchoring": "Pain anchoring",
        "feature_specificity": "Feature specificity",
        "customer_engagement": "Customer engagement",
    }

    rows = ["| Factor (0-20) | Team avg |", "|---|---|"]
    for key in ["mention", "timing", "pain_anchoring",
                "feature_specificity", "customer_engagement"]:
        rows.append(f"| {factor_labels[key]} | {factor_avgs[key]} |")

    # Identify weakest factor
    weakest = min(factor_avgs.items(), key=lambda x: x[1])
    interpretation = (
        f"\n\n**Weakest factor team-wide:** {factor_labels[weakest[0]]} "
        f"(avg {weakest[1]}/20). This is the highest-leverage coaching "
        f"theme for the team."
    )

    return "\n".join(rows) + interpretation

def format_rep_scorecards(by_rep):
    """Per-rep scorecards as a simple 9-column table.

    Columns: Rep | Calls | Avg | Band | Mention | Timing |
    Pain | Specificity | Engagement

    Rep name is a clickable Salesforce User link. Scores are
    integer 0-20 per factor. Avg and Band are two separate
    columns so the band label is visually clear without
    cluttering the avg cell."""
    if not by_rep:
        return "No reps evaluated."

    sorted_reps = sorted(by_rep.items(),
                         key=lambda x: -x[1]["avg_score"])

    header = (
        "| Rep | Calls | Avg | Band | Mention | Timing | Pain | "
        "Specificity | Engagement |"
    )
    sep = "|---|---|---|---|---|---|---|---|---|"

    rows = [header, sep]
    for rep_name, data in sorted_reps:
        rep_link = _user_link(data["rep_id"], rep_name)
        emoji = _band_emoji(data["avg_label"])
        fa = data["avg_factors"]
        row = (
            f"| {emoji} {rep_link} | {data['calls_count']} | "
            f"{round(data['avg_score'])} | {data['avg_label']} | "
            f"{round(fa['mention'])} | "
            f"{round(fa['timing'])} | "
            f"{round(fa['pain_anchoring'])} | "
            f"{round(fa['feature_specificity'])} | "
            f"{round(fa['customer_engagement'])} |"
        )
        rows.append(row)

    return "\n".join(rows)

def format_aggregate_patterns(evaluations, by_rep):
    """Team-level coaching patterns."""
    if not evaluations:
        return "No data to analyze."

    n = len(evaluations)
    no_mention_calls = sum(1 for e in evaluations
                           if e["scores"]["mention"] == 0)
    no_mention_pct = round(100 * no_mention_calls / n, 1)

    lines = []
    if no_mention_pct > 50:
        lines.append(
            f"- **Coverage gap:** {no_mention_pct}% of evaluated calls "
            f"({no_mention_calls} of {n}) did NOT mention Advantive ONE "
            f"at all. This is the biggest team-wide opportunity."
        )

    # Top performer
    if by_rep:
        top = max(by_rep.items(), key=lambda x: x[1]["avg_score"])
        if top[1]["avg_score"] >= 60:
            lines.append(
                f"- **Coaching reference:** {top[0]}'s average score is "
                f"{top[1]['avg_score']}/100 ({top[1]['avg_label']}). "
                f"Worth pairing with reps scoring under 50 as a model."
            )

        # Coaching target
        coaching_targets = [(r, d) for r, d in by_rep.items()
                            if d["avg_score"] < 50 and d["calls_count"] >= 2]
        if coaching_targets:
            names = ", ".join(r for r, _ in coaching_targets[:3])
            lines.append(
                f"- **Coaching priority:** {len(coaching_targets)} reps "
                f"averaging below 50/100 — {names}. Recommend manager "
                f"1:1 review of AONE positioning specifically."
            )

    if not lines:
        return "No notable team-wide coaching patterns this run."

    return "\n".join(lines)

def format_rubric_explainer():
    """Concise explainer of what each factor measures and what
    high / low scores look like. Placed BEFORE the Per-Rep
    Scorecards so readers have context for the numeric breakdown
    they're about to see — answers 'what does Mention 12 mean?'
    before the question gets asked.

    Lifted from the methodology section but tightened so it lives
    immediately above the table, not 5 sections away at the
    bottom of the response."""
    return (
        "Each call is scored on five factors, 0-20 each (total "
        "0-100). Higher = better positioning.\n\n"
        "- **Mention (0-20)** — Did the rep mention Advantive ONE / "
        "AIVA / AONE at all, and how prominently? "
        "*0 = not mentioned. 10 = passing mention. "
        "20 = deliberately introduced as a central pitch theme.*\n\n"
        "- **Timing (0-20)** — When in the call did AONE come up? "
        "Early framing scores higher than late add-ons. "
        "*0 = not mentioned, or only in closing. 10 = mid-call. "
        "20 = introduced in the first 20% of the call.*\n\n"
        "- **Pain anchoring (0-20)** — Was AONE tied to a specific "
        "customer pain point, or a generic feature dump? "
        "*0 = no connection to customer pain. 10 = loosely tied. "
        "20 = tied to multiple stated pain points the customer "
        "acknowledged.*\n\n"
        "- **Feature specificity (0-20)** — Did the rep name specific "
        "capabilities (AIVA, Intelligent Support Agents, Intelligent "
        "Data Agents), or speak in generalities? "
        "*0 = not mentioned. 10 = generic 'AI' language. "
        "20 = named multiple specific features with what they do.*\n\n"
        "- **Customer engagement (0-20)** — Did the customer engage "
        "with the positioning — ask questions, request a demo, or "
        "stay silent? "
        "*0 = customer silent or dismissive. "
        "10 = one clarifying question. "
        "20 = customer requested a demo, follow-up materials, or "
        "named internal stakeholders.*\n\n"
        "**Bands:** Strong 65-100, Solid 45-64, At Risk 25-44, "
        "Missed 0-24. Bands recalibrated 06/09/2026 to reflect what "
        "real team positioning data shows — Strong stays "
        "aspirational, Solid means consistent positioning with room "
        "to grow, At Risk means some positioning is happening but "
        "is weak or inconsistent, Missed means essentially no "
        "positioning."
    )

def format_coaching_detail_block(rep_name, rep_data):
    """Per-rep coaching block in PROSE format. Rep name as ## header,
    then two short prose paragraphs: Strongest reference call and
    Coaching target. Each cites a specific call with a clickable
    Glyphic link and a one-sentence read of what made it strong or
    where the gap is.

    Plain prose works better than structured field lists for this
    section because managers read it as coaching context, not as
    a data lookup."""
    rep_link = _user_link(rep_data["rep_id"], rep_name)

    best = rep_data["best_call"]
    best_glyphic = _glyphic_link(
        best.get("call_id"), _fmt_date(best.get("call_date"))
    )
    best_opp_name = best.get("opp_name", "(no opp)")

    worst = rep_data["worst_call"]
    worst_glyphic = _glyphic_link(
        worst.get("call_id"), _fmt_date(worst.get("call_date"))
    )
    worst_opp_name = worst.get("opp_name", "(no opp)")

    best_moment = best.get("best_moment", "(none cited)")
    missed = worst.get("missed_opportunity", "(none cited)")

    return (
        f"### {rep_link}\n\n"
        f"**Strongest reference call:** {best_opp_name} "
        f"({best_glyphic}). {best_moment}\n\n"
        f"**Coaching target:** {missed} (see {worst_glyphic})."
    )

def format_all_coaching_details(by_rep):
    """All rep coaching-detail blocks, separated by horizontal rule
    for visual clarity per the sibling-subsection spacing rule."""
    if not by_rep:
        return "No reps to detail."

    sorted_reps = sorted(by_rep.items(),
                         key=lambda x: -x[1]["avg_score"])

    blocks = [format_coaching_detail_block(rep, data)
              for rep, data in sorted_reps]
    return "\n\n---\n\n".join(blocks)

def format_methodology(today, total_reps_in_scope, evaluations_count):
    return (
        f"**Scope:** Glyphic calls from the past 30 days where the rep "
        f"was a participant. {total_reps_in_scope} reps in scope; "
        f"{evaluations_count} calls evaluated (cap of 5 most recent "
        f"calls per rep).\n\n"
        f"**Rubric (5 equally-weighted factors, 0-20 each, total 0-100):**\n\n"
        f"1. **Mention** — was Advantive ONE / AIVA / AONE mentioned at "
        f"all? Higher score for deliberate introduction vs passing "
        f"mention.\n"
        f"2. **Timing** — when in the call was it brought up? Early-call "
        f"introduction scores higher (signals strategic framing); "
        f"late-call mention scores lower (signals afterthought).\n"
        f"3. **Pain anchoring** — was AONE tied to a specific customer "
        f"pain point, or was it a generic feature dump? Higher score "
        f"when the rep ties AONE directly to a stated customer "
        f"problem.\n"
        f"4. **Feature specificity** — did the rep name specific "
        f"capabilities (AIVA, Intelligent Support Agents, Intelligent "
        f"Data Agents)? Generic 'AI features' scores lower; named "
        f"features with what they do scores higher.\n"
        f"5. **Customer engagement** — did the customer engage with the "
        f"AONE positioning? Asked questions, requested a demo, or "
        f"stayed silent? Higher score when the customer actively "
        f"explored the topic.\n\n"
        f"**Bands:** Strong 65-100, Solid 45-64, At Risk 25-44, Missed "
        f"0-24. (Recalibrated 06/09/2026 to reflect actual team data; "
        f"previous 80/60/40 thresholds were too aspirational for an "
        f"early-stage product positioning motion.)\n\n"
        f"**Advisory only:** scoring is LLM judgment on subjective "
        f"factors. Verify against the cited Best moment and "
        f"Missed opportunity transcript quotes before treating any "
        f"individual rep score as ground truth. Per-rep names appear "
        f"per the leader-scoped factual-data policy in main "
        f"instructions; no rep evaluation language is used."
    )

def build_aone_positioning_view(evaluations, total_reps_in_scope,
                                  today=None):
    """Master function — assemble the full response sections."""
    if today is None:
        today = date.today()
    by_rep = aggregate_by_rep(evaluations)
    return {
        "headline": format_headline(evaluations, total_reps_in_scope),
        "team_factor_rollup": format_team_factor_rollup(evaluations),
        "rep_scorecards": format_rep_scorecards(by_rep),
        "coaching_details": format_all_coaching_details(by_rep),
        "aggregate_patterns": format_aggregate_patterns(evaluations, by_rep),
        "methodology": format_methodology(today, total_reps_in_scope,
                                            len(evaluations)),
    }
```

## Response template — RENDER WITH FUNCTION OUTPUT

After running the LLM evaluation and calling
`build_aone_positioning_view(...)`, the agent assembles the response
using EXACTLY this template:

```
# Advantive ONE Positioning Score — [Audience scope]

{headline}

Tailored for [audience]. Advisory-only: this is a coaching artifact
based on LLM evaluation of recent Glyphic call transcripts. Not a
rep performance evaluation.


---

# Team Factor Rollup

{team_factor_rollup}


---

# Per-Rep Scorecards

{rep_scorecards}


---

# Coaching Detail

{coaching_details}


---

# Aggregate Patterns

{aggregate_patterns}


---

# Recommended Actions

[Agent generates 3 concrete, prioritized actions based on the
data above. Examples:
 1. Pair [top rep] with [bottom 2 reps] for AONE positioning
    role-play this week.
 2. Address coverage gap - X% of calls did not mention AONE.
    Recommend team-wide "first 5 minutes" framing reset.
 3. Deepen feature specificity training - team avg is N/20 on
    that factor. Quick AIVA capability briefing.]


---

# Methodology

{methodology}
```

Replace `[Audience scope]` with the resolved scope label
("Priya Ramanathan's team", "Org-wide subtree under Dennis", "Andy
Roop's calls", etc.). Replace `[audience]` with the role
("Sales Manager", "Sales Leadership", "Sales Rep").

## Output format requirements

- Markdown formatting.
- Section headers use `#` (single hash) for major sections, `##`
  for subsections per main instructions formatting rules.
- Two blank lines + `---` between major sections.
- Sibling rep scorecards (`###` level) separated by `---` per the
  sibling-subsection-spacing rule in main instructions.
- All Salesforce records as clickable links via the Python
  formatter.
- Per-Rep Naming Policy: leader-scoped factual data with names OK;
  no judgmental narrative. Frame all coaching language as "team
  coaching theme" or "coaching reference" — never "rep X is bad".

## Validation checklist — verify BEFORE returning

- [ ] Salesforce SOQL queries from this skill were executed
  verbatim, with audience scope filter appended.
- [ ] Glyphic calls for each in-scope rep were pulled from the
  past 30 days (cap 5 most recent per rep).
- [ ] Each call was evaluated by the LLM against all 5 factors
  with explicit 0-20 scores per factor. No factor skipped.
- [ ] Each evaluation produced the full dict structure (scores
  for all 5 factors, total_score, label, best_moment,
  missed_opportunity). No field omitted.
- [ ] Python canonical formatter `build_aone_positioning_view(...)`
  was executed. Output uses its return values verbatim for
  headline, team_factor_rollup, rubric_explainer, rep_scorecards
  (which now includes Per-Rep Coaching Detail as part of the same
  output), aggregate_patterns, methodology.
- [ ] **Per-Rep Coaching Detail sub-section is present immediately
  after the Per-Rep Scorecards table.** Merged 06/09/2026 to be
  part of the rep_scorecards Python output, so this sub-section is
  no longer a separate `coaching_details` key — it's appended to
  the scorecard table output. If the agent renders the table but
  not the coaching blocks below it, the Python output was
  truncated — regenerate. The two are physically atomic.
- [ ] **Per-Rep Coaching Detail section is present** below the
  scorecard table. Each rep has a coaching-detail block with:
  rep name as clickable User link, best call (with clickable
  Glyphic link + transcript best-moment quote), coaching target
  (with clickable Glyphic link + missed-opportunity quote). This
  is the verification trail; without it, the per-rep scores
  cannot be audited.
- [ ] **Team Factor Rollup table has all 5 rows** (one per
  factor) plus the weakest-factor interpretation sentence.
- [ ] **Rubric — What Each Factor Means section is PRESENT and
  positioned BETWEEN the Team Factor Rollup and the Per-Rep
  Scorecards.** This is a MANDATORY section. The Python formatter
  returns it as `rubric_explainer`; the response template includes
  it at the required position. If the section is missing from the
  agent's response, the agent skipped a required section and the
  output is INVALID — regenerate.

  **Common failure mode the agent has produced before:** absorbing
  the rubric content into the Methodology section at the bottom
  instead of keeping the dedicated section between Team Factor
  Rollup and Per-Rep Scorecards. The Methodology rubric is a SHORT
  reference at the bottom; the dedicated section is the FULL
  explainer next to the table where it's needed. BOTH must appear.
  Dropping the dedicated section because Methodology mentions
  factors briefly is not acceptable.

  Without this section, a reader looking at "Mention 12/20" cannot
  tell what Mention measures or what 12/20 represents until they
  scroll to the bottom of the response. That defeats the purpose
  of placing the explainer next to the table.
- [ ] **Per-Rep Scorecards table has EXACTLY these 8 columns** in
  this order: Rep, Calls evaluated, Avg score (/100), Mention
  (/20), Timing (/20), Pain anchoring (/20), Feature specificity
  (/20), Customer engagement (/20). Do NOT collapse the 5 factor
  columns into a single "Factor pattern" column or "Read" column
  — those drop the per-factor visibility that lets the user see
  WHERE the score came from. The agent may ADD a "Read" or
  "Pattern" column on the right side after the 8 required columns
  if it wants to add prose interpretation, but the 5 factor
  columns must remain separate and numeric. Each cell shows the
  factor score with /20 suffix (e.g., "12/20"), not just the raw
  number. This rule matches the per-deal-health-scoring
  requirement that any numeric score must be accompanied by its
  rubric breakdown.
- [ ] **Each rep row in the Per-Rep Scorecards table starts with
  the band emoji** prefixed to the rep name: 🟢 for Strong, 🟡 for
  Solid, 🟠 for At Risk, 🔴 for Missed. The Python formatter
  generates these via `_band_emoji()`. If the emoji is missing on
  any row, the Python output was stripped — regenerate. Same
  enforcement as the at-risk-open-accounts skill's risk emoji
  requirement.
- [ ] **Scoring is NOT rescaled when band thresholds change.** Per
  the band rationale section, the per-factor 0-20 scoring criteria
  are determined by observable call evidence and are independent
  of the band cutoffs. If band thresholds change (as they did from
  80/60/40 to 65/45/25 on 06/09/2026), individual factor scores
  for the SAME call evidence must remain the same. Only the band
  LABEL changes. If the agent notices itself producing lower per-
  factor scores after a band change to "compensate," that's the
  failure mode named in the band rationale section — stop and
  regenerate without rescaling.
- [ ] Each rep card includes both Best call and Coaching target
  with transcript quotes AND clickable Glyphic call links.
- [ ] Recommended Actions has exactly 3 concrete actions.
- [ ] Methodology section spells out the full rubric (all 5
  factors with what they measure) so the user sees the scoring
  basis. This is REQUIRED per user direction
  (rubric must be visible in the output).

## Notes

- **Distinct from existing skills:**
  - `battle-card` — competitor-specific positioning for a single
    deal. This skill is product-positioning (Advantive ONE)
    aggregated across calls.
  - `at-risk-open-accounts` — churn warning, not feature
    positioning. Different question.
  - `closed-deal-reality-check` — closed deals only.
  - `weekly-pipeline-review` — pipeline health, not coaching on
    a specific product positioning push.
- **LLM judgment is intentional.** Per user direction
  (06/09/2026): "make sure agent takes responsibility on that
  case and use llm so that it can make its own judgement." Hard
  coded keyword matching for AONE / AIVA / Intelligent Support
  Agents would miss paraphrases, indirect references, and
  customer-language variants. LLM evaluation handles ambiguity.
- **Transparency requirement.** Each rep card includes the Best
  call's best moment AND the Coaching target's missed opportunity
  as verbatim transcript quotes. The manager can verify the
  scoring against the actual call before acting.
- **Equal weighting.** All 5 factors weighted equally per user
  direction. This may shift later if data shows one factor
  predicts win rate more strongly than others — track separately
  before changing weights.
- **Pairs with the renewal cohort motion.** Priya specifically
  mentioned positioning AONE in the renewal cohort. This skill
  produces the coaching artifact for that motion.
- **Pairs with the Monday Team Coaching Brief.** The brief can
  reference this skill's findings on a per-rep basis as a
  coaching theme alongside the at-risk-deals signal.
- **Future enhancement (tracked separately):** add a positioning
  trend over time (rolling 90-day average per rep) once enough
  call data has been evaluated. Today the skill is point-in-time.
