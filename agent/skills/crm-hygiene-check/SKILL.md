---
name: crm-hygiene-check
description: Use when the user asks about CRM data quality, missing fields, stale records, or wants a cleanup list. Triggers include "hygiene check," "CRM data quality," "what's incomplete," "missing fields," or "clean up the pipeline."
---

# CRM Data Hygiene Check Task


## Purpose
Identify CRM data quality issues across the open pipeline.
Surface specific fields and records that need correction.
Produce a prioritized action list per owner so reps and
managers know exactly what to fix.

This task does NOT modify Salesforce records. It produces an
advisory report; corrections are made by reps and managers
based on the prompts.

## Audience
- Sales Operations team (for org-wide cleanup planning)
- Sales Managers (for per-team hygiene oversight)
- Individual reps (for their own action lists)

## When to invoke
- Weekly, scheduled (recommended Friday afternoon so reps
  can clean up before Monday's pipeline review).
- On-demand for ad-hoc audits, scoped by owner or manager.

## Prompt to send to the agent

Run a CRM Data Hygiene check on the Advantive Salesforce
pipeline.

1. Use the Advantive Salesforce app to pull open opportunities.
   Apply scope based on the request:
   - If a specific owner is named, scope to that owner's
     open opps only (filter on OwnerId).
   - Otherwise, scope to the active pipeline: open opps with
     CloseDate within the next 180 days, EXCLUDING
     administrative records per the standard exclusion rules
     (negative Amount, CloseDate > 365 days past, Name contains
     "Decommission/Debooking/Rebooking/Amendment - administrative").

2. EXCLUDE the standard administrative records from the main
   hygiene analysis, but PRESERVE the excluded count for the
   "Administrative cleanup candidates" section below. Report
   the excluded total at the top as: "Excluded N administrative
   records totaling $X — surfaced in cleanup section."

3. For each remaining open opportunity, check these hygiene
   rules and tag every violation. Each violation is a
   data-quality issue, not a deal-risk issue.

   Required fields (each should be populated):
   - NextStep is not blank
   - LastActivityDate is within last 30 days (treat null as
     a violation unless CreatedDate is within last 14 days)
   - CloseDate is in the future (not slipped past)
   - Amount is greater than 0
   - At least one Contact Role is identified on the opportunity

   Quality flags (each should hold):
   - ForecastCategoryName roughly aligned with StageName
     (Proposal usually maps to Best Case; Negotiation to
     Commit; flag obvious mismatches like Negotiation in
     Omitted)
   - Stage has changed in the last 90 days (deals that have
     not progressed in 90+ days are likely abandoned)

   Glyphic cross-checks (ACCOUNT-LEVEL, not per-deal):

   The Glyphic connector does not support filtering calls by
   crm_deal_id, and per-deal participant_email queries do not
   scale across thousands of in-scope opportunities. Use this
   inverted approach instead:

Step 1: Pull recent Glyphic calls — one Get Calls query
   scoped to the last 14 days. The Glyphic connector pages
   at approximately 5 calls per response in this workspace,
   so the returned set is almost always a sample, not a
   census. Pagination is not yet implemented — work with the
   single page that returns.

   Step 1a: Treat the resulting ghost-activity count as a
   sample-based directional metric, not an org-wide
   measurement. In the output line in Field Completeness,
   the framing depends on the size of K (the denominator —
   number of engaged customer accounts mapped from the
   Glyphic sample):

   IF K >= 5 (large enough for a meaningful percentage):
   "Glyphic ghost activity (sample of [N] calls in last 14
   days, pagination not yet implemented): [M] of [K]
   engaged customer accounts ([P]%) had no corresponding
   Salesforce activity log in the same window. Treat as
   directional — the full-org count would be larger."

   IF K < 5 (sample too small for a percentage to be
   meaningful — common given the 5-call connector page):
   "Glyphic ghost activity (sample of [N] calls in last 14
   days, pagination not yet implemented): [M] of [K]
   engaged customer accounts had no corresponding Salesforce
   activity log in the same window. Sample is too small to
   report a percentage; surface again once Glyphic
   pagination is implemented."

   Do NOT print a percentage when K < 5 — at that scale the
   percentage reads as alarming (e.g., "66.7%") when the
   raw fraction (2 of 3) tells the honest story. This is
   honest framing: we surface the signal without
   overclaiming precision OR overclaiming scale.

   Step 2: For each Glyphic call, extract the CUSTOMER
   participant emails (filter out internal Advantive emails —
   any email ending in advantive.com or any acquired-brand
   domain known to be internal).

   Step 3: With the deduplicated list of customer participant
   emails from step 2, run a single Salesforce query to map
   emails to Accounts:
     SELECT Id, Email, AccountId, Account.Name FROM Contact
     WHERE Email IN ('email1','email2',...)

   Build a map: Account.Id → list of Glyphic call dates within
   the last 14 days.

   Step 4: For each Account that appears in the map, check
   whether it has any open opportunities in the scoped set
   with LastActivityDate within the last 14 days. Use the
   already-pulled opportunity data — no additional Salesforce
   query needed.

   Step 5: Flag accounts as "ghost activity" if they had
   Glyphic calls in the last 14 days AND none of their open
   opportunities show a corresponding Salesforce activity in
   the same window.

   Output metric (used in Field Completeness and Process /
   Enablement Signals):
   - [N] customer accounts had Glyphic calls in the last 14
     days.
   - [M] of those accounts ([P]%) have no corresponding
     Salesforce activity logs on their open opportunities in
     the same window — these are the ghost-activity accounts.

   This approach uses 1 Glyphic query plus 1 Salesforce
   Contact lookup regardless of pipeline size. It scales.

4. Compute hygiene metrics:
   - Per-field completeness % across the scoped set
   - Overall completeness % (average across required fields)
   - Gap to the 95% target
   - Per-owner hygiene rate (% of that owner's deals with all
     required fields populated)

5. Produce the report with these sections in this order:

### Executive summary
3-5 sentences covering total deals scoped, overall completeness
percentage, gap to the 95% target, and the single highest-impact
fix for the week.

### Field completeness
For each required field, list the percentage of scoped deals
that have it populated. Include a Field Completeness bar chart
inline (rendered via the code interpreter, per the visual
output rules).

Also surface the "Glyphic ghost activity" metric here
(computed account-level per the inverted approach in step 3),
applying the same small-sample rule from step 1a:

IF N (the denominator of customer accounts) >= 5:
- "Glyphic ghost activity: [N] customer accounts had Glyphic
  calls in the last 14 days. Of those, [M] accounts ([P]%)
  have no corresponding Salesforce activity logs on their open
  opportunities in the same window. These accounts are being
  worked in Glyphic but not logged in Salesforce."

IF N < 5:
- "Glyphic ghost activity: [N] customer accounts had Glyphic
  calls in the last 14 days; [M] of those had no corresponding
  Salesforce activity log on open opportunities in the same
  window. Sample is too small to report a percentage."

If the Glyphic call pull was capped (connector returned a
limited batch), state that in the line: "Based on [batch size]
Glyphic calls — true count may be higher."

NEVER name individual reps in this line. Surface counts only.

### Actions by Audience

Every action item in this report belongs in one of the four
subsections below, labeled with its intended audience so each
stakeholder can jump straight to what's theirs.

NOTE on labels: these four audience labels are a v1 from
stakeholder feedback and may be renamed after validation. The
same four-category structure is used in the Weekly Pipeline
Review skill, but the labels here are CRM-Hygiene-specific
(reps, Sales Ops, leadership, enablement) because the action
types differ.

#### Owner Fix Lists
**Audience:** Individual reps / CSMs (and their managers)
**What goes here:** Per-owner cleanup items the owner needs to
address on their own records. This is the primary output of
this report.

List the 10 owners with the most hygiene issues (by raw deal
count, not by percentage — focus on volume, not blame). SKIP
owners classified as Renewals Administration (Tiered) — their
batch motion expects sparse fields, and hygiene language
doesn't apply to that motion.

For each owner include:
- Owner name with classification from the owner classification
  rules (Title, UserRole, Classification line)
- Open deal count in scope
- Per-owner completeness %
- Top 1-2 fields most often missing for this owner
- A tight fix list, one line per record needing attention.

Fix-line brevity rules — target ~12 words or fewer per fix:
- Drop articles ("Add NextStep" not "Add a NextStep")
- Use "+" instead of "and" when combining actions
- Abbreviate dates ("before 6/30 close" not "before the
  June 30 close date")
- Use field names as nouns ("Add dated NextStep" not "Add
  a dated next step entry")

Good: "Add dated NextStep + log latest touch before 6/30 close."
Bad:  "Log the latest customer touch and add a dated procurement
       next step before keeping the June 30 close date."

Brevity matters — when one report contains 100+ fixes across
10 owners, every extra word costs the reader time.

### Deduplication rule

When multiple opportunities in an owner's book would produce
the IDENTICAL fix-line text (e.g., two deals named "ESC 2025"
both needing "Add dated NextStep + log latest touch"), do NOT
print the same line twice. Instead apply one of these patterns:

- **Disambiguate by record name or Opp Id**: append the Account
  name or short Opp Id suffix in parentheses so each line is
  uniquely actionable.
  Example: "Add dated NextStep + log latest touch (ESC 2025 —
  Acme, OPP …pMktH)" and "Add dated NextStep + log latest touch
  (ESC 2025 — Globex, OPP …f2mFS)".

- **Aggregate when ≥3 records share the same fix**: collapse
  to a single count line.
  Example: "Add dated NextStep + log latest touch on 12 ESC
  2025 records (Opp Ids on request)."

The user's signal is that they have N distinct things to fix,
not that the same fix line is worth repeating. Duplicated lines
reduce the trustworthiness of the entire fix list.

NEVER use person-judgment language. "These 47 records need
NextStep" is correct. "Owner X has poor hygiene" is forbidden.

#### Sales Ops Cleanup
**Audience:** Sales Operations team
**What goes here:** Systemic issues that need a bulk fix or
process change, not 100 individual rep actions. Surface the
records EXCLUDED in step 2 plus any other systemic patterns
that warrant ops-level cleanup.

Include:
- Administrative records grouped by pattern:
  - Decommission / Debooking / Rebooking entries
  - Negative-amount opportunities
  - CloseDate more than 365 days past
- For each pattern: total count, total dollar value, top 5
  owners affected
- Other systemic gaps worth flagging (e.g., "62 historical
  Closed Lost from 2024 missing Primary_Competitor_Formula__c
  — historical backfill, not a per-rep task")

Frame recommendations as ops actions: "Batch close as
not-active pipeline" or "One-time backfill via data load" —
not individual rep work items.

#### Leadership Visibility
**Audience:** Sales Leadership (VP, CRO, Directors)
**What goes here:** Only the hygiene signals that warrant
executive awareness. Use sparingly — leadership shouldn't be
reading per-owner detail.

Surface only when meaningful:
- Org-wide gap to 95% target (always — even when small)
- Big-dollar exposure (e.g., "$4.2M in open deals missing
  NextStep — forecast accuracy at risk")
- Concentration callouts (e.g., "70% of hygiene gaps
  concentrated on Enterprise-segment deals; CSM book is
  cleaner than Net New Sales")
- Forecast-impact framing (always tie hygiene gaps to the
  business consequence)

If hygiene is broadly healthy, this subsection can be a single
sentence: "Org-wide hygiene at X% — no leadership action
needed this week."

#### Process / Enablement Signals
**Audience:** Sales Enablement / L&D + Sales Ops process owners
**What goes here:** Patterns that suggest a training or workflow
gap, not a person problem. NEVER name individuals.

GOVERNANCE: Aggregate only — by owner classification, segment,
product, region, stage. Patterns about specific people are
out of scope.

Include observations like:
- "Renewals-admin-owned deals consistently miss CloseDate
  updates — workflow review needed."
- "Late-stage deals consistently missing
  Primary_Competitor_Formula__c — qualification training gap."
- "Strategic Account Management owners have 30% lower
  NextStep population than Net New Sales — process audit
  recommended."
- "Glyphic ghost-activity rate is [P]% — [M] of [N] Glyphic-
  engaged customer accounts have no corresponding Salesforce
  activity logs on their open opportunities. Suggests a CRM
  logging discipline gap. Recommend Salesforce reflow from
  Glyphic, an enablement reminder on activity logging, or
  both. Aggregate pattern only — never name individuals."

For each: pattern observation, supporting numbers, recommended
enablement or process action.

### Recommended focus area
One single focus area for the week, with rationale and the
specific records or owners involved.

## Canonical record-link renderer — RUN VERBATIM in code interpreter

Every per-owner fix list and every deal-level hygiene-gap table MUST
be rendered with `render_record_table(...)` in the code interpreter —
NOT assembled by hand. Hand-assembly is how the mandatory clickable-
link rule gets dropped. The helper emits the finished markdown links,
so when you paste its output verbatim there is nothing left to forget.

Pass each record column as an `(id, name)` tuple: Opportunity as the
`opp` column, Account as `account`, Owner as `owner`. Plain scalar
columns (the gap type, field name, count) pass through unchanged.
Never write a deal, account, or owner name as plain text in any list
or table. (Owner names in per-owner fix lists are factual hygiene data,
not performance judgments — render them as links per the per-rep
naming policy, never with judgmental language.)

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

## Output format requirements
- Markdown formatting throughout
- Every record reference cites the Opportunity Id
- NO individual rep performance language. "These 47 records
  need NextStep" is correct. "Owner X has poor hygiene" is
  forbidden. Frame as fixes-needed, not person-judgments.
- Total length under ~2,000 words for org-wide reports.
  Per-owner reports can be shorter.

## Required charts — MUST render as PNGs

Per the visual output rules in main instructions, this skill
MUST render charts as PNG images in the code interpreter and
embed them inline. Use any image library available (matplotlib,
plotly, PIL/Pillow, seaborn — all fine). ASCII bars (using `█`,
`=`, or any text characters to approximate a chart) are NOT
acceptable. Unicode block art is NOT acceptable. If you find
yourself typing `█` characters in a row, stop — open the code
interpreter and render an actual PNG.

Do not surface a "matplotlib not installed" disclaimer if the
chart renders successfully with another library — the reader
only cares that a PNG appeared.

Required for every run of this skill:

1. **Field Completeness** — bar chart, one bar per required
   field, showing % populated. Draw a horizontal reference
   line at 95% (the target). Title:
   "Field Completeness vs 95% Target — [scope description]".
   Place this chart directly under the "Field completeness"
   output section.

For per-owner scope, ALSO produce:

2. **Issues by Type** — bar chart showing the count of each
   hygiene rule violated within this owner's book (one bar
   per rule). Title:
   "Hygiene Issues by Type — [Owner Name]".

For org-wide scope, ALSO produce:

3. **Owner Hygiene** — bar chart of the top 10 owners by
   violation count. Title:
   "Top 10 Owners by Hygiene Violation Count".

Each chart must be followed by a one-sentence interpretation.

If a chart cannot be rendered, say so explicitly:
"Could not render [chart name] — [reason]." Do not silently
omit. Do not fall back to text-based bar art.

## Notes
- For first version, this report runs at org-wide or
  per-owner scope. Per-manager (team) scope requires a User
  hierarchy lookup and is deferred to v1.1.
- Future: deliver per-owner action lists as targeted Slack
  or email notifications instead of inline report text.
  For now, the chat output is the deliverable.