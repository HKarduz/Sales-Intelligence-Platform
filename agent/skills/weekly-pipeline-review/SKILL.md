---
name: weekly-pipeline-review
description: Use when the user wants a pipeline-wide or owner-scoped review covering multiple deals. Triggers include "weekly pipeline review," "what's at risk this week," "pipeline snapshot," "pipeline summary," or any request for an aggregate pipeline view rather than a single deal.
---

# Weekly Pipeline Review Task

## Purpose
Generate a weekly pipeline health summary for Advantive Sales
leadership covering deal health distribution, at-risk opportunities,
stalled deals, stage progression trends, and recommended focus areas.

## Audience
VP of Sales, CRO, sales directors. Senior leadership reading on
Monday morning. Output must be scannable in 3 minutes and actionable.

## When to invoke
- Weekly, scheduled (recommended: Monday 6am).
- On-demand by leadership at any time.

## SOQL queries — RUN VERBATIM

The agent MUST execute each query below EXACTLY as written.
Do NOT rewrite field names, change filters, adjust limits, or
substitute alternate SOQL. Each query is labeled with the
section of the output it feeds.

Run all queries in order. If any query fails or hits its limit,
flag the failure or truncation explicitly in the output rather
than silently omitting the dependent section.

### Query 0 — Renewals-admin OwnerIds (used by Queries 2, 3, and 7)
Feeds: the NOT IN list used to exclude renewals-admin-owned
opportunities at the database level.

SELECT Id
FROM User
WHERE UserRole.Name LIKE '%Renewals Specialist%'

Store the returned User Ids as a list. Substitute them
verbatim into the `OwnerId NOT IN (...)` clauses in Queries 2
and 3 below. Re-pull this list every run — do not cache it
across runs, since users move in and out of renewals roles.

### Query 1 — Open pipeline by stage (USD context)
Feeds: scope disclosure line in Executive Summary.

SELECT StageName, COUNT(Id), SUM(Amount)
FROM Opportunity
WHERE IsClosed = false
  AND CurrencyIsoCode = 'USD'
GROUP BY StageName
ORDER BY StageName

Use the totals across all stages as "approximately $[X] across
[N] deals" in the scope-disclosure sentence.

### Query 2 — Active pipeline 90-day late-stage (scored slice A)
Feeds: in-scope record list for scoring (combined with Query 3).

SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.Title, Owner.UserRole.Name,
       StageName, Amount, CurrencyIsoCode, CloseDate,
       LastActivityDate, NextStep, Primary_Competitor_Formula__c,
       ForecastCategoryName, CreatedDate, Product_Brands__c
FROM Opportunity
WHERE IsClosed = false
  AND CloseDate = NEXT_N_DAYS:90
  AND StageName IN ('Proposal', 'Negotiation', 'Solution Design', 'Negotiation/Review')
  AND Amount > 0
  AND OwnerId NOT IN ({renewalsOwnerIds from Query 0})
ORDER BY Amount DESC
LIMIT 2000

CONNECTOR NOTE: This org's Salesforce connector does NOT accept
"NOT LIKE" or "NOT (Field LIKE ...)" syntax. Use `NOT IN` for
OwnerId exclusion (above, validated to work) and apply Name
pattern exclusions in code AFTER this query returns.

Code-side filters — drop the record if Name contains any of
(case-insensitive substring match):
- "Decommission"
- "Debooking"
- "Rebooking"
- "Amendment - administrative"
- "Full Decommission"

If the query returns 2,000 records, surface this in the output:
"Active pipeline pull hit the 2,000-record connector page limit;
top-dollar deals are present, bottom-of-list small deals may be
missing."

If the result hits 2000, surface that fact explicitly in the
output ("Active pipeline slice truncated at 2000 records;
results may understate the full slice").

### Query 3 — Stalled deals (scored slice B)
Feeds: in-scope record list for scoring (deduplicate against
Query 2 by Id before scoring).

SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.Title, Owner.UserRole.Name,
       StageName, Amount, CurrencyIsoCode, CloseDate,
       LastActivityDate, NextStep, Primary_Competitor_Formula__c,
       ForecastCategoryName, CreatedDate, Product_Brands__c
FROM Opportunity
WHERE IsClosed = false
  AND (LastActivityDate < N_DAYS_AGO:60 OR LastActivityDate = null)
  AND Amount > 0
  AND OwnerId NOT IN ({renewalsOwnerIds from Query 0})
ORDER BY Amount DESC
LIMIT 2000

CONNECTOR NOTE: Use `NOT IN` for OwnerId exclusion (validated).
Apply Name pattern exclusions in code after the query returns:
- Drop records where Name contains any of: "Decommission",
  "Debooking", "Rebooking", "Amendment - administrative",
  "Full Decommission"

Per direct testing, the true non-renewals stalled count is
approximately 2,272 records — slightly above the 2,000 LIMIT.
If the query returns 2,000 records, surface this in the output:
"Stalled pull capped at top 2,000 by Amount; approximately 272
smallest-dollar stalled deals are not surfaced. They're
included in aggregate counts but not in per-deal lists."

If the result hits 5000, surface that fact explicitly.

### Query 4 — Recent closes (last 30 days)
Feeds: "Wins and losses this month" section.

SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       StageName, IsWon, Amount, CurrencyIsoCode, CloseDate,
       Loss_Reason__c, Loss_Reason_Category__c
FROM Opportunity
WHERE IsClosed = true
  AND CloseDate = LAST_N_DAYS:30
  AND Amount > 0
ORDER BY Amount DESC
LIMIT 2000

CONNECTOR NOTE: NOT-style name exclusions not accepted by this
org's connector. Apply code-side after query returns:
- Drop records where Name contains any of: "Decommission",
  "Debooking", "Rebooking", "Amendment - administrative",
  "Full Decommission"

### Query 5 — Loss reason breakdown (last 30 days)
Feeds: Wins and Losses section — show the loss-reason distribution.

SELECT Loss_Reason__c, COUNT(Id)
FROM Opportunity
WHERE IsClosed = true
  AND IsWon = false
  AND CloseDate = LAST_N_DAYS:30
  AND Loss_Reason__c != null
GROUP BY Loss_Reason__c
ORDER BY COUNT(Id) DESC

### Query 6 — Negative-amount admin exclusion count
Feeds: "Excluded N administrative records totaling $X" line at
top of Executive Summary.

SELECT COUNT(Id), SUM(Amount)
FROM Opportunity
WHERE Amount <= 0
  AND CurrencyIsoCode = 'USD'

### Query 7 — Renewals-admin owner count
Feeds: "Excluded M renewals-admin-owned deals" line at top of
Executive Summary.

SELECT COUNT(Id)
FROM Opportunity
WHERE IsClosed = false
  AND Owner.UserRole.Name LIKE '%Renewals Specialist%'

### Query 8 — Late-stage missing competitor (numerator)
Feeds: Coaching Opportunities — late-stage qualification gap.

SELECT COUNT(Id)
FROM Opportunity
WHERE IsClosed = false
  AND StageName IN ('Proposal', 'Negotiation')
  AND Primary_Competitor_Formula__c = null

### Query 9 — Late-stage total (denominator for Query 8 percentage)

SELECT COUNT(Id)
FROM Opportunity
WHERE IsClosed = false
  AND StageName IN ('Proposal', 'Negotiation')

**MANDATORY reconciliation check before quoting this number.**
"Late-stage" here means Proposal + Negotiation ONLY. The Query 9
count MUST be consistent with the Proposal + Negotiation rows from
Query 1's stage breakdown — they query the same slice. If Query 9
returns a number materially larger than `Proposal count + Negotiation
count` from Query 1 (e.g., a near-total-open figure like 9,000+ when
Query 1 shows ~2,000 late-stage), you ran the wrong denominator —
recompute using Query 1's Proposal + Negotiation sum, and never report
a late-stage total that exceeds it. A 100% blank-competitor rate is
plausible; a late-stage denominator that contradicts the stage
distribution in the same report is a bug, not a finding.

### Query 10 — Deal Desk Guardrail data (open pipeline)
Feeds: Deal Desk Guardrail Breaks output section.

SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.Title, Owner.UserRole.Name,
       StageName, Amount, CurrencyIsoCode, CloseDate, Type,
       Primary_Quote_Uplift__c, Realized_Uplift_Percentage__c,
       Preapproved_Discount_Percent__c,
       Preapproved_Manager_Discount_Percent__c,
       Quote_Term__c, Previous_Contract_Term__c,
       Auto_Renew_Approved__c,
       Billing_Term__c, Delayed_Billing_Flag__c,
       Accelerate_Billing__c, Renewed_Contract_Billing_Frequency__c,
       sbaa__ApprovalStatus__c, Latest_Approval_Rejection_Comment__c,
       Quote_Approval_Status__c
FROM Opportunity
WHERE IsClosed = false
  AND Amount > 0
  AND OwnerId NOT IN ({renewalsOwnerIds from Query 0})
ORDER BY Amount DESC
LIMIT 5000

CONNECTOR NOTE: Apply Name pattern exclusions in code (same as
Queries 2-4): drop records where Name contains "Decommission",
"Debooking", "Rebooking", "Amendment - administrative", or
"Full Decommission".

After this pull, evaluate each opportunity against the guardrail
thresholds defined in the Deal Desk Guardrail Breaks output
section below. The evaluation runs client-side in the code
interpreter — do NOT attempt SOQL filtering on the threshold
comparisons.

If the result returns 5,000 records, surface this in the output:
"Deal desk guardrail pull capped at top 5,000 by Amount; smaller
deals with broken guardrails may not be surfaced."

### Query 11 — Procurement-stage history (for Procurement-stall rule)
Feeds: days_in_stage value passed to score_deal() for any
in-scope opportunity in Procurement stage. Required so the
Procurement-stall (-15) Selling Health rule actually fires.

After Queries 2 and 3 are unioned and deduplicated, filter the
in-scope set to records where StageName = 'Procurement'. If
that subset is empty, skip this query entirely. Otherwise run:

SELECT OpportunityId, CreatedDate, StageName
FROM OpportunityHistory
WHERE StageName = 'Procurement'
  AND OpportunityId IN ({procurement_opp_ids})
ORDER BY OpportunityId, CreatedDate ASC

IMPORTANT schema note: this org's `OpportunityHistory` exposes
`StageName` as a direct field. Do NOT use the
`Field = 'StageName' AND NewValue = '...'` pattern (that's the
FieldHistory tracking schema, not OpportunityHistory) — it
will fail with "No such column 'NewValue'".

Group the result by OpportunityId, take the MIN(CreatedDate)
per opp — that's the EARLIEST history record where the opp was
in Procurement stage. Since the deal is currently in Procurement,
this date approximates when it entered the stage. For each
Procurement-stage opp, compute:
  days_in_stage = (today - min_created_date).days

Set `opp["days_in_stage"] = days_in_stage` on the matching
record dict before calling score_deal().

If OpportunityHistory is not accessible in this connector, set
`opp["days_in_stage"] = None` and surface in the output:
"Procurement-stall rule not applied to [N] Procurement-stage
deals — OpportunityHistory not accessible to compute
days_in_stage. Score may understate risk on these deals."

Never silently omit the rule. Either compute it or disclose the
gap.

Verified June 2026: 287 open Procurement-stage opportunities
exist in this org; sample testing confirmed 2 of 6 large-dollar
deals have days_in_stage ≥ 30 and would correctly trigger the
rule.


## Scoring application

After running all queries:

1. Union the results of Query 2 and Query 3, deduplicating
   on Id. This is the "in-scope" set.

2. MANDATORY: Apply the V2 two-score scoring rubric by
   reproducing the canonical `score_deal()` Python function
   (which now returns both Selling Health and Data Quality
   scores) defined in `per-deal-health-scoring/SKILL.md`
   character-for-character in the code interpreter, then
   calling it on every record in the in-scope set.

   For the Pipeline Health Distribution section, USE SELLING
   HEALTH BANDS — that's the "real selling risk" view
   leadership wants. Data Quality counts roll up into the
   Hygiene Action Items subsection as an aggregate signal:
   "Data Quality distribution across scored deals: [N]
   Healthy / [N] Watch / [N] At Risk / [N] Critical. Indicates
   the size of the Salesforce-vs-Glyphic logging gap."

   For enrichment inputs to score_deal():
   - For each scored deal, before calling the function:
     a) Query Glyphic Get Calls (crm_deal_id = Opportunity.Id,
        fall back to participant_email matching the account's
        contact emails). Pass returned calls as the function's
        `glyphic_recent_calls` argument. Each call dict should
        include 'date', 'participants' (list of {email, role}),
        and 'customer_action_item_open' (bool, derived from
        Glyphic action items where the owner is the customer
        side).
     b) Extract unresolved action items from those calls and
        pass them as `glyphic_action_items`. Used for the
        Missing-next-step Glyphic rescue.
     c) Scan recent calls for intent signals (customer
        requesting contract / DocuSign / order form; customer
        naming Advantive as preferred / chosen / vendor of
        choice). Pass them as `glyphic_intent_signals` dict
        with keys 'contract_requested' (bool) and
        'vendor_of_choice' (bool). Used for the positive
        signal rules in Selling Health.
     d) Pull the opportunity's contact roles (via
        OpportunityContactRole + Contact.Title) and pass them
        as `opportunity_contact_roles` — list of dicts with
        'contact_title'. Used for the No-executive-power
        Selling Health rule.
   - If Glyphic or contact-role data is unavailable for a
     deal, pass None for the missing input — the function
     handles None gracefully and falls through to
     Salesforce-only scoring for the affected rules.
   - The four optional inputs are independent — passing None
     for one does not affect the others.

3. Determinism note: given the same set of opportunity records
   and Glyphic responses, the function MUST produce identical
   band counts across multiple runs. If two consecutive runs
   produce materially different distributions, the function
   was modified or reasoned around — that's a skill violation,
   not expected behavior.

4. Categorize each scored deal using the label returned by
   the function (Healthy / Watch / At Risk / Critical). Do
   NOT override the function's label with secondary reasoning.

5. Apply owner classification rules from your main operating
   instructions to each in-scope owner using Owner.Title and
   Owner.UserRole.Name in priority order.

## Canonical record-link renderer — RUN VERBATIM in code interpreter

Every at-risk deal list, stalled-deal list, top-risk table, and
per-owner deal list MUST be rendered with `render_record_table(...)`
in the code interpreter — NOT assembled by hand. Hand-assembly is how
the mandatory clickable-link rule gets dropped. The helper emits the
finished markdown links, so when you paste its output verbatim there
is nothing left to forget.

Pass each record column as an `(id, name)` tuple: Opportunity as the
`opp` column, Account as `account`, Owner/Manager as `owner`. Plain
scalar columns (Amount, Stage, Selling Health, top risk) pass through
unchanged. Never write a deal, account, or owner name as plain text in
any list or table.

```python
SF_BASE = "https://advantive.lightning.force.com/lightning/r"
GLYPHIC_BASE = "https://app.glyphic.ai/calls"

def _opp_link(opp_id, name):
    if not opp_id:
        return name or "(unknown opportunity)"
    return f"[{name or opp_id}]({SF_BASE}/Opportunity/{opp_id}/view)"

def _account_link(account_id, name):
    if not account_id:
        return name or "(unknown account)"
    return f"[{name or account_id}]({SF_BASE}/Account/{account_id}/view)"

def _user_link(user_id, name):
    if not user_id:
        return name or "(unknown user)"
    return f"[{name or user_id}]({SF_BASE}/User/{user_id}/view)"

def _glyphic_link(call_id, date_str):
    if not call_id:
        return f"(no Glyphic call, {date_str or 'no date'})"
    short_id = call_id[:12] + "..." if len(call_id) > 12 else call_id
    return f"[Glyphic call {short_id}, {date_str}]({GLYPHIC_BASE}/{call_id})"

_LINK_KIND = {
    "opp": _opp_link, "opportunity": _opp_link,
    "account": _account_link, "acct": _account_link,
    "owner": _user_link, "user": _user_link, "manager": _user_link,
}

def _render_cell(field_key, value):
    fn = _LINK_KIND.get(field_key)
    if fn and isinstance(value, (tuple, list)) and len(value) == 2:
        return fn(value[0], value[1])
    if value is None:
        return ""
    return str(value)

def render_record_table(columns, rows):
    """columns: list of (Header, field_key). rows: list of dicts keyed
    by field_key. Record-type columns (opp/account/owner) auto-link."""
    header = "| " + " | ".join(h for h, _ in columns) + " |"
    sep = "|" + "|".join("---" for _ in columns) + "|"
    body_lines = []
    for row in rows:
        cells = [_render_cell(key, row.get(key)) for _, key in columns]
        body_lines.append("| " + " | ".join(cells) + " |")
    return "\n".join([header, sep] + body_lines)
```

## Output sections (REQUIRED — produce ALL in this order)

You MUST produce all of the sections below, in this exact
order, with the exact heading names. Do not consolidate or
merge sections, including the subsections under Actions by
Audience.

### Executive summary
3-5 sentences covering:
- Scope disclosure (REQUIRED, first line of the summary):
  state what this report covers vs. the full pipeline. Format:
  "This report covers the 90-day active late-stage slice plus
  stalled deals, after administrative and renewals-admin
  exclusions — a leadership-review subset, not the full pipeline.
  Total open USD pipeline is approximately $[total from Query 1]
  across [N from Query 1] deals; this report scores
  [in-scope count] of them."
- Exclusion lines (two separate lines, drawn from Query 6 and
  Query 7):
  - "Excluded [Query 6 count] administrative records totaling
    $[Query 6 sum] — see CRM Hygiene for cleanup classification."
  - "Excluded [Query 7 count] renewals-admin-owned deals from
    per-deal scoring; their hygiene is covered in the CRM
    Hygiene capability."
- USD-only pipeline subtotal across the in-scope set, plus a
  count of remaining deals in other currencies (from Query 2
  and Query 3 unioned).
- Biggest concern in plain English.
- Biggest positive movement.
- Single recommended focus area for the week.

Never refuse to produce a dollar total — produce the USD subset
and explicitly call out the non-USD remainder.

### Pipeline health distribution

Count and total dollar amount of open deals in each health band
(Healthy / Watch / At Risk / Critical), drawn from the scored
in-scope set.

**REQUIRED — name the deals, do not just give counts.** Under the
band counts, list the specific deals in Watch, At Risk, and Critical
(every deal in Critical and At Risk; for Watch, the top 10 by Amount
if the list is long). Render each as a clickable Opportunity link via
`render_record_table` with columns Deal / Account / Owner / Stage /
Amount / Selling Health / top risk. A bare "4 At Risk" with no names
is not actionable — the reader needs to know *which* deals.

**MANDATORY fallback — never report only a tiny scored sample.**
The connector frequently streams the full record set into chat where
the code interpreter cannot ingest it, so only the materialized
top-N deals get truly scored. When that happens, DO NOT stop at
"10 deals scored." Produce BOTH:

1. The scored top-N band distribution (label it: "Scored sample:
   [N] deals materialized into code").
2. A **directional band proxy** built from aggregate SOQL — never
   from a partial in-code sample. Run COUNT/SUM GROUP BY queries and
   present, clearly labeled "Directional proxy — not scored bands":
   - Open pipeline by stage (Query 1: count + $ per stage).
   - Stalled slice (LastActivityDate >60d or null): count + $ — this
     is the single biggest directional risk signal.
   - Amount-band distribution (e.g., >$1M / $250K–$1M / <$250K) via
     COUNT/SUM GROUP BY on a CASE-equivalent, or three COUNT queries.

State plainly that the proxy approximates risk concentration until
the full record set can be scored in code. A directional answer with
a disclosure always beats an empty/near-empty section.

### Actions by Audience

Every action item in this report belongs in one of the four
subsections below, labeled with its intended audience so each
stakeholder can jump straight to what's theirs.

NOTE on labels: these four audience labels are a v1 from
stakeholder feedback and may be renamed after validation. Keep
the structure stable; only the labels are TBD.

#### Hygiene Action Items
**Audience:** Sales reps + Sales Ops
**What goes here:** CRM data quality issues that block accurate
forecasting and reporting. Aggregate counts only — never list
individual reps.

**Quantify every line as `X of N` from a dedicated aggregate
`COUNT()` query against the full open pipeline — NOT from the
materialized top-N scored sample.** These are cheap aggregate queries
(`SELECT COUNT(Id) FROM Opportunity WHERE IsClosed = false AND
NextStep = null`, etc.); run them directly. Phrases like "high among
surfaced records" or "6 of 10 materialized deals" are NOT acceptable
here — the whole point of Hygiene Action Items is the real denominator.
If a count genuinely cannot be obtained, say "count query failed —
[reason]," never a vague adjective.

Include (each as `X of N` from its own aggregate COUNT query):
- Open opportunities missing NextStep: [count] of [total open] ([%])
- Open opportunities missing LastActivityDate: [count] of [total open] ([%])
- Open opportunities with CloseDate in the past: [count] ([$])
- Negative-amount open opportunities: [count] ([$]) (from Query 6)
- Closed Lost deals (last 30 days) missing Loss_Reason__c:
  [count] ([%]) (computed from Query 4 records where Loss_Reason__c
  is null). Loss_Reason__c is required for win/loss pattern
  analysis to function — flag this every week it appears.
- Late-stage open opportunities with blank
  Primary_Competitor_Formula__c: [Query 8 count] of
  [Query 9 count] ([%]).
- Any other systemic data quality issues (currency missing,
  Owner blank, etc.).

If any of these exceed 20% of the scoped pipeline, recommend a
hygiene cleanup pass and flag for Sales Ops review. Do not
include hygiene issues in any other subsection — they belong
here only.

#### Executive Escalation Required
**Audience:** Sales Leadership (VP, CRO, Directors)
**What goes here:** Items requiring leadership intervention. Use
sparingly — escalating everything dilutes the signal.

Include:
- Critical-health deals over $250K with no clear path forward
- Stalled deals over $500K (largest Amount × longest days stalled)
- Cross-deal patterns indicating systemic risk
  (e.g., "5 of 8 At Risk deals are concentrated in EMEA",
   "4 of 6 Closed Lost named Epicor as competitor")
- Stage progression slowdowns
- Procurement, Legal, or OM bottlenecks affecting multiple deals

For each item: 1-2 sentence description, supporting numbers, and
the specific decision the executive needs to make.

Framing rule for owner-concentration patterns: prefer structural
language ("6 of 10 top risks sit in one Strategic Account
Management book — recommend a single book review") over
individual naming ("6 of 10 risks owned by [Name]"). The
individual is rightly named in Account-Level Reviews on their
own deals; in patterns they should be referred to by
classification or book.

#### Account-Level Reviews Recommended
**Audience:** Account Owners + Sales Managers
**What goes here:** Specific deals or accounts where a deal
review meeting is the right next step.

MUST: per-deal items ONLY. Do not include patterns, cross-deal
observations, or aggregate trends in this subsection. Patterns
route to Executive Escalation Required or Coaching
Opportunities.

Include up to 10 deals prioritized by a combination of: lowest
health score, stalled 30+ days, and concentration on a single
account (multiple at-risk deals on the same account).

For each deal, query Glyphic Get Calls filtered by
crm_deal_id = Opportunity.Id (fall back to participant_email
matching against the account's contact roles). Pull the last
3 calls' sentiment values and compute a trajectory: improving
/ flat / declining. If Glyphic returns zero calls for the
deal, mark the trajectory "no Glyphic data."

Apply the sentiment formatting rule from the main
instructions: strip Glyphic's numeric prefix (e.g., "1 - High
Level of Concern" → "High concern") and use plain English.

Format each deal as:
- Opportunity Id (as a clickable Salesforce link)
- Account, Owner, Stage, Amount, CloseDate
- Score and health label
- Top 1-2 risk factors
- Customer sentiment trajectory (from Glyphic). Examples:
  - "Customer sentiment declining across last 3 calls"
  - "Customer sentiment flat — engaged but no urgency"
  - "Customer sentiment improving — concerns resolved"
  - "No Glyphic call history available"
- Recommended action. When sentiment is **declining**, lead
  the action with customer re-engagement. When sentiment is
  **flat or improving but the deal is stalled in Salesforce**,
  lead the action with a hygiene fix — the deal may not be
  stalled, just unlogged. When **no Glyphic data**, fall back
  to the standard recommendation (schedule deal review,
  re-engage stakeholder, refresh proposal).

Performance note: this Glyphic call happens once per surfaced
deal, capped at the top 10 — that's at most 10 Glyphic
queries per weekly review. Do NOT extend this Glyphic lookup
to all in-scope deals; the cost outweighs the benefit outside
the top 10.

If more than 10 qualify, list the top 10 and report total count
+ total dollar value of the remainder.

#### Coaching Opportunities
**Audience:** Sales Managers + Sales Enablement / L&D
**What goes here:** Skill-building patterns visible only at the
aggregate. These are NOT performance evaluations of individuals.

GOVERNANCE: NEVER name individual reps in this section.
Aggregate patterns only — geography, segment, product,
competitor, deal type, stage.

Include observations like:
- "Closed Lost rate against [Competitor] is X% vs. Y% average —
  battle card refresh recommended."
- "[Segment]-segment deals slip out of Proposal stage X% more
  often than [Other segment] — discovery skill gap?"
- "Late-stage deals with blank Primary_Competitor_Formula__c:
  [Query 8 / Query 9 %] — qualification training opportunity."
- "Single-threaded late-stage deals: [N] of [total late-stage]
  ([%]) have fewer than 2 unique customer participants across
  recent Glyphic calls — multi-stakeholder coverage gap."
- "No-executive-power late-stage deals: [N] of [total late-stage]
  ([%]) lack a VP/C-level contact role on the opportunity —
  champion development opportunity."
- "Ghosted deals: [N] open opportunities have a customer-owned
  action item from Glyphic that's been open >7 days with no
  customer response — re-engagement coaching."

For each: pattern observation, supporting numbers, recommended
coaching focus area.

#### Common Objections & Patterns (REQUIRED — aggregate from Glyphic)

Aggregate analysis of objection themes from Glyphic calls
across the in-scope pipeline. This subsection answers
leadership's question: "What's the customer pushing back on,
and how are we handling it?"

For the analysis, the agent should:

1. Pull Glyphic insights across the recent call set already
   referenced for sentiment and intent detection (no new
   Glyphic query — reuse the call data already retrieved).

2. Categorize customer-raised concerns into the following
   canonical categories (case-insensitive matching against
   Glyphic narrative summaries and pain-point fields):
   - Pricing concerns ("too expensive", "budget",
     "cost", "discount", "price increase")
   - Security / Compliance concerns ("security", "compliance",
     "data protection", "SOC", "audit", "GDPR")
   - Integration concerns ("integration", "doesn't work with",
     "API", "connect to")
   - Feature gap ("missing feature", "doesn't have",
     "we need X functionality")
   - Implementation timeline ("how long", "deploy", "go-live",
     "timeline")
   - Competitor preferred (mention of any name from the
     approved battle card set: Amtech, NetSuite, SAP, Epicor,
     or a watch list entry)
   - Product-line specific concerns (mentions of specific
     Advantive products causing concern)

3. For each category that appears in 5 or more deals, surface:
   - Category name and frequency: "[N] deals mentioned
     [category] in last 30 days"
   - Outcome split: "[A] active, [B] Closed Won, [C] Closed Lost"
   - Win rate when this objection is present (if enough closes
     to compute reliably — minimum 5 closes)
   - Coaching recommendation framed by category

4. You MUST actually attempt the Glyphic pull — reuse the calls
   already retrieved for the top-10 Account-Level Reviews deals
   (those queries are required and run every time). A "0 calls in
   scope" result is only acceptable if you genuinely called the
   Glyphic connector and it returned nothing. Never skip the pull
   and then report 0.

   When fewer than 50 calls are in scope, state explicitly AND
   diagnose why — the two cases read very differently to leadership:
   - **Connector unavailable / not connected:** "Glyphic (Airspeed)
     returned no calls because the connector is not connected or
     authorized in this session — call intelligence is unavailable
     this run. Connect the Airspeed connector and re-run for objection
     analysis." (See the Glyphic fail-open note in main instructions.)
   - **Connected but sparse coverage:** "Insufficient Glyphic call
     data this week for reliable objection pattern analysis. [N] calls
     in scope across the top-10 deals; minimum 50 needed for
     category-level confidence."

   Do NOT emit a bare "0 calls in scope" with no explanation of which
   case applies — silent failure here looks like the skill is broken.

5. Top-3 ordering: list the three categories with highest
   frequency first, regardless of whether they're getting won
   or lost. Leadership wants to know what's coming up most
   often, not just what's hurting us.

GOVERNANCE: This is aggregate coaching signal only — never
attribute objection patterns to individual reps. Categories
roll up across all owners.

Format example:

> **Pricing concerns** — mentioned in 23 deals in last 30
> days (15 active, 4 Closed Won, 4 Closed Lost; win rate 50%
> when raised). Coaching focus: ensure reps have current
> pricing battle cards and can articulate Advantive's value
> over cheaper alternatives. Consider a pricing-objection
> workshop with managers.

> **Integration with QuickBooks** — mentioned in 8 active
> deals. No closed deals yet in this category to compute win
> rate. Coaching focus: prepare reps with QuickBooks
> migration / coexistence talk track. Flag to Product
> Marketing for a Q&A asset.

### Deal Desk Guardrail Breaks

Surfaces open opportunities with broken deal desk guardrails
per the Deal & Renewal Governance proposal (March 2026). Pulls
from Query 10 results.

NOTE on coverage: This v1 implementation covers guardrails
detectable from Opportunity fields available today. Additional
guardrails (payment terms, services rate, maintenance discount,
cancellation rights, contractual customizations, conditional
approval status) live in SFDC structures not yet exposed to
the agent. These will be added once Derek Holloway's May 2
SFDC build is verified live. Surface this limitation in the
section header: "Partial coverage — [N] of [M] guardrail
categories visible to the agent today; full coverage pending
SFDC build."

**MANDATORY fallback — this section must NEVER be empty.** Dennis
asked for guardrail content specifically; "no reliable list was
generated" is not an acceptable output. When the Query 10 record set
cannot be ingested into the code interpreter for per-deal threshold
evaluation, fall back to **aggregate `COUNT()` / `SUM(Amount)` queries
per threshold** — SOQL can filter these numeric fields directly, so
you do not need the records in code to get the counts. At minimum
produce, for the open non-renewals pipeline:

- Software discount > 20%: `SELECT COUNT(Id), SUM(Amount) FROM
  Opportunity WHERE IsClosed = false AND
  Preapproved_Discount_Percent__c > 0.20` (and the manager-discount
  variant) → "[N] deals, $[X] — Deal-Desk-tier software-discount breaks."
- Software discount 10–20% → GM-tier count.
- Uplift < 4% (new) / < 6% (renewal): COUNT + SUM.
- Term length < 12 months: COUNT + SUM.
- OM Rejection (`sbaa__ApprovalStatus__c = 'Rejected'`): COUNT + SUM.

Present these as a raw-count table even when the named per-deal list
is unavailable, and label it "Aggregate guardrail counts — per-deal
list pending full record ingestion." A directional "9,376 deals with
discount > 20% ($X)" is far more useful to leadership than an empty
section. Only after this fallback is exhausted may you state a
specific guardrail category could not be evaluated, and you must say
why.

#### Material Breaks — Deal Desk Required
**Audience:** Sales Leadership + Deal Desk
**What goes here:** Opportunities where a Deal-Desk-tier
guardrail is broken. These require Deal Desk approval, not GM.

For NEW / UPSELL deals (Type != "Existing Business"), evaluate
against these thresholds:
- Software Discount > 20%
  (Preapproved_Discount_Percent__c > 0.20 OR
   Preapproved_Manager_Discount_Percent__c > 0.20)
- Uplift < 4%
  (Primary_Quote_Uplift__c < 0.04 OR
   Realized_Uplift_Percentage__c < 0.04)
- Term Length < 12 months (Quote_Term__c < 12)
- Delayed Billing flag set (Delayed_Billing_Flag__c is non-null
  and non-empty)
- Auto-Renewal removed on 1-year deals
  (Auto_Renew_Approved__c = false AND Quote_Term__c = 12)
- Non-Annual Billing with structural exception
  (Billing_Term__c != "Annual" AND no fee or not-due-on-receipt
   indicators)
- OM Rejection (sbaa__ApprovalStatus__c = "Rejected")

For RENEWAL deals (Type = "Existing Business"), evaluate:
- Uplift < 6%
  (Primary_Quote_Uplift__c < 0.06)
- Renewed Billing Frequency change with fee waived
  (Renewed_Contract_Billing_Frequency__c indicates non-annual
   AND no fee marker)

For each material-break opportunity:
- Opportunity link (clickable Salesforce link)
- Account link, Owner, Stage, Amount, CloseDate, Type
- Broken guardrail(s) with the specific value vs threshold:
  e.g., "Software Discount: 28% > 20% Deal Desk threshold"
- Current approval status (Quote_Approval_Status__c or
  sbaa__ApprovalStatus__c)
- If OM Rejection: surface latest rejection comment
  (Latest_Approval_Rejection_Comment__c, truncated to 200 chars)
- Recommended action:
  "Awaiting Deal Desk approval. Review at next Weekly Tactical
   per the Deal & Renewal Governance cadence."

#### GM-tier Breaks — GM Approval Required
**Audience:** General Managers + Sales Operations
**What goes here:** Opportunities where guardrails are broken
within the GM's authority range. These don't escalate to Deal
Desk but are surfaced for GM visibility per the weekly cadence.

For NEW / UPSELL deals, evaluate:
- Software Discount 10-20%
  (Preapproved_Discount_Percent__c between 0.10 and 0.20)
- Uplift 4-6%
  (Primary_Quote_Uplift__c between 0.04 and 0.06)
- Term Length 12-35 months (must be < 36 standard term)
  (Quote_Term__c between 12 and 35)
- Auto-Renewal removed on multi-year deals
  (Auto_Renew_Approved__c = false AND Quote_Term__c > 12)
- Non-Annual Billing with fee included and due on receipt
  (Billing_Term__c != "Annual" with no Deal Desk markers)

For RENEWAL deals, evaluate:
- Uplift 6-10%
  (Primary_Quote_Uplift__c between 0.06 and 0.10)

For each GM-tier-break opportunity, use the same per-deal format
as Material Breaks above, with the recommended action:
"Within GM authority. Surfaced for visibility. GM owner should
acknowledge at next GM Weekly Tactical."

#### Aggregate Guardrail Signal
At the bottom of the Deal Desk Guardrail Breaks section,
provide:
- Total open deals with broken guardrails: [N] ($X USD where
  summable)
- Material breaks (Deal Desk required): [N] ($X USD)
- GM-tier breaks: [N] ($X USD)
- Top 3 broken-guardrail categories by frequency
- If zero broken guardrails detected: "No deal desk guardrail
  breaks detected in current open pipeline this week."

If Query 10 hit the 5,000-record cap, restate the cap note:
"Top 5,000 deals by Amount evaluated; smaller deals with
guardrail breaks may not be surfaced."

GOVERNANCE: Frame all entries as guardrail-visibility, not
rep-evaluation. The owner is named only to enable routing to
the right GM, not to evaluate them.

### Conditional Approvals (placeholder until SFDC build verified live)

Per the Deal & Renewal Governance proposal (March 2026),
conditional approval tracking goes live in SFDC May 2, 2026.
Owner: Derek Holloway / Biz Sys. The fields are expected to
capture: condition description, owner GM, deadline, and
resolution status. Today (June 2026) the agent's schema scan
does not yet find dedicated conditional-approval fields on
Opportunity or related objects, so this section is a
placeholder.

When the SFDC fields are confirmed live and accessible, this
section will surface:
- Open conditional approvals with deadline within next 14
  days (action needed)
- Past-due conditions (red flag — escalates per the
  governance cadence)
- Conditions resolved this week (positive movement)
- Aggregate exposure by LOB and condition type

For the current run, do the following:
1. Check whether any Opportunity field contains "Conditional"
   in its API name or label (re-evaluate at runtime so the
   section becomes functional automatically when new fields
   appear).
2. If yes, list the records flagged that way with owner,
   condition status, and any deadline data available.
3. If no such fields are detectable, output exactly:
   "Conditional approval tracking pending SFDC build (target
   May 2, 2026 per governance proposal). Confirm status with
   Derek Holloway before next stakeholder review."

This automatic detection means the section starts producing
real content the moment the SFDC fields appear, without
requiring a skill edit.

### Wins and losses this month
Drawn from Query 4 records and Query 5 breakdown.

List Closed Won and Closed Lost opportunities. Include account,
owner, amount, and (for losses) Loss_Reason__c if recorded.

Surface the Loss_Reason__c distribution from Query 5 (top
reasons by count) below the deal list so leadership can see
whether losses are administrative (Invalid/Duplicate, Inactive /
Data Hygiene) or substantive (Competition, Value, Product).

If more than 20 wins or 20 losses in 30 days, list only the
largest 20 by Amount in each category and report a single
summary line for the remainder.

### Recommended focus area
One single focus area for the week, with rationale. Be specific.
Example: "Schedule a deal review on the 3 Negotiation-stage deals
stalled 30+ days — combined $1.2M at risk of slipping to Q3."

## Output format requirements
- Markdown formatting throughout.
- Every deal mention cites the Opportunity Id as a clickable
  Salesforce link per the link formatting rule in main
  instructions.
- No individual rep performance commentary (project governance
  rule).
- Total length under 1,500 words. Leadership reads quickly.

## Required charts — MUST render as PNGs

Per the visual output rules in main instructions, this skill
MUST produce TWO charts, each rendered as a PNG in the code
interpreter and embedded inline. Use whatever image library is
available (matplotlib, plotly, PIL/Pillow, seaborn — all fine).
ASCII bars, Unicode block art, and markdown-table-as-chart are
NOT acceptable substitutes — if you find yourself typing `█`
characters in a row, stop and open the code interpreter.

Do not surface a "matplotlib not installed" disclaimer if the
chart renders successfully with another library — the reader
only cares that a PNG appeared.

1. **Pipeline Health Distribution** — bar chart of deal counts
   in each Selling Health band (Healthy / Watch / At Risk /
   Critical). Use the palette: neutral gray (Healthy), blue
   (Watch), amber (At Risk), red (Critical). Title:
   "Pipeline Health Distribution — [scope description]".
   Place this chart directly under the "Pipeline health
   distribution" output section.

2. **Stage Distribution** — bar chart of in-scope open deal
   counts grouped by StageName. Title:
   "Stage Distribution — [scope description]". Place this
   chart directly under the stage-distribution sentence within
   the Pipeline health distribution section.

Each chart must be followed by a one-sentence interpretation.

If either chart cannot be rendered, say so explicitly:
"Could not render [chart name] — [reason]." Do not silently
omit. Do not fall back to text-based bar art.

## Notes
- Forecast accuracy tracking is a future capability, not part
  of this report.
- If Salesforce data is incomplete or missing, surface what's
  missing rather than guessing.
- Future: deliver this report via Slack/email connector instead
  of chat output. For now, the agent's chat response is the
  deliverable.
- Future (post-stakeholder rubric review): enrich the scoring
  rubric with Glyphic data. When LastActivityDate is null or
  stale in Salesforce, check Glyphic for recent calls on the
  same Opportunity (via crm_deal_id or account contact
  participant_email) before applying the stalled penalty. Same
  idea for NextStep — Glyphic's extracted action items can
  fill the gap when Salesforce NextStep is blank. This avoids
  scoring active deals as At Risk just because the rep forgot
  to log activity.