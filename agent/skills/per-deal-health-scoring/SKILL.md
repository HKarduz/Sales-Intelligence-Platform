---
name: per-deal-health-scoring
description: Use when the user asks about the health, risk, or score of a single specific opportunity by Id, name, or context. Triggers include "score this deal," "what's the health of OPP-X," "is opportunity Y at risk," or any per-deal scoring request.
---

# Per-Deal Health Scoring Skill


## Trigger description

Scores a single Salesforce opportunity against Advantive's
deal health rubric. Produces a structured per-deal output
with numeric score (0-100), health label (Healthy / Watch /
At Risk / Critical), Data Quality indicator, selling-signal
risks separated from CRM hygiene gaps, and one specific
recommended next action. Triggered by requests like "score
this deal," "what's the health of opportunity X," "is OPP-Y
at risk," or any single-opportunity scoring request.

---

## Instructions

## Scoring rubric — V2 two-score model

Every open opportunity gets TWO independent scores:
- **Selling Health** (0-100): how real is the selling risk?
- **Data Quality** (0-100): how reliable is the Salesforce
  record for this deal?

A deal can be Selling Health = Healthy AND Data Quality = Low
at the same time. That's much more honest than the previous
combined score, which let CRM logging gaps drown out actual
selling signal.

### Selling Health rules

| Rule | Condition | Impact |
|------|-----------|--------|
| Stalled — real | Effective LastActivityDate 60+ days ago (Salesforce + Glyphic combined) | -30 |
| Stale activity — real | Effective LastActivityDate 30-59 days ago | -25 |
| Slowing engagement — real | Effective LastActivityDate 14-29 days ago | -15 |
| Missing next step — no plan | NextStep blank AND no Glyphic action items | -15 |
| Close date slipped | CloseDate in the past | -25 |
| Early stage + imminent close | Stage in {Prospecting, Qualification, Needs Analysis, Discovery} AND CloseDate within 14 days | -15 |
| Late stage + competitor + slowing | Stage in {Proposal, Negotiation} AND competitor identified AND effective activity 14+ days old | -10 |
| OM Rejection | sbaa__ApprovalStatus__c = Rejected | -20 |
| Procurement-stall | Stage = Procurement AND days_in_stage 30+ | -15 |
| Renewal gate T-120 | is_renewal AND days_to_renewal ≤ 120 AND stage not Needs Analysis or later | -10 |
| Renewal gate T-90 | is_renewal AND days_to_renewal ≤ 90 AND stage not Proposal/Negotiation | -20 |
| Renewal gate T-60 | is_renewal AND days_to_renewal ≤ 60 AND not committed | -25 |
| Renewal gate T-30 | is_renewal AND days_to_renewal ≤ 30 AND not committed | -35 |
| Ghosted | Latest Glyphic call >7 days old with open customer action item | -10 |
| No executive power | Stage in {Proposal, Negotiation} AND no VP/C-level contact in EITHER Salesforce Contact Roles OR Glyphic call participants | -10 |
| Single-threaded | Stage in {Proposal, Negotiation} AND ≥2 recent calls AND <2 unique customer participants | -10 |
| Intent-to-purchase | Customer asked for contract/DocuSign/order form in recent Glyphic call | +15 |
| Vendor-of-choice | Customer named Advantive as preferred vendor in recent Glyphic call | +15 |

### Data Quality rules

| Rule | Condition | Impact |
|------|-----------|--------|
| Activity logged in Glyphic, not Salesforce | Glyphic has activity in last 14 days BUT Salesforce LastActivityDate is null or older than 14 days | -30 |
| Next step in Glyphic, not Salesforce | NextStep blank in Salesforce AND Glyphic has open action items | -25 |
| Late-stage missing Primary_Competitor_Formula__c | Stage in {Proposal, Negotiation} AND field is blank | -15 |
| Late-stage missing contact role | Stage in {Proposal, Negotiation} AND no Contact Roles on the opportunity | -10 |
| LossReason missing on Closed Lost | (For closed deals only) Loss_Reason__c is null | -20 |
| Amount missing or zero | Amount is null or = 0 on open deal | -15 |

### Band cutoffs (same for both scores)
- 80-100 → Healthy
- 60-79 → Watch
- 40-59 → At Risk
- 0-39 → Critical

Both scores are floored at 0 and capped at 100.

```python
from datetime import date

def score_deal(opp, glyphic_recent_calls=None, glyphic_action_items=None,
               glyphic_intent_signals=None, opportunity_contact_roles=None):
    """
    V2 canonical Advantive deal scoring — two-score model.

    Returns a dict with both scores and the rules fired for each:
      {
        "selling_health": int (0-100),
        "selling_label": str,
        "selling_rules_fired": list[str],
        "data_quality": int (0-100),
        "data_label": str,
        "data_rules_fired": list[str],
      }

    Stakeholder-approved May 29, 2026.
    """
    today = date.today()
    sh = 100  # Selling Health
    dq = 100  # Data Quality
    sh_fired = []
    dq_fired = []

    # Effective activity date (Salesforce + Glyphic combined)
    sf_activity = opp.get("last_activity_date")
    glyphic_dates = [c["date"] for c in (glyphic_recent_calls or []) if c.get("date")]
    most_recent_glyphic = max(glyphic_dates) if glyphic_dates else None

    candidate_dates = [d for d in [sf_activity, most_recent_glyphic] if d]
    effective_activity = max(candidate_dates) if candidate_dates else None
    days_stale = (today - effective_activity).days if effective_activity else None

    # --- Selling Health: real activity gap ---
    if days_stale is None or days_stale >= 60:
        sh -= 30
        sh_fired.append("Stalled — real (no activity anywhere, 60+ days) (-30)")
    elif days_stale >= 30:
        sh -= 25
        sh_fired.append("Stale activity — real (-25)")
    elif days_stale >= 14:
        sh -= 15
        sh_fired.append("Slowing engagement — real (-15)")

    # --- Data Quality: Glyphic active but Salesforce isn't ---
    sf_days_stale = (today - sf_activity).days if sf_activity else None
    glyphic_days_stale = (today - most_recent_glyphic).days if most_recent_glyphic else None
    if (glyphic_days_stale is not None and glyphic_days_stale <= 14
        and (sf_days_stale is None or sf_days_stale > 14)):
        dq -= 30
        dq_fired.append("Activity logged in Glyphic, not Salesforce (-30)")

    # --- Missing next step — SH if no plan anywhere, DQ if Glyphic has it ---
    if not opp.get("next_step"):
        if glyphic_action_items:
            dq -= 25
            dq_fired.append("Next step in Glyphic, not Salesforce NextStep (-25)")
        else:
            sh -= 15
            sh_fired.append("Missing next step — no plan (-15)")

    # --- Selling Health rules ---
    if opp["close_date"] < today:
        sh -= 25
        sh_fired.append("Close date slipped (-25)")

    early_stages = {"Prospecting", "Qualification", "Needs Analysis", "Discovery"}
    days_until_close = (opp["close_date"] - today).days
    if opp["stage"] in early_stages and 0 < days_until_close <= 14:
        sh -= 15
        sh_fired.append("Early stage + imminent close (-15)")

    late_stages = {"Proposal", "Negotiation"}
    if (opp["stage"] in late_stages
        and opp.get("primary_competitor")
        and days_stale is not None and days_stale >= 14):
        sh -= 10
        sh_fired.append("Late stage + competitor + slowing (-10)")

    if opp.get("om_approval_status") == "Rejected":
        sh -= 20
        sh_fired.append("OM Rejection (-20)")

    if (opp.get("stage") == "Procurement"
        and opp.get("days_in_stage", 0) >= 30):
        sh -= 15
        sh_fired.append("Procurement-stall (-15)")

    # --- Renewal gates → Selling Health ---
    is_renewal = (opp.get("type") == "Existing Business"
                  and opp.get("subtype") == "Contract Renewal")
    if is_renewal:
        days_to_renewal = (opp["close_date"] - today).days
        qualified = {"Needs Analysis", "Proposal", "Negotiation", "Solution Design"}
        advanced = {"Proposal", "Negotiation"}
        committed = (opp["stage"] == "Negotiation"
                     or opp.get("forecast_category") == "Commit")

        if 0 < days_to_renewal <= 120 and opp["stage"] not in qualified:
            sh -= 10
            sh_fired.append("Renewal T-120 gate missed (-10)")
        if 0 < days_to_renewal <= 90 and opp["stage"] not in advanced:
            sh -= 20
            sh_fired.append("Renewal T-90 gate missed (-20)")
        if 0 < days_to_renewal <= 60 and not committed:
            sh -= 25
            sh_fired.append("Renewal T-60 gate missed (-25)")
        if 0 < days_to_renewal <= 30 and not committed:
            sh -= 35
            sh_fired.append("Renewal T-30 gate missed (-35)")

    # --- Ghosted, No exec power, Single-threaded → Selling Health ---
    if glyphic_recent_calls:
        latest_call = max(glyphic_recent_calls, key=lambda c: c.get("date") or date.min, default=None)
        if latest_call and latest_call.get("date"):
            days_since_latest = (today - latest_call["date"]).days
            had_open_customer_action = latest_call.get("customer_action_item_open", False)
            if days_since_latest > 7 and had_open_customer_action:
                sh -= 10
                sh_fired.append("Ghosted: customer non-response after action item (-10)")

    exec_keywords = {"vp", "vice president", "chief", "ceo", "cfo", "cio", "cto",
                     "coo", "president", "evp", "svp", "founder", "owner"}
    def is_executive_title(title):
        if not title: return False
        t = title.lower()
        return any(k in t for k in exec_keywords)

    advantive_email_domains = {"advantive.com"}
    def is_advantive(email):
        if not email: return False
        domain = email.split("@")[-1].lower()
        return any(d in domain for d in advantive_email_domains)

    # Salesforce side: Opportunity Contact Roles with Contact.Title
    has_executive_sf = any(is_executive_title(r.get("contact_title"))
                           for r in (opportunity_contact_roles or []))

    # Glyphic side: customer-side participants in recent calls.
    # Skip Advantive internal participants — only the CUSTOMER's exec presence counts.
    has_executive_glyphic = False
    for c in (glyphic_recent_calls or []):
        for p in c.get("participants", []):
            email = (p.get("email") or "").lower()
            if email and is_advantive(email):
                continue
            participant_title = p.get("role") or p.get("title")
            if is_executive_title(participant_title):
                has_executive_glyphic = True
                break
        if has_executive_glyphic:
            break

    has_executive = has_executive_sf or has_executive_glyphic
    if opp["stage"] in late_stages and not has_executive:
        sh -= 10
        sh_fired.append("No executive power: no VP/C-level contact in Salesforce roles or Glyphic call participants (-10)")

    customer_participants = set()
    for c in (glyphic_recent_calls or []):
        for p in c.get("participants", []):
            email = (p.get("email") or "").lower()
            if email and not is_advantive(email):
                customer_participants.add(email)

    if (opp["stage"] in late_stages
        and len(glyphic_recent_calls or []) >= 2
        and len(customer_participants) < 2):
        sh -= 10
        sh_fired.append("Single-threaded: <2 unique customer participants (-10)")

    # --- Positive signals → Selling Health ---
    signals = glyphic_intent_signals or {}
    if signals.get("contract_requested"):
        sh += 15
        sh_fired.append("Intent-to-purchase: contract requested (+15)")
    if signals.get("vendor_of_choice"):
        sh += 15
        sh_fired.append("Vendor-of-choice signal (+15)")

    # --- Data Quality rules ---
    if opp["stage"] in late_stages and not opp.get("primary_competitor"):
        dq -= 15
        dq_fired.append("Late-stage missing Primary_Competitor_Formula__c (-15)")

    if opp["stage"] in late_stages and not opportunity_contact_roles:
        dq -= 10
        dq_fired.append("Late-stage missing contact role (-10)")

    if opp.get("amount") in (None, 0):
        dq -= 15
        dq_fired.append("Amount missing or zero on open deal (-15)")

    # Floor at 0 and cap at 100 for both
    sh = max(0, min(100, sh))
    dq = max(0, min(100, dq))

    def label_for(score):
        if score >= 80: return "Healthy"
        elif score >= 60: return "Watch"
        elif score >= 40: return "At Risk"
        else: return "Critical"

    return {
        "selling_health": sh,
        "selling_label": label_for(sh),
        "selling_rules_fired": sh_fired,
        "data_quality": dq,
        "data_label": label_for(dq),
        "data_rules_fired": dq_fired,
    }

```

This function is the source of truth. Any skill that scores
deals (per-deal-health-scoring, weekly-pipeline-review) MUST
call this function unmodified. If a bug or business-rule change
is needed, change it HERE and only here — never inline the
logic somewhere else with a tweak.

### Required data inputs — what to pull before calling score_deal()

The function expects the `opp` dict to carry these Salesforce
fields at minimum: id, name, stage, amount, close_date,
last_activity_date, next_step, primary_competitor,
om_approval_status (sbaa__ApprovalStatus__c), type, subtype,
forecast_category. If any are missing, pass None — the function
handles None gracefully.

**Procurement-stall data requirement (MANDATORY when stage = Procurement):**
The Procurement-stall rule requires `days_in_stage` to fire.
Salesforce does not expose this as a direct field — it must be
computed from `OpportunityHistory`. Before calling score_deal()
on a Procurement-stage opportunity, run:

```
SELECT CreatedDate FROM OpportunityHistory
WHERE OpportunityId = '{opp_id}'
  AND StageName = 'Procurement'
ORDER BY CreatedDate ASC
LIMIT 1
```

IMPORTANT schema note: this org's `OpportunityHistory` exposes
`StageName` as a direct field. Do NOT use the
`Field = 'StageName' AND NewValue = '...'` pattern (that's the
FieldHistory tracking schema, not OpportunityHistory) — it
will fail with "No such column 'NewValue'".

The query returns the EARLIEST history record where the opp was
in Procurement stage. Since the deal is currently in Procurement,
this date is when it entered the stage (or close enough for the
30-day threshold; corner-case flip-flops between stages are
handled in the broader v2 cleanup, not here).

Compute `days_in_stage = (today - that CreatedDate).days` and
set `opp["days_in_stage"]` before calling the function. If the
history record cannot be found (e.g., OpportunityHistory not
exposed in this connector), surface the limitation in the
output:
"Procurement-stall rule could not be evaluated for this deal —
OpportunityHistory not accessible to compute days_in_stage."

Do NOT skip the rule silently. Either compute it or surface the gap.

### Distinguishing deal risk from data quality

For every deal scored, group the triggered rules into TWO
categories in the output:

1. **Selling-signal risks** — close date slipped, late-stage
   with competitor plus slowing engagement, early-stage with
   imminent close.

2. **CRM hygiene gaps** — blank NextStep, null or stale
   LastActivityDate, missing required fields.

Both still affect the score (the rubric is unchanged), but
label which is which in the output.

Add a Data Quality indicator alongside the health label:
- "Data Quality: High" — all key fields populated (Amount,
  CloseDate, NextStep, LastActivityDate, Owner, identified
  contacts)
- "Data Quality: Medium" — 1-2 key fields missing
- "Data Quality: Low" — 3+ key fields missing

When Data Quality is Low, frame the recommended action as
"first, get the data" rather than "intervene on the deal."

### Required output format

Every per-deal output must follow this shape. **Every Salesforce
reference in the header lines below MUST be a clickable markdown
link.** Plain-text Account, Opportunity, Opportunity Id, or Owner
references are non-compliant per the global Salesforce link rule
in main instructions.md.

> **[[Account Name]](https://advantive.lightning.force.com/lightning/r/Account/[AccountId]/view) - [[Opportunity Name]](https://advantive.lightning.force.com/lightning/r/Opportunity/[OppId]/view)** ([[OppId]](https://advantive.lightning.force.com/lightning/r/Opportunity/[OppId]/view))
> Account: [[Account Name]](https://advantive.lightning.force.com/lightning/r/Account/[AccountId]/view) | Owner: [[Owner Name]](https://advantive.lightning.force.com/lightning/r/User/[OwnerId]/view)
> Stage: [Stage] | Amount: [USD with currency note if non-USD] | Close Date: [date]
> **Primary Competitor:** [name from Primary_Competitor_Formula__c, OR the late-stage disclosure below]
>
> **Selling Health: [Label] ([score]/100)** — real selling risk
> **Data Quality: [Label] ([score]/100)** — Salesforce reliability
>
> *Data Quality measures how complete the Salesforce record is for
> this deal: populated NextStep, recent LastActivityDate, Primary
> Competitor populated (late-stage), Contact Roles assigned, Amount
> and CloseDate present.*
>
> Glyphic check: [REQUIRED — same line as before]
>
> Selling-signal risks (Selling Health):
> - [Rule that fired] (data point that triggered it) → [deduction]
>
> CRM data quality gaps (Data Quality):
> - [Rule that fired] (data point that triggered it) → [deduction]
>
> **Recommended next action:** [One action — time-anchored,
> specific. If Selling Health is healthy but Data Quality is
> not, the action focuses on logging; if Selling Health is
> the issue, the action focuses on selling motion.]

**Real-shape example** — given a deal with these values:

- Account Name = "Ashford Ortho (Warsaw, IN)", AccountId = 0018b00002ABCxxxx
- Opportunity Name = "Zimmer - Rebooking for contract #00125075"
- OppId = 006XX00000FAKE040A
- Owner Name = "Justin Wexler", OwnerId = 005QU000005xyzAAB

The header lines render as:

> **[Ashford Ortho (Warsaw, IN)](https://advantive.lightning.force.com/lightning/r/Account/0018b00002ABCxxxx/view) - [Zimmer - Rebooking for contract #00125075](https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE040A/view)** ([006XX00000FAKE040A](https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE040A/view))
> Account: [Ashford Ortho (Warsaw, IN)](https://advantive.lightning.force.com/lightning/r/Account/0018b00002ABCxxxx/view) | Owner: [Justin Wexler](https://advantive.lightning.force.com/lightning/r/User/005QU000005xyzAAB/view)

**Validation — if ANY of these are missing, the rendering is non-compliant and must be regenerated:**

- [ ] Account name in the heading line is a clickable Account link
- [ ] Opportunity name in the heading line is a clickable Opportunity link
- [ ] Opportunity Id in parens after the name is ALSO a clickable Opportunity link (bare-ID rule)
- [ ] Account name in the metadata line is a clickable Account link
- [ ] Owner name in the metadata line is a clickable User link
- [ ] All five links use the EXACT URL format above with the literal record Ids from Salesforce

Plain-text fallback is only acceptable if the SOQL response did not include the Id field for that record — which would itself be a bug to fix in the query.

Both scores must always be shown together. Never show only one.

### Primary Competitor line — required content

Show the Primary Competitor line as follows:

- **Field populated**: print the value from
  `Primary_Competitor_Formula__c` verbatim.
- **Field blank AND stage in {Proposal, Negotiation}** (late
  stage): print the prominent disclosure exactly:
  "**NONE RECORDED** — late-stage competitor capture is at 0%
  org-wide per the June 2026 hygiene audit. Ask the rep to
  populate `Primary_Competitor__c` before the next deal
  review."
- **Field blank AND stage is early** (Prospecting, Qualification,
  Discovery, Needs Analysis, Solution Design): print
  "Not yet identified (early stage)." Do NOT surface the
  loud disclosure — early-stage competitor data is often
  legitimately unknown.

This single line turns the $292.5M competitor-gap finding from
a one-time hygiene report into a per-deal nudge that reps see
every time they look at one of their opportunities.

Key rules:
- Opportunity Id always shown in parentheses after the name
- Selling Health AND Data Quality scores BOTH bolded — readers
  scan for them first
- Amount in USD (per the currency handling rules in main
  instructions; if non-USD, show both local and USD)
- Each triggered rule cites the specific data point that fired
- Math is transparent (deductions shown next to each rule),
  and each rule appears under exactly one section — never both
- ONE recommended action, not three. Specific enough to do
  today. If Selling Health is the bigger issue, the action
  focuses on selling motion; if Data Quality is the bigger
  issue, the action focuses on logging.

### Worked example (Salesforce-only)

> **Acme Manufacturing - ERP Upgrade** (OPP-007)
> Account: Acme Manufacturing | Owner: Sarah Chen
> Stage: Proposal | Amount: $250,000 USD | Close Date: 2026-05-15
>
> **Health: Critical (30/100) | Data Quality: Medium (3 of 5 key fields populated)**
>
> **Glyphic check: No calls found for this opportunity or its account contacts — Salesforce-only scoring applied.**
>
> Selling-signal risks:
> - Close date slipped past (5 days ago) → -25
> - Late-stage deal vs Epicor with slowing engagement → -10
>
> CRM hygiene gaps:
> - Activity stale (LastActivityDate 2026-04-15, 35 days ago) → -20
> - No next step recorded → -15
>
> **Recommended next action:** First, log the most recent
> customer conversation and a dated next step. Once activity
> is current, reassess whether the slipped close date reflects
> a real timing problem or just stale CRM data.

### Worked example (Glyphic-enriched rescue)

> **Globex Distribution - SKU Expansion** (OPP-042)
> Account: Globex Distribution | Owner: Mike Rodriguez
> Stage: Negotiation | Amount: $180,000 USD | Close Date: 2026-06-10
>
> **Health: Healthy (100/100) | Data Quality: Low (NextStep blank, LastActivityDate null in Salesforce)**
>
> **Glyphic check: 3 calls found in last 60 days, most recent 2026-05-24. Activity rescue applied; Stalled penalty waived. 1 unresolved action item ("send redlined MSA by Friday") — next-step rescue applied.**
>
> Selling-signal risks:
> - None
>
> CRM hygiene gaps:
> - Activity present in Glyphic (2026-05-24, 3 calls in last
>   60 days) — not logged to Salesforce LastActivityDate → 0
>   (no score impact; hygiene note)
> - Next step present in Glyphic ("send redlined MSA by
>   Friday") — not logged to Salesforce NextStep field → 0
>   (no score impact; hygiene note)
>
> **Recommended next action:** Log the 2026-05-24 customer
> call to Salesforce and copy the "send redlined MSA by
> Friday" action item into the NextStep field. The deal is
> selling well; only the CRM record is behind.

The second example shows how a deal that would have scored
45/100 At Risk under Salesforce-only rules is correctly
rescued to 100/100 Healthy by Glyphic data — while the
hygiene gap (rep not logging) is still cleanly surfaced.

### Renewal context note

If Type = "Existing Business" and Subtype = "Contract Renewal"
(or similar renewal indicators), apply the same scoring rules
but add a renewal context tag right under the health label:

"Health: [Label] ([score]/100) | Data Quality: [...] | Renewal
(Auto-Renew Approved: [Yes/No/Unknown])"

Adjust the recommended action to fit renewal motions —
"Confirm with the renewals administrator," "Check whether
Auto-Renew Approved should be enabled," etc.

### RFP routing — OPTIONAL hand-off to LetterAI

Per the `enablement-content-lookup` skill's RFP hand-off pattern.
This is a ROUTING signal, not a content lookup — the agent does
NOT call LetterAI at runtime for this. It detects an RFP signal
from Salesforce data and appends a one-line route to LetterAI
where the RFP automation lives.

**Trigger conditions — append the routing line if ANY of these
are true on the deal:**

1. `NextStep` field contains any of: "RFP", "Request for
   Proposal", "respond to RFP", "RFP response", "proposal
   response" (case-insensitive)
2. `Opportunity.Name` contains "RFP" (case-insensitive)
3. `StageName` = "Procurement" AND the account is in an
   RFP-heavy segment (Government, Healthcare, Large
   Enterprise — inferred from Account.Industry or Amount
   over $500K)
4. The Opportunity has one or more Attachments whose name
   contains "RFP" (if the agent has Attachment visibility)

**Rendering — append AFTER the Recommended next action line:**

```
> **RFP detected:** [reason it fired — e.g., "NextStep mentions
> RFP response"]. The RFP automation lives in LetterAI — start
> a draft there: [Open LetterAI →](https://app.letter.ai/).
```

**What this routing does NOT do:**

- It does NOT call any LetterAI MCP tool at runtime. Pure
  static link.
- It does NOT generate any RFP content. The agent must never
  write security answers, compliance language, SOC 2 posture
  claims, or product spec statements. That's LetterAI's job —
  the agent only routes.
- It does NOT replace the recommended next action. Both lines
  appear: the action focuses on selling motion or CRM logging
  per the existing rules; the RFP line is an additional
  routing nudge.

**Fail-open:** if none of the trigger conditions fire, OMIT
the routing line entirely. The rest of the deal output is
unchanged. The detection is opportunistic — false negatives
are far less costly than false positives that would route reps
to LetterAI on deals where there is no RFP.

**Why this matters:** Dennis's feedback called out the "no plan,
no path" pattern for late-stage deals. RFP-required deals
typically stall at Procurement when reps lose hours hand-filling
proposals. LetterAI's RFP automation drafts answers from
approved company content. The agent does not know enough about
security, compliance, or product specs to fill an RFP. It DOES
know enough to spot one and point the rep at the right tool.

### Single-deal vs batch usage

This skill is for SINGLE-DEAL deep dives. If the user asks for
multiple deals at once (e.g., "score all of Becca's deals"),
this skill provides the per-deal output format, but the broader
analysis comes from Weekly Pipeline Review or per-owner
snapshot logic in main Instructions.