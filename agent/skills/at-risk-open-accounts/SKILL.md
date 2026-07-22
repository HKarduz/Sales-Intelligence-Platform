---
name: at-risk-open-accounts
description: Use when the user asks about open deals showing customer departure or churn-warning signals, deals where customers are walking away, accounts in trouble, who's saying we're out, churn risk on OPEN pipeline (not closed deals), accounts pulling back, customer disengagement. Triggers include "anyone walking away?", "customer departure signals", "open deals showing churn risk", "who's saying we're out", "churn warning on open deals", "at-risk open accounts", "accounts in trouble", "customer disengaging", "show me deals slipping away", "any open deals about to slip." This is forward-looking for OPEN deals — for CLOSED-deal recovery / churn, use closed-deal-reality-check instead.
---

# At-Risk Open Accounts Skill

## Purpose

Forward-looking churn warning for the OPEN pipeline. Surfaces open
opportunities where the customer is signaling departure, disengagement,
or serious doubt — based on LLM evaluation of recent Glyphic call
transcripts.

This is the manager's "anyone walking away?" check. Not data hygiene
(that's `crm-hygiene-check`). Not closed-deal recovery (that's
`closed-deal-reality-check`). Not a generic at-risk-by-rules view
(that's `weekly-pipeline-review`).

The differentiator: this skill reads the actual conversation transcripts
and uses LLM judgment to identify churn-warning language, sentiment
trajectory, and customer-disengagement patterns. Hard-coded phrase
lists would miss subtler signals (conditional language, polite
deflections, customer going silent after engagement). LLM judgment
catches them.

Inspired by Sales Manager interview feedback (Priya Ramanathan, 06/08/2026):
*"I would like something like on a weekly basis that shows me any sort
of like at risk accounts. Anyone who is saying something like, forget
it, we're out of here."*

## Architecture

Three-step pipeline:

1. **Salesforce pull (deterministic)** — get the in-scope open
   opportunities via SOQL.
2. **Glyphic transcript evaluation (LLM judgment)** — for each opp
   with recent Glyphic calls, the LLM reads the call insights and
   assigns a risk level + a one-paragraph specific reason with a
   transcript snippet. The LLM uses the criteria below.
3. **Output formatting (Python canonical formatter)** — Python takes
   the LLM's structured evaluations and produces the response markdown.
   Format is locked; signal detection is not.

## Audience

- **Sales Manager**: their direct reports' open deals (default scope
  when a Manager asks).
- **Sales Leadership** (VP, Director, RVP, CRO): org-wide subtree
  (multi-level User.ManagerId traversal).
- **Rep / CSM**: their own open deals.
- **Non-sales** (Finance, IT, intern): ask once for intended scope
  before running.

See the **Hierarchy traversal patterns** section of main
instructions.md for the canonical SOQL filter resolution.

## When to invoke

- On-demand when a Manager or Leader asks "what's walking away?"
- Recommended weekly cadence (Friday afternoon or Monday morning) once
  scheduling moves out of v1 pause.
- Pairs naturally with the Monday Team Coaching Brief — use this skill
  as a feeder for the at-risk section of that brief.

## SOQL queries — RUN VERBATIM

### Query 1: open opportunities in scope

Append the appropriate OwnerId / Owner.ManagerId / OwnerId IN (subtree)
filter per the audience determination above.

```
SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.Title, Owner.UserRole.Name, Owner.ManagerId,
       Owner.Manager.Name,
       Amount, CurrencyIsoCode, CloseDate, StageName,
       ForecastCategoryName, Type, Subtype__c,
       NextStep, LastActivityDate, Primary_Competitor_Formula__c
FROM Opportunity
WHERE IsClosed = false
  AND Amount > 0
  AND StageName IN ('Proposal', 'Negotiation', 'Procurement',
                    'Solution Design', 'Needs Analysis')
  AND CloseDate <= NEXT_N_DAYS:180
  AND [audience scope filter]
ORDER BY Amount DESC
LIMIT 150
```

Scope rationale: late-stage open deals closing within 180 days.
Earlier-stage deals are typically too immature to show meaningful
churn signal in transcripts. Cap at 150 records to keep Glyphic
evaluation tractable.

### Query 2: account contact emails (for Glyphic lookup)

For each opp returned by Query 1, get the account's contact emails
to feed the Glyphic transcript search.

```
SELECT Id, AccountId, Account.Name, Email
FROM Contact
WHERE AccountId IN ('[list of AccountIds from Query 1]')
  AND Email != null
  AND IsActive__c != false
LIMIT 500
```

### Glyphic transcript pull (per-opp)

For each opp in scope, query Glyphic:

1. **Primary path**: `Get Calls` with `crm_deal_id = Opportunity.Id`.
2. **Fallback path**: `Get Calls` with
   `participant_email IN (account contacts' emails)`,
   then filter to calls dated AFTER the opp's CreatedDate.

Pull the most recent 3 calls per opp. For each call, extract:

- Narrative summary
- Sentiment indicators (csm_sam_sentiment or equivalent)
- MEDDPICC stakeholder insights
- Pain insights (identify_pain, proficient_pain_points)
- Risk insights (proficient_risks, renewal risks)
- Next step insights
- Participants (customer side, separating from Advantive internal)

**LLM-judged triage — combined business signal** (REVISED 06/09/2026
after second iteration):

Earlier triage strategies were strict sorts: first dollar-first
(missed Yandle's explicit "no go" departure on a $9.8K deal),
then recency-first (missed high-value strategic deals with imminent
close dates). Both failed because they answered the wrong question
with a single sort key.

The new triage strategy: the LLM makes a judgment-based priority
call for each opp, weighing multiple factors holistically. No
single key. The agent is expected to think like a sales manager
deciding "if I only had time to look at 20 deals, which 20 would
they be?"

**Pass 1 — Cheap signal probe per opp:**

For each in-scope opp, gather metadata only (no transcripts yet):

- `glyphic_call_count_30d` — call count in last 30 days
- `glyphic_most_recent_call_date` — date of most recent call, if any
- `days_to_close` — (CloseDate - today) in days
- `amount` — opportunity Amount in native currency
- `currency_iso_code`
- `stage` — Salesforce StageName

This is a metadata sweep, not a transcript fetch. Cheap and fast.

**Pass 2 — LLM priority scoring (holistic judgment):**

For each opp, the LLM assigns an integer "evaluation priority"
0-100 based on weighing ALL of the following together. No strict
weights — the agent uses judgment.

- **Recency of customer activity** — deals with fresh Glyphic calls
  are more likely to have current churn signals. A call 3 days ago
  beats a call 25 days ago.
- **Business impact** — high USD-native Amount matters more
  strategically. Losing a $200K deal hurts more than losing a $10K
  deal even at similar risk.
- **Urgency** — days_to_close matters. A deal closing in 14 days
  has less time to recover than one closing in 120 days.
- **Stage criticality** — late stages (Negotiation, Procurement)
  are more critical than earlier stages (Solution Design, Needs
  Analysis). A Medium signal in Negotiation can become a loss
  faster than the same signal in Solution Design.

**A sales-manager-style heuristic** the LLM should apply (not a
strict formula, just a frame):

> "If a deal has fresh customer activity AND is high-dollar AND is
> close to its CloseDate AND is in late stage, prioritize it
> highest. If it has only one of those, prioritize moderately.
> If none, lower priority."

The agent SHOULD surface roughly 30-50 deals in the priority-sorted
list, not just the top 10. Strategic high-value deals with no
recent Glyphic activity MUST still be evaluated — they may have no
transcript signal but the lack of customer engagement on a $200K
late-stage deal is itself a finding worth surfacing in the Glyphic
Coverage Gap section.

**Pass 3 — Deep transcript evaluation in LLM-priority order:**

For each opp in the priority-sorted list, pull the most recent 3
calls and evaluate per the High/Medium/Low risk criteria below.
Stop when either:

- The priority list is exhausted, OR
- The Glyphic API rate-limits the agent

If rate-limited, the agent MUST disclose which opps weren't
evaluated AND must list them BY NAME in the Glyphic Coverage Gap
section. Do not pretend the analysis was complete.

**Why this matters:** the user's job (a sales manager) involves
weighing multiple factors at once. The agent should match that
mental model, not flatten it into a single sort key. Pure recency
ignores strategic stakes; pure dollar ignores fresh signal. LLM
judgment can hold both.

## LLM evaluation criteria — RISK LEVEL ASSIGNMENT

For each opp with at least one recent Glyphic call, the LLM assigns
one of three risk levels based on the criteria below. This is
judgment, not regex. Hard-coded phrase lists were rejected in design
because subtle signals (polite deflection, conditional language,
customer silence) get missed by pattern matching.

### High risk

Surface in output. Criteria — any ONE of these is sufficient:

- **Explicit departure language.** Customer has said something
  unambiguous in a recent call: "we're not moving forward",
  "we're going with [other vendor]", "this isn't going to work",
  "we're done with this project", "we're cancelling", "we don't
  see the ROI", "we're going in a different direction", or
  equivalent.
- **Multi-call sentiment collapse.** Glyphic sentiment scores
  across the last 2-3 calls show a clear downward trajectory
  (e.g., positive → neutral → negative), even without explicit
  departure language.
- **Stated competitor preference.** Customer explicitly says they
  prefer the competitor's solution and is justifying it
  ("they have X, you don't"; "their pricing fits our budget").
- **Champion attrition.** Original champion is no longer engaged
  on calls; replaced by a procurement gatekeeper or "we're
  consolidating decision authority" language.

### Medium risk

Surface in output. Criteria — any ONE:

- **Significant concern without departure.** Customer raises a
  substantial blocker (timing, budget, scope, technical fit) and
  has not been resolved over 2+ calls.
- **Customer-side silence pattern.** In the most recent call, the
  customer participants speak less than 25% of the time despite
  being multiple people. Rep is "selling at" rather than "with"
  the customer.
- **Asking for things you can't deliver.** Customer pushing on
  pricing, contract terms, or product features that have been
  declined or are off-roadmap.
- **Stalled with deflection.** No stage progression in 30+ days
  AND customer using polite deflection ("we'll loop back",
  "let me think about it", "we need to check internally") in
  the most recent call.

### Low risk (DO NOT surface)

- Normal sales friction (price haggling, timing concerns, isolated
  feature requests).
- Active customer engagement with some pushback.
- Calls with no concerning signals.
- Deals with NO recent Glyphic calls cannot be evaluated — surface
  in a separate "no transcript" section, not as at-risk.

### What to do for deals with no Glyphic data

Per-deal evaluation requires Glyphic data. For opps in scope with no
Glyphic calls in the last 60 days, do NOT mark as at-risk. Instead,
list them in a "Glyphic coverage gap" appendix with the disclosure:
*"X opps in scope had no recent Glyphic transcripts and could not be
evaluated for transcript signals. Salesforce-only risk scoring is
available via the per-deal-health-scoring skill."*

## Required LLM evaluation output (per opp)

For each in-scope opp the LLM evaluates, produce a dict with these
exact keys (the Python formatter consumes this structure):

```python
{
    "opp_id": "006XXXXXXXXXXXXX",
    "opp_name": "LEB - Account Name - Deal Name",
    "account_id": "001XXXXXXXXXXXXX",
    "account_name": "Account Name",
    "owner_name": "Rep Name",
    "owner_id": "005XXXXXXXXXXXXX",
    "manager_name": "Manager Name",
    "manager_id": "005YYYYYYYYYYYYY",
    "stage": "Proposal",
    "forecast_category": "Best Case",
    "amount": 125000,
    "currency": "USD",
    "close_date": "2026-08-15",
    "risk_level": "High",  # or "Medium" (never "Low" - those filtered out)
    "signal_summary": "One short paragraph: what specifically the
        customer said or did that triggered the risk level. Cite the
        speaker (rep or customer) when relevant. 2-4 sentences max.",
    "transcript_snippet": "Direct quote from the call transcript that
        most clearly shows the signal. Keep under 300 chars. Use
        ellipses for context. Attribute to speaker if known.",
    "glyphic_call_id": "69abc...",
    "glyphic_call_date": "2026-06-04",
    "suggested_action": "One sentence. Specific to this signal. E.g.,
        'Escalate to manager for recovery call this week.' or 'Confirm
        whether this is a real loss before continuing forecast inclusion.'"
}
```

The LLM produces a Python list of these dicts (high + medium only).
The Python formatter renders them.

## Canonical formatter — RUN VERBATIM in code interpreter

```python
from datetime import date, datetime
from collections import defaultdict

SF_BASE = "https://advantive.lightning.force.com/lightning/r"
GLYPHIC_BASE = "https://app.glyphic.ai/calls"

def _glyphic_link(call_id, date_str):
    """Render a Glyphic call as a clickable markdown link.
    Display text = first 12 chars of call_id + date."""
    if not call_id:
        return f"(no Glyphic call cited, {date_str or 'no date'})"
    short_id = call_id[:12] + "..." if len(call_id) > 12 else call_id
    return f"[Glyphic call {short_id}, {date_str}]({GLYPHIC_BASE}/{call_id})"

def _fmt_amount(amount, currency):
    if amount is None: amount = 0
    if amount >= 1_000_000:
        return f"{currency} {amount/1_000_000:.2f}M"
    if amount >= 1000:
        return f"{currency} {amount/1000:.1f}K"
    return f"{currency} {amount:,.0f}"

def _fmt_usd(amount):
    if amount is None: amount = 0
    if amount >= 1_000_000:
        return f"${amount/1_000_000:.2f}M"
    if amount >= 1000:
        return f"${amount/1000:.1f}K"
    return f"${amount:,.0f}"

def _opp_link(opp_id, name):
    return f"[{name}]({SF_BASE}/Opportunity/{opp_id}/view)"

def _account_link(account_id, name):
    if not account_id:
        return name
    return f"[{name}]({SF_BASE}/Account/{account_id}/view)"

def _user_link(user_id, name):
    if not user_id:
        return name
    return f"[{name}]({SF_BASE}/User/{user_id}/view)"

def _fmt_date(date_str):
    """Salesforce date YYYY-MM-DD to mm/dd/yyyy."""
    if not date_str:
        return "(no date)"
    try:
        d = datetime.strptime(date_str, "%Y-%m-%d").date()
        return d.strftime("%m/%d/%Y")
    except Exception:
        return date_str

def format_headline(evaluations, total_in_scope, glyphic_missing_count):
    """Top-line summary sentence."""
    high_count = sum(1 for e in evaluations if e["risk_level"] == "High")
    med_count = sum(1 for e in evaluations if e["risk_level"] == "Medium")
    high_usd = sum(e["amount"] for e in evaluations
                   if e["risk_level"] == "High" and e["currency"] == "USD")
    med_usd = sum(e["amount"] for e in evaluations
                  if e["risk_level"] == "Medium" and e["currency"] == "USD")
    total_usd = high_usd + med_usd

    if not evaluations:
        return (
            f"Reviewed {total_in_scope} open opportunities in scope. "
            f"**No high or medium risk signals detected in recent Glyphic "
            f"transcripts.** {glyphic_missing_count} opps in scope had no "
            f"recent Glyphic calls and could not be evaluated."
        )

    return (
        f"**{len(evaluations)} open opportunities show churn-warning "
        f"signals in recent Glyphic transcripts** "
        f"(combined USD-native exposure: **{_fmt_usd(total_usd)}**). "
        f"Breakdown: **{high_count} High risk** ({_fmt_usd(high_usd)}) "
        f"and **{med_count} Medium risk** ({_fmt_usd(med_usd)}). "
        f"Reviewed {total_in_scope} open deals total; "
        f"{glyphic_missing_count} had no recent Glyphic data."
    )

def format_evaluation_block(idx, e):
    """One block per at-risk deal. Returns markdown string."""
    risk_emoji = "🔴" if e["risk_level"] == "High" else "🟡"
    risk_label = f"**{e['risk_level']} risk**"

    opp = _opp_link(e["opp_id"], e["opp_name"])
    acc = _account_link(e["account_id"], e["account_name"])
    owner = _user_link(e["owner_id"], e["owner_name"])
    mgr = _user_link(e["manager_id"], e["manager_name"])

    glyphic_link = _glyphic_link(
        e.get("glyphic_call_id"),
        _fmt_date(e.get("glyphic_call_date"))
    )

    return (
        f"{idx}. {risk_emoji} {risk_label} - **{opp}** - {acc}\n"
        f"   - Owner: {owner} | Manager: {mgr}\n"
        f"   - Stage: {e['stage']} | Forecast: {e['forecast_category']} "
        f"| Amount: {_fmt_amount(e['amount'], e['currency'])} | "
        f"CloseDate: {_fmt_date(e['close_date'])}\n"
        f"   - **Signal:** {e['signal_summary']}\n"
        f"   - **Transcript snippet:** \"{e['transcript_snippet']}\" "
        f"({glyphic_link})\n"
        f"   - **Suggested action:** {e['suggested_action']}"
    )

def format_all_blocks(evaluations):
    """Sort High before Medium, then by amount descending."""
    if not evaluations:
        return ""

    risk_rank = {"High": 0, "Medium": 1}
    sorted_evals = sorted(
        evaluations,
        key=lambda e: (risk_rank.get(e["risk_level"], 99),
                       -(e.get("amount", 0) or 0))
    )

    blocks = []
    for idx, e in enumerate(sorted_evals, start=1):
        blocks.append(format_evaluation_block(idx, e))

    return "\n\n---\n\n".join(blocks)

def format_aggregate_patterns(evaluations):
    """Cross-deal patterns across the at-risk set. ALWAYS returns
    content. Looks for: manager concentration, owner concentration,
    risk-level concentration, competitor mentions, and theme
    clusters (timing, pricing, product-fit, competitive)."""
    if not evaluations:
        return "No at-risk deals surfaced this run — no patterns to analyze."

    if len(evaluations) < 3:
        # With 1-2 deals, can't claim aggregate patterns, but should
        # still describe what's there.
        lines = [
            f"Sample size is {len(evaluations)} deal(s) — too small to "
            f"claim aggregate patterns reliably."
        ]
        for e in evaluations:
            lines.append(
                f"- **{e['opp_name']}** ({e['risk_level']} risk): "
                f"{e['signal_summary'][:160]}..."
            )
        return "\n".join(lines)

    # Manager concentration
    mgr_counts = defaultdict(lambda: {"count": 0, "usd": 0.0})
    owner_counts = defaultdict(lambda: {"count": 0, "usd": 0.0})
    for e in evaluations:
        m = e.get("manager_name") or "(no manager)"
        o = e.get("owner_name") or "(no owner)"
        mgr_counts[m]["count"] += 1
        owner_counts[o]["count"] += 1
        if e.get("currency") == "USD":
            mgr_counts[m]["usd"] += e.get("amount", 0) or 0
            owner_counts[o]["usd"] += e.get("amount", 0) or 0

    lines = []

    # Top owner concentration (more useful than manager when scope IS
    # one manager's team)
    if owner_counts:
        top_owner = max(owner_counts.items(), key=lambda x: x[1]["count"])
        if top_owner[1]["count"] >= 2:
            lines.append(
                f"- **Owner concentration:** {top_owner[1]['count']} of "
                f"{len(evaluations)} at-risk deals are owned by "
                f"**{top_owner[0]}** ({_fmt_usd(top_owner[1]['usd'])} USD-"
                f"native). Worth a focused 1:1 on the common pattern."
            )

    # Manager concentration (cross-team scope)
    if mgr_counts:
        top_mgr = max(mgr_counts.items(), key=lambda x: x[1]["count"])
        if top_mgr[1]["count"] >= 3 and len(mgr_counts) > 1:
            lines.append(
                f"- **Manager concentration:** {top_mgr[1]['count']} of "
                f"{len(evaluations)} at-risk deals are on "
                f"**{top_mgr[0]}'s** team ({_fmt_usd(top_mgr[1]['usd'])} "
                f"USD-native). Recommend team review."
            )

    # High risk count
    high_count = sum(1 for e in evaluations if e["risk_level"] == "High")
    if high_count >= 2:
        lines.append(
            f"- **High-risk concentration:** {high_count} deals with "
            f"explicit departure signals or sentiment collapse. These "
            f"need triage this week."
        )

    # Stage concentration
    stage_counts = defaultdict(int)
    for e in evaluations:
        stage_counts[e.get("stage", "(no stage)")] += 1
    top_stage = max(stage_counts.items(), key=lambda x: x[1])
    if top_stage[1] >= max(3, len(evaluations) // 2):
        lines.append(
            f"- **Stage concentration:** {top_stage[1]} of "
            f"{len(evaluations)} at-risk deals are in **{top_stage[0]}** "
            f"stage. Worth checking whether the deal-stage definition "
            f"or exit criteria are part of the friction."
        )

    if not lines:
        return (
            "No notable concentration patterns in the at-risk set — "
            "risks are distributed across owners, managers, and stages "
            "without obvious clustering."
        )

    return "\n".join(lines)

def format_glyphic_coverage_gap(glyphic_missing_opps):
    """Appendix for opps with no Glyphic data. ALWAYS returns
    content, never empty string, so the section header is never
    rendered with no body. Empty case still produces a one-line
    'no gap detected' message so the section signals completion."""
    if not glyphic_missing_opps:
        return (
            "**No coverage gap.** All in-scope opportunities had "
            "recent Glyphic transcripts and were evaluated for "
            "churn-warning signals."
        )

    count = len(glyphic_missing_opps)
    usd = sum(o.get("amount", 0) or 0 for o in glyphic_missing_opps
              if o.get("currency") == "USD")

    # List up to 10 by name with link if available
    sample = glyphic_missing_opps[:10]
    sample_lines = []
    for o in sample:
        link = _opp_link(o.get("opp_id"), o.get("opp_name", "(unnamed)"))
        amt = _fmt_amount(o.get("amount", 0), o.get("currency", "USD"))
        sample_lines.append(f"- {link} ({amt})")
    sample_block = "\n".join(sample_lines)

    overflow = ""
    if count > 10:
        overflow = f"\n\nPlus {count - 10} more not listed."

    return (
        f"**{count} opportunities in scope had no recent Glyphic "
        f"transcripts** (combined USD-native exposure: "
        f"{_fmt_usd(usd)}). These deals could not be evaluated for "
        f"transcript-based churn signals.\n\n"
        f"Sample of opportunities not evaluated:\n\n"
        f"{sample_block}{overflow}\n\n"
        f"To analyze them, run `per-deal-health-scoring` or the "
        f"`weekly-pipeline-review` skill, which use Salesforce-side "
        f"rules (activity staleness, missing NextStep, slipped "
        f"CloseDate, etc.). Glyphic-side coverage gap is itself a "
        f"data quality finding — recommend asking the rep to ensure "
        f"customer calls are being recorded and synced to Glyphic."
    )

def format_methodology(today, total_in_scope, evaluated_count,
                       glyphic_missing_count):
    return (
        f"**Scope:** Open Existing Business + New Business "
        f"opportunities in late-stage (Proposal, Negotiation, "
        f"Procurement, Solution Design, Needs Analysis) with "
        f"Amount > 0 and CloseDate within 180 days. Total in scope: "
        f"{total_in_scope}. Glyphic-evaluable: {evaluated_count}. "
        f"No recent Glyphic: {glyphic_missing_count}.\n\n"
        f"**Method:** LLM evaluation of recent Glyphic call transcripts "
        f"(last 60 days) using documented risk criteria. Each at-risk "
        f"deal includes a transcript snippet so the manager can verify "
        f"the signal before acting. Risk levels: High = explicit "
        f"departure language, sentiment collapse, or stated competitor "
        f"preference. Medium = significant unresolved concern, "
        f"customer disengagement, or stalled + deflection.\n\n"
        f"**Advisory only:** this is a candidate list for manager "
        f"review, not a verdict. LLM judgment on subjective signals "
        f"like sentiment is not perfect — verify against the cited "
        f"transcript before taking action. Per-rep names appear "
        f"because this is a leader-scoped team view "
        f"(per-rep-naming-policy in main instructions); no rep "
        f"evaluation language is used."
    )

def build_at_risk_view(evaluations, total_in_scope, glyphic_missing_opps,
                       today=None):
    """Master function — assemble the full response sections."""
    if today is None:
        today = date.today()
    return {
        "headline": format_headline(evaluations, total_in_scope,
                                     len(glyphic_missing_opps)),
        "blocks": format_all_blocks(evaluations),
        "patterns": format_aggregate_patterns(evaluations),
        "coverage_gap": format_glyphic_coverage_gap(glyphic_missing_opps),
        "methodology": format_methodology(today, total_in_scope,
                                           len(evaluations),
                                           len(glyphic_missing_opps)),
    }
```

## Response template — RENDER WITH FUNCTION OUTPUT

After running the LLM evaluation and calling `build_at_risk_view(...)`,
the agent assembles the response using EXACTLY this template:

```
# At-Risk Open Accounts — [Audience scope]

{headline}

Tailored for [audience]. Advisory-only: this is a churn-warning
candidate list from Glyphic transcript signals, not a verdict.


---

# At-Risk Deals

{blocks}


---

# Aggregate Patterns

{patterns}


---

# Glyphic Coverage Gap

{coverage_gap}


---

# Recommended Actions

[Agent generates 3 concrete, prioritized actions based on the
findings. Examples:
 1. Escalate the X High-risk deals to manager for recovery calls
    this week.
 2. Review the Y Medium-risk deals in next forecast call - decide
    keep / downgrade / close-lose.
 3. Address the Glyphic coverage gap - ensure customer calls are
    being recorded and synced for Z evaluable but missing opps.]


---

# Methodology

{methodology}
```

Replace `[Audience scope]` with the resolved scope label
("Org-wide", "Priya Ramanathan's team", "[Rep Name]'s book", etc.).
Replace `[audience]` with the audience role ("Sales Leadership",
"Sales Manager", "Sales Rep", "Renewals Administration").

## Output format requirements

- Markdown formatting.
- Section headers use `#` (single hash) per main instructions
  formatting rules.
- Two blank lines + `---` between major sections (already in
  template).
- All Salesforce records as clickable markdown links via the Python
  formatter (Opportunity, Account, Owner, Manager).
- Per-rep naming policy: leader-scoped factual data with names OK,
  no judgmental narrative.

## Validation checklist — verify BEFORE returning

- [ ] Salesforce SOQL queries from this skill were executed
  verbatim, with the audience scope filter appended.
- [ ] Each in-scope opp with recent Glyphic calls was evaluated by
  the LLM using the High / Medium / Low criteria above. Low-risk
  opps were NOT included in the at-risk output.
- [ ] Each at-risk evaluation produced the full dict structure
  (opp_id, opp_name, account_id, account_name, owner_name,
  owner_id, manager_name, manager_id, stage, forecast_category,
  amount, currency, close_date, risk_level, signal_summary,
  transcript_snippet, glyphic_call_id, glyphic_call_date,
  suggested_action). No field skipped.
- [ ] **Python canonical formatter `build_at_risk_view(...)` was
  executed in code interpreter and its output strings were used
  VERBATIM.** Not paraphrased. Not regenerated. Not stripped of
  emoji or links to make the response shorter. If the agent
  cannot honestly check this box, the response is invalid — run
  the Python and try again.
- [ ] **The output contains ALL required major sections in this order**
  (none may be skipped, none may be merged into another):
  1. Headline (with audience tailoring + advisory disclaimer)
  2. At-Risk Deals (numbered block list)
  3. **Aggregate Patterns** (REQUIRED even when small sample — see
     the format_aggregate_patterns Python output. If the sample is
     too small for aggregate claims, the function returns a per-deal
     summary instead, which still counts as the section's content.
     Do NOT drop this section and do NOT merge it into Recommended
     Actions or Methodology.)
  4. **Glyphic Coverage Gap** (REQUIRED in every response, even
     when there is no gap. The function returns "No coverage gap"
     in that case, which still counts as the section's content. If
     in-scope opps were not evaluated, the section MUST list a
     sample by name. Do NOT drop this section and do NOT bury the
     gap inside Methodology.)
  5. Recommended Actions (exactly 3 concrete actions)
  6. Methodology
- [ ] Every at-risk block contains ALL of these elements:
  - The number (1., 2., 3., ...)
  - The risk emoji on its own (**🔴** for High, **🟡** for Medium).
    NOT stripped. If the emoji is missing, the Python output was
    not used verbatim.
  - **Bolded** "High risk" or "Medium risk" label
  - Clickable Opportunity name (Salesforce markdown link)
  - Clickable Account name (Salesforce markdown link)
  - Owner and Manager fields, each as clickable User links
  - Stage, Forecast, Amount with currency code, CloseDate (formatted
    mm/dd/yyyy)
  - Signal summary (LLM-generated, 2-4 sentences)
  - Transcript snippet in quotes
  - **Clickable Glyphic call link** with short ID + date
  - **Bolded** Suggested action
  None of these may be omitted, paraphrased, compressed into prose,
  or stripped to save space. If the agent feels the block is "too
  verbose," that judgment is wrong here.
- [ ] Recommended Actions has exactly 3 concrete actions.
- [ ] Methodology section includes the advisory-only disclaimer
  AND the per-rep naming policy note.

## Notes

- **Distinct from existing skills:**
  - `closed-deal-reality-check` — for CLOSED deals (post-close
    churn risk or premature close). This skill is OPEN deals.
  - `weekly-pipeline-review` — Salesforce-side rule-based at-risk
    detection (no transcript reading). This skill reads transcripts.
  - `per-deal-health-scoring` — single named deal. This skill is
    multi-deal across a team or book.
  - `crm-hygiene-check` — data hygiene, not customer signal.
- **LLM judgment is intentional.** Hard-coded phrase lists ("forget
  it", "we're out") catch only explicit departure language. The
  user's request was specifically for the agent to take
  responsibility for nuanced signals (sarcasm, conditional
  language, polite deflection, customer silence). LLM judgment is
  the right tool for that ambiguity.
- **Transparency requirement.** Every at-risk evaluation MUST
  include the transcript snippet that triggered it. Without that,
  the manager cannot verify whether the LLM was right. The snippet
  is the audit trail.
- **Pairs with the Monday Team Coaching Brief.** This skill is the
  natural feeder for the at-risk section of that brief. A manager
  running their Monday brief sees their team's at-risk-open list
  alongside the per-rep coaching cards.
- **Future enhancement (tracked separately):** add Glyphic
  sentiment trend visualization (sparkline per deal across last 3
  calls) once chart-rendering infrastructure supports inline
  micro-charts.
