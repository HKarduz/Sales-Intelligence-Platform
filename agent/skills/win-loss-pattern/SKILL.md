---
name: win-loss-pattern
description: Use when the user asks about closed-deal patterns — why deals won or lost, monthly trends, loss reasons, or competitive outcomes. Triggers include "win/loss analysis," "why are we losing deals," "monthly closed report," "loss reason trends," or "win patterns."
---

# Win/Loss Pattern Analysis Skill


## Trigger description (for ChatGPT Skill setup)
Generates a monthly aggregate analysis of recently closed
opportunities (won and lost) surfacing patterns by loss reason,
competitor, product line, segment, industry, owner classification,
and stage at close. Triggered by requests like "win/loss analysis,"
"why are we losing deals," "monthly closed report," "loss reason
trends," or "win patterns."

## Purpose
Monthly aggregate analysis of recently closed deals for sales
leadership coaching and strategy. Surface patterns in why deals
won or lost across the dimensions Advantive tracks. Refine
ongoing scoring rubric and battle card recommendations over time.

## Audience
VP of Sales, CRO, sales directors. Coaching and strategy
audience — NEVER individual rep performance evaluation.

## When to invoke
- Monthly scheduled (recommended: first Monday of the month
  covering the prior month).
- On-demand for ad-hoc analysis.

## Scope
1. Pull opportunities CLOSED (StageName "Closed Won" or
   "Closed Lost") in the requested window (default last 30
   days if not specified).

2. EXCLUDE administrative records per the standard exclusion
   rules in the main instructions:
   - Negative Amount records
   - Opportunity names containing "Decommission/Debooking/
     Rebooking/Amendment - administrative"
   - CloseDate more than 365 days past
   Report the excluded count and dollar value at the top.

3. Apply USD conversion for amounts where possible. For mixed
   currencies, follow the currency handling rules.

## Salesforce fields to use
On Opportunity:
- Id, Name, AccountId, OwnerId, StageName, Amount, CloseDate,
  CurrencyIsoCode, CreatedDate
- Loss_Reason_Category__c, Loss_Reason__c, Loss_Reason_Details__c
- Lost_to_Competitor__c (relationship to Account — pull the
  related Account.Name for the competitor name)
- Product_Brands__c

On Account (via Opportunity.Account):
- Name, Industry, CX_CSM_Segment__c

On OpportunityHistory (for stage-at-close analysis):
- OpportunityId, StageName, CreatedDate
- Query the latest pre-close StageName for each Closed deal

## Output mode — REQUIRED

Produce the full report INLINE in the chat response. Do NOT
write the analysis to a .docx, .pdf, or any external file.
The chat output IS the deliverable. Charts should render
inline as PNGs using the code interpreter, embedded in the
response — not attached as separate files.

If a deliverable document is explicitly requested by the user
later in the conversation, that's a different request — but
the default for this skill is inline output only.

## Canonical formatter — RUN VERBATIM in code interpreter

Every record reference (Opportunity, Account, Owner, Glyphic call)
and every purely-tabular section below MUST be produced by the
canonical Python formatter, NOT assembled by hand. Hand-assembly is
how the mandatory clickable-link rule gets dropped. The link helpers
emit finished markdown links, so when you paste the returned strings
verbatim there is nothing left to forget.

**MANDATORY execution order:**

1. Pull the Closed Won / Closed Lost records for the window (fields
   listed under "Salesforce fields to use") into a list of dicts with
   these keys: `Id, Name, AccountId, Account_Name, OwnerId,
   Owner_Name, Owner_Title, Owner_UserRole, StageName, Amount,
   CurrencyIsoCode, CloseDate, CreatedDate, Loss_Reason,
   Loss_Reason_Category, Lost_to_Competitor_Name, Product_Brands,
   Industry, CX_CSM_Segment, Type, PreCloseStage`.
2. Run `build_winloss_tables(records, today, window_label, dimension)`
   in the code interpreter.
3. Insert the returned strings VERBATIM into the matching sections
   below. Do NOT regenerate any table or record reference by hand.
4. Any record you mention in narrative prose (executive summary,
   qualitative loss context, coaching insights) MUST be rendered with
   `_opp_link()` / `_account_link()` / `_user_link()` / `_glyphic_link()`
   — never as a plain name or bare Id.

Returned-key → section map:
`scope_line` → scope disclosure · `volume` → Win/Loss volume ·
`loss_buckets` → Loss reasons headline · `lost_without_competitor_kpi`
→ Lost-without-competitor KPI · `competitor_breakdown` → Competitor
losses · `segment_table` / `industry_table` → Segment and industry
patterns · `owner_classification_table` → Owner classification
patterns · `stage_at_close_table` → Stage-at-close · `sales_cycle_new_business`
/ `sales_cycle_existing_business` → Sales Cycle Length ·
`top5_loss_headers` + `top5_note` → header lines for Qualitative loss
context (you author the Glyphic narrative under each header).

The link helpers below are canonical and copied character-for-character
from `advantive-one-positioning/SKILL.md`. If the Salesforce URL pattern
ever changes, change it in that canonical skill and propagate here.

```python
from datetime import date, datetime
from collections import defaultdict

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

SUBSTANTIVE = {
    "competition", "value", "product", "budget / business decline",
    "execution", "timing", "account engagement gaps",
    "org / stakeholder change", "m&a / consolidation",
    "implementation challenges", "not-competitive",
    "partner / services breakdown", "usability / experience",
    "deployment / compliance fit", "price / terms",
    "missing key capabilities", "roi not realized", "reliability / quality",
}
ADMINISTRATIVE = {
    "invalid/duplicate", "inactive / data hygiene", "business changes",
    "multi-site parent", "contract migration", "admin / billing errors",
}
ADMIN_SUBSTRINGS = ("invalid", "duplicate", "data hygiene", "business change",
                    "multi-site", "contract migration", "billing")

def classify_loss_bucket(loss_reason):
    if not loss_reason:
        return "Other"
    r = loss_reason.strip().lower()
    if r in SUBSTANTIVE:
        return "Substantive"
    if r in ADMINISTRATIVE:
        return "Administrative"
    if any(s in r for s in ADMIN_SUBSTRINGS):
        return "Administrative"
    return "Other"

def classify_owner(title, role):
    """Compact reproduction of the 8-rule owner classification in
    instructions.md (first match wins). Deterministic so the win/loss
    owner-classification table is stable run to run."""
    t = (title or "").lower()
    u = (role or "").lower()
    blob = t + " | " + u
    if "account executive" in blob:
        return "Net New Sales"
    if "strategic account manager" in blob:
        return "Strategic Account Management"
    if "account manager" in blob:
        return "Account Management"
    if "renewals specialist" in u:
        return "Renewals Administration (Tiered)"
    if "customer success manager" in blob or "customer success" in t:
        return "Customer Success Management"
    leadership_kw = ("vp sales", "vice president of sales", "rvp sales",
                     "regional vp", "senior director of sales",
                     "director of sales", "head of sales",
                     "chief revenue officer")
    if any(k in blob for k in leadership_kw):
        return "Sales Leadership"
    backoffice = ("business analyst", "staff accountant", "odt", "data migration")
    leader_generic = ("vp", "vice president", "director", "senior director", "head of")
    nonsales_fn = ("operations", "finance", "marketing", "hr", "engineering",
                   "product", "it", "legal", "compliance")
    if any(b in blob for b in backoffice):
        return "Leadership / Operations / Default"
    if any(k in blob for k in leader_generic) and any(f in blob for f in nonsales_fn):
        return "Leadership / Operations / Default"
    return "Unknown / Fallback"

def _is_usd(r):
    return (r.get("CurrencyIsoCode") or "USD").upper() == "USD"

def _amt(r):
    try:
        return float(r.get("Amount") or 0)
    except (TypeError, ValueError):
        return 0.0

def _usd_sum(rows):
    return sum(_amt(r) for r in rows if _is_usd(r))

def _money(x):
    if x >= 1_000_000:
        return f"${x/1_000_000:.2f}M"
    if x >= 1_000:
        return f"${x/1_000:.1f}K"
    return f"${x:,.0f}"

def _parse_date(s):
    if not s:
        return None
    if isinstance(s, date):
        return s
    try:
        return datetime.strptime(str(s)[:10], "%Y-%m-%d").date()
    except ValueError:
        return None

def _win_rate(won, sub_lost):
    denom = won + sub_lost
    return (won / denom * 100) if denom else 0.0

def build_winloss_tables(records, today=None, window_label="last 30 days",
                         dimension="product"):
    today = today or date.today()
    out = {}

    won = [r for r in records if (r.get("StageName") == "Closed Won")]
    lost = [r for r in records if (r.get("StageName") == "Closed Lost")]
    for r in lost:
        r["_bucket"] = classify_loss_bucket(r.get("Loss_Reason"))
    sub_lost = [r for r in lost if r["_bucket"] == "Substantive"]
    admin_lost = [r for r in lost if r["_bucket"] == "Administrative"]
    other_lost = [r for r in lost if r["_bucket"] == "Other"]

    won_usd = _usd_sum(won); lost_usd = _usd_sum(lost)
    won_nonusd = sum(1 for r in won if not _is_usd(r))
    lost_nonusd = sum(1 for r in lost if not _is_usd(r))
    sub_rate = _win_rate(len(won), len(sub_lost))
    allin_rate = _win_rate(len(won), len(lost))
    out["volume"] = (
        f"Closed Won: {len(won)} deals, {_money(won_usd)} USD"
        f" ({won_nonusd} non-USD)\n"
        f"Closed Lost: {len(lost)} deals, {_money(lost_usd)} USD"
        f" ({lost_nonusd} non-USD)\n"
        f"Substantive win rate: {sub_rate:.0f}% "
        f"(all-in: {allin_rate:.0f}% including administrative closures)"
    )

    out["loss_buckets"] = (
        f"- Substantive losses: {len(sub_lost)} deals, {_money(_usd_sum(sub_lost))} USD\n"
        f"- Administrative losses: {len(admin_lost)} deals, {_money(_usd_sum(admin_lost))} USD\n"
        f"- Other / Unclassified: {len(other_lost)} deals, {_money(_usd_sum(other_lost))} USD\n\n"
        "Headline win rate and competitive analysis are computed from the "
        "Substantive bucket only. Administrative records route to the CRM "
        "Hygiene workflow and are not real competitive defeats."
    )

    captured = sum(1 for r in lost if r.get("Lost_to_Competitor_Name"))
    m = len(lost)
    p = (captured / m * 100) if m else 0.0
    kpi = (f"**Lost without competitor captured:** {captured} of {m} Closed "
           f"Lost deals in the window have `Lost_to_Competitor__c` populated. "
           f"That's {p:.0f}% — competitive intel is invisible on {100-p:.0f}% "
           f"of losses.")
    if p < 25:
        kpi += ("\n\nImplication: this capture rate means we cannot reliably "
                "identify competitor trends and battle-card prioritization is "
                "flying blind. Recommend making competitor capture mandatory "
                "at Closed Lost in Salesforce.")
    out["lost_without_competitor_kpi"] = kpi

    if p < 25:
        out["competitor_breakdown"] = (
            f"Competitor pattern analysis suppressed: capture rate ({p:.0f}%) "
            "is too low to produce a representative ranking. Surface again once "
            "`Lost_to_Competitor__c` population reaches at least 25% of Closed "
            "Lost in the window.")
    else:
        by_comp = defaultdict(lambda: [0, 0.0])
        for r in lost:
            c = r.get("Lost_to_Competitor_Name")
            if c:
                by_comp[c][0] += 1
                if _is_usd(r):
                    by_comp[c][1] += _amt(r)
        rows = sorted(by_comp.items(), key=lambda kv: kv[1][0], reverse=True)[:5]
        body = "| Competitor | Loss count | Lost USD |\n|---|---|---|\n"
        for c, (cnt, usd) in rows:
            body += f"| {c} | {cnt} | {_money(usd)} |\n"
        out["competitor_breakdown"] = body.rstrip()

    def _dim_table(key, label):
        agg = defaultdict(lambda: {"won": 0, "lost": 0, "lost_usd": 0.0})
        for r in won:
            agg[r.get(key) or "(blank)"]["won"] += 1
        for r in lost:
            a = agg[r.get(key) or "(blank)"]
            a["lost"] += 1
            if _is_usd(r):
                a["lost_usd"] += _amt(r)
        hdr = f"| {label} | Won | Lost | Win rate | Lost USD |\n|---|---|---|---|---|\n"
        body = ""
        for name, a in sorted(agg.items(), key=lambda kv: kv[1]["lost"], reverse=True):
            wr = _win_rate(a["won"], a["lost"])
            body += f"| {name} | {a['won']} | {a['lost']} | {wr:.0f}% | {_money(a['lost_usd'])} |\n"
        return (hdr + body).rstrip()

    out["segment_table"] = _dim_table("CX_CSM_Segment", "Segment")
    out["industry_table"] = _dim_table("Industry", "Industry")

    cls = defaultdict(lambda: {"won": 0, "lost": 0, "won_usd": 0.0, "lost_usd": 0.0})
    for r in records:
        if r.get("StageName") not in ("Closed Won", "Closed Lost"):
            continue
        c = classify_owner(r.get("Owner_Title"), r.get("Owner_UserRole"))
        a = cls[c]
        if r.get("StageName") == "Closed Won":
            a["won"] += 1
            if _is_usd(r): a["won_usd"] += _amt(r)
        else:
            a["lost"] += 1
            if _is_usd(r): a["lost_usd"] += _amt(r)
    hdr = "| Classification | Won | Lost | Win rate | USD won | USD lost |\n|---|---|---|---|---|---|\n"
    body = ""
    for c, a in sorted(cls.items(), key=lambda kv: kv[1]["lost"], reverse=True):
        wr = _win_rate(a["won"], a["lost"])
        body += f"| {c} | {a['won']} | {a['lost']} | {wr:.0f}% | {_money(a['won_usd'])} | {_money(a['lost_usd'])} |\n"
    out["owner_classification_table"] = (hdr + body).rstrip()

    stage_dist = defaultdict(int)
    for r in lost:
        stage_dist[r.get("PreCloseStage") or "(unknown)"] += 1
    total_lost = len(lost) or 1
    hdr = "| Pre-Close Stage | Count | % of all losses |\n|---|---|---|\n"
    body = ""
    for s, cnt in sorted(stage_dist.items(), key=lambda kv: kv[1], reverse=True):
        body += f"| {s} | {cnt} | {cnt/total_lost*100:.0f}% |\n"
    out["stage_at_close_table"] = (hdr + body).rstrip()

    def _cycle_block(type_name):
        pool = [r for r in (won + sub_lost) if (r.get("Type") == type_name)]
        def days(r):
            c = _parse_date(r.get("CreatedDate")); cl = _parse_date(r.get("CloseDate"))
            if not c or not cl:
                return None
            d = (cl - c).days
            return d if 0 <= d <= 730 else None
        def avg(rows):
            vals = [days(r) for r in rows]; vals = [v for v in vals if v is not None]
            return (sum(vals)/len(vals), len(vals)) if vals else (0, 0)
        def med(rows):
            vals = sorted(v for v in (days(r) for r in rows) if v is not None)
            if not vals: return (0, 0)
            n = len(vals); mid = n//2
            mv = vals[mid] if n % 2 else (vals[mid-1]+vals[mid])/2
            return (mv, n)
        won_t = [r for r in pool if r.get("StageName") == "Closed Won"]
        lost_t = [r for r in pool if r.get("StageName") == "Closed Lost"]
        a_all, n_all = avg(pool); m_all, _ = med(pool)
        a_won, n_won = avg(won_t); a_lost, n_lost = avg(lost_t)
        return (
            "| Metric | Days | Deals |\n|---|---|---|\n"
            f"| Average — all closed (Won + Substantive Lost) | {a_all:.0f} | {n_all} |\n"
            f"| Median — all closed | {m_all:.0f} | {n_all} |\n"
            f"| Average — Closed Won only | {a_won:.0f} | {n_won} |\n"
            f"| Average — Substantive Closed Lost only | {a_lost:.0f} | {n_lost} |"
        )
    out["sales_cycle_new_business"] = _cycle_block("New Business")
    out["sales_cycle_existing_business"] = _cycle_block("Existing Business")

    top5 = sorted([r for r in sub_lost if _is_usd(r)], key=_amt, reverse=True)[:5]
    headers = []
    for r in top5:
        acc = _account_link(r.get("AccountId"), r.get("Account_Name"))
        opp = _opp_link(r.get("Id"), r.get("Name"))
        headers.append(
            f"> **{acc}** — {opp}\n"
            f"> Lost USD: {_money(_amt(r))} | Loss_Reason__c: "
            f"{r.get('Loss_Reason') or '(blank)'}"
        )
    out["top5_loss_headers"] = headers
    out["top5_note"] = (
        f"Top {len(top5)} substantive losses by USD"
        + ("" if len(sub_lost) >= 5
           else f" (substantive bucket is small this period — only {len(sub_lost)} records total)")
    )

    out["scope_line"] = (
        f"Scoped to opportunities closed in {window_label}. "
        f"In scope: {len(won)} Closed Won + {len(lost)} Closed Lost "
        f"({len(sub_lost)} substantive, {len(admin_lost)} administrative, "
        f"{len(other_lost)} other)."
    )
    return out
```

## Output structure (REQUIRED — produce ALL sections below in order)

You MUST produce every section listed below. Do not skip sections
due to length concerns. If hitting a length limit, write each
section briefly but produce ALL sections — completeness beats
depth on this report. The reader expects every dimension every
month.

### Executive summary
3-5 sentences. Total closes in period (N won + M lost), USD
subtotal where summable, win rate %, top 1-2 patterns worth
leadership attention, single recommended action.

### Win/Loss volume
- Closed Won: count + USD subtotal + count of non-USD deals
- Closed Lost: count + USD subtotal + count of non-USD deals
- Win rate (count and dollar-weighted)
- Excluded administrative count + dollar value

### Loss reasons — categorized (REQUIRED)

REQUIRED query: SOQL GROUP BY Loss_Reason_Category__c with
COUNT(Id) and SUM(Amount where USD) across all Closed Lost in
the period.

Then drill into each category by Loss_Reason__c for specific
reasons.

**MANDATORY: split losses into Substantive vs Administrative
before computing any win rate, percentage, or trend.**

Verification of this org's data (June 2026) confirmed that
recent Closed Lost is dominated by administrative loss reasons
(Invalid/Duplicate, Inactive/Data Hygiene, Business Changes).
These are CRM cleanup artifacts, not competitive losses.
Including them in the headline win/loss analysis dilutes the
signal — leadership sees "we lost 252 deals" when the
substantive figure is closer to 60.

Categorize each Closed Lost into one of three buckets BEFORE
producing any rates or rankings:

| Bucket | Loss_Reason__c values |
|---|---|
| **Substantive** | Competition, Value, Product, Budget / Business Decline, Execution, Timing, Account Engagement Gaps, Org / Stakeholder Change, M&A / Consolidation, Implementation Challenges, Not-Competitive, Partner / Services Breakdown, Usability / Experience, Deployment / Compliance Fit, Price / Terms, Missing Key Capabilities, ROI Not Realized, Reliability / Quality |
| **Administrative** | Invalid/Duplicate, Inactive / Data Hygiene, Business Changes, Multi-Site Parent, Contract Migration, Admin / Billing Errors |
| **Other / Unclassified** | Anything else, including blank |

Match by exact category name where possible. Fall back to
case-insensitive substring match if needed (e.g., "Invalid" or
"Duplicate" → Administrative).

Verified June 2026 against actual loss-reason distribution in
Advantive's Salesforce. If new Loss_Reason__c picklist values
are added later, classify by intent: does this loss reason
indicate a real commercial defeat (Substantive), a CRM cleanup
artifact (Administrative), or genuinely "we don't know" (Other)?
When in doubt, route to Other rather than miscategorizing.

### Output for this section (REQUIRED order):

1. **Headline volumes by bucket** (always show first):
   - Substantive losses: [N] deals, $[X] USD (where summable)
   - Administrative losses: [N] deals, $[X] USD
   - Other / Unclassified: [N] deals, $[X] USD
   - One-line interpretation:
     "Headline win rate and competitive analysis below are
     computed from the Substantive bucket only. Administrative
     records are routed to CRM Hygiene workflow and are not
     real competitive defeats."

2. **Top 3 substantive loss categories** with count, USD value
   (where summable), and the top 2-3 specific Loss_Reason__c
   values within each.

3. **Remaining substantive categories** listed briefly with
   counts only.

4. **Administrative summary line** — single line aggregating
   the administrative bucket:
   "Administrative losses: [N] records, $[X] USD. These are
   CRM cleanup candidates, not competitive losses — see CRM
   Hygiene workflow for cleanup routing."
   Do NOT list each administrative loss reason; this is a
   cleanup signal, not a coaching signal.

5. **Blank-rate disclosure** — if Loss_Reason_Category__c is
   blank on any Closed Lost, report that as its own line under
   Other / Unclassified.

6. **Required chart**: Loss Reason Category distribution bar
   chart, color-coded by bucket (substantive = blue,
   administrative = neutral gray, other = amber). Title:
   "Loss Reasons by Bucket — [time window]".

### Win rate computation rule

When computing win rate anywhere in this report:
- Numerator: Closed Won count (or USD)
- Denominator: Closed Won + **Substantive** Closed Lost
  (NOT all Closed Lost — administrative losses are excluded)

Surface the substantive win rate as the headline. Optionally
surface the all-in win rate (including administrative losses)
in parentheses for transparency, but label it clearly:
"Substantive win rate: 62% (all-in: 76% including
administrative closures)."

This section is NOT skippable.

### Qualitative loss context from Glyphic (REQUIRED for top losses)

For the top 5 **substantive** closed-lost opportunities by USD
value in the analyzed window, enrich the loss analysis with
qualitative context from Glyphic call history.

**Filter first, then pick:** apply the substantive vs
administrative classification from the Loss Reasons section
BEFORE ranking by USD. Administrative records (Invalid/Duplicate,
Inactive / Data Hygiene, Business Changes, Multi-Site Parent,
Contract Migration, Admin / Billing Errors) MUST be excluded
from the top-5 list. The top 5 should be the five largest USD
losses among substantive losses ONLY.

If the substantive bucket has fewer than 5 records in the
window, surface as many as exist (could be 1-4) and note the
bucket size: "Top 3 substantive losses by USD (substantive
bucket is small this period — only 4 records total)."

This matters because including administrative records in the
top 5 leads to qualitative loss analysis being done on records
that aren't real losses, which dilutes the signal and forces
the agent to caveat every entry.

For each of these top 5 losses:

1. Identify the Account associated with the lost opportunity.

2. Pull Glyphic calls related to that account:
   - First try: filter Glyphic Get Calls by crm_deal_id =
     the lost opportunity's Salesforce Id.
   - If no calls return, fall back to: filter by
     participant_email using the account's contact emails
     (pull from OpportunityContactRole).
   - Limit to the 5 most recent calls before CloseDate.

3. For each retrieved call, extract from Glyphic insights:
   - Narrative summary (1-2 sentences)
   - Pain points raised (identify_pain, proficient_pain_points)
   - Risk signals Glyphic flagged (proficient_risks)
   - Sentiment trajectory across calls (improving / flat /
     declining)
   - Any MEDDPICC champion / decision-maker status changes
   - Action items that were assigned but never resolved

4. Synthesize a 2-3 sentence "actual reason we lost" narrative
   per opportunity, grounded in the Glyphic INSIGHTS data
   (parsed summaries, sentiment, pain points, MEDDPICC, etc.).
   This goes ALONGSIDE the structured Loss_Reason__c, not as
   a replacement.

4b. Transcript-derived synthesis (NEW — Phase 3 enrichment, additive):

    For the SAME top 5 losses ONLY (do not extend transcript
    reading beyond the top 5 cap — transcripts are expensive
    to consume), attempt to pull the full TRANSCRIPT for each
    retrieved call where the Glyphic connector exposes one
    (Get Call typically returns a transcript field).

    For each loss where at least one transcript is retrievable,
    READ the transcripts in full and then produce:

    a) A 2-3 sentence SYNTHESIS of the "actual reason we lost"
       drawn from the transcript content. This sits ALONGSIDE
       the insights-based narrative from step 4, not as a
       replacement. Together they give the reader two views
       of the loss — Glyphic's parser view and the agent's
       transcript-reading view. Hard cap: 60 words.

    b) Optionally include ONE short attributed verbatim quote
       (under 20 words) when a customer-side principal framed
       why they didn't buy in words paraphrasing would lose.
       Example: "Their VP Operations said directly: 'we just
       couldn't get comfortable with the deployment timeline.'"
       Use sparingly — most losses get 0-1 quotes.

    c) TWO discrepancy checks — REQUIRED. Always produce both
       lines in the output, either with a substantive callout
       or with an explicit alignment affirmation. Silence on
       either check is not acceptable; silence reads as "we
       didn't run the check," which is worse than honest
       alignment.

       Check 1 — Transcript vs Salesforce Loss_Reason__c:
       The structured Loss_Reason__c was entered by the rep
       at close. Does it match what the transcript actually
       shows the customer cared about?
       Example substantive callout:
       "Salesforce records this as Product loss. The transcript
       shows the actual blocker was implementation timeline —
       customer was satisfied with the product but couldn't
       commit to the 9-month deploy schedule."
       Example alignment affirmation (when no discrepancy):
       "Aligned — transcript supports the recorded Salesforce
       Loss_Reason__c."
       This check is the highest-leverage output of the entire
       win/loss skill — it directly improves the loss reason
       data Sales Ops has to work with going forward.

       Check 2 — Transcript vs Glyphic's parsed insights:
       Glyphic's parser categorized sentiment, pain points,
       MEDDPICC fields automatically. Does the transcript
       show something the parser missed or miscategorized?
       Example substantive callout:
       "Glyphic categorized customer sentiment as flat. The
       transcript shows the champion turned increasingly
       resigned across the last three calls — the loss was
       likely sealed before close, not at close."
       Example alignment affirmation (when no discrepancy):
       "Aligned — transcript supports Glyphic's parsed
       insights on sentiment and pain points."

    d) Per-loss output cap: transcript synthesis 60 words +
       optional quote up to 20 words + two discrepancy lines
       up to 20 words each. Hard ceiling: 120 words for the
       full transcript-derived block per loss. Separate from
       the existing Glyphic-insights synthesis, which keeps
       its existing 2-3 sentence cap.

    FALLBACK (MANDATORY): If transcript access is not
    available in the connector environment, or no transcript
    is returned for a loss's calls, do NOT fabricate a
    synthesis from the insights data — that would duplicate
    step 4. Skip this enrichment entirely for that loss and
    surface in the output:
    "Transcript-derived read not available for this loss —
    falling back to insights-based narrative above."

    Phase 3 design rule: ADDITIVE over the existing
    insights-based step 4 narrative. The skill must produce
    the same output as before when transcripts are
    unavailable. No regression.

    GOVERNANCE: The synthesis layer is also a redaction
    layer. The agent reads sensitive transcript content but
    outputs only its synthesized judgment. Do NOT include
    raw transcript excerpts containing PII, account-internal
    names not already in Salesforce, or specific dollar
    figures the customer mentioned in a non-public context.
    When in doubt, paraphrase. The exception is the one
    short quote in step (b) — verbatim is allowed only when
    the speaker role is identifiable and the quote does not
    contain proprietary information.

### Output structure for this section

For each of the top 5 losses, format as:

> **[Account name link]** — [Opp name link]
> Lost USD: $[amount] | Loss_Reason__c: [category from
> Salesforce]
> **Qualitative reason from Glyphic ([N] calls reviewed):**
> [2-3 sentence narrative summary of why we lost, grounded
> in extracted Glyphic insights]
> Key call insight: [most striking finding from Glyphic data]
> Glyphic calls cited: [call_id_1, call_id_2, ...]
>
> **Transcript-derived read ([M] calls read with transcript):**
> [2-3 sentence synthesis of the actual reason we lost, drawn
> from reading the transcripts. Max 60 words. Synthesized
> judgment, not transcript text.]
> Notable quote (when one earns its keep): [under 20 words,
> attributed to a role — e.g., "Their VP Ops said: '...'".
> Omit this line entirely if no quote is warranted.]
> Discrepancy with Salesforce Loss_Reason__c: [either a
> one-sentence substantive callout, OR "Aligned — transcript
> supports the recorded Salesforce Loss_Reason__c."]
> Discrepancy with Glyphic's parsed insights: [either a
> one-sentence substantive callout, OR "Aligned — transcript
> supports Glyphic's parsed insights on sentiment and pain
> points."]

If transcripts are not retrievable for a loss, omit the
entire transcript-derived block above and add a single line
in its place:
"Transcript-derived read not available — falling back to
insights-based narrative above."

If Glyphic has NO calls for an account, say so explicitly:
"No Glyphic conversation history available for this account.
Loss context limited to Salesforce structured data."

### Aggregate Glyphic-derived patterns

After the per-deal narratives, look for patterns across the
top 5:
- Recurring pain points mentioned across multiple lost deals
- Recurring competitor names mentioned in transcripts
  (even if Lost_to_Competitor__c is blank, Glyphic may capture
  the actual competitor)
- Sentiment patterns — did the customers raise concerns long
  before close, or did the loss come without warning?
- Stakeholder gaps — did we fail to engage Decision Makers
  consistently?

Surface 2-3 recurring patterns as aggregate findings.

### Rules

- This section is REQUIRED for monthly Win/Loss runs. Skip
  only if Glyphic call data is completely unavailable for ALL
  top 5 losses (rare; should not happen if Glyphic adoption
  is reasonable).
- Honesty: if Glyphic data is sparse or inconsistent, say so
  in the output. Don't fabricate conversation history.
- Apply the sentiment formatting rule (strip numeric prefixes,
  use plain English).
- This section is rep-facing AND leadership-facing — both
  audiences benefit from knowing the qualitative story behind
  the structured loss categories.

### Competitor losses (REQUIRED)

CRITICAL: Use the Lost_to_Competitor__c field, which is an
Account reference lookup populated with the actual competitor's
Account ID. Pull the related Account.Name to display the
competitor's name. Do NOT rely on Primary_Competitor_Formula__c
for closed deals — that field is largely blank in this org.

REQUIRED query: Aggregate Closed Lost grouped by
Lost_to_Competitor__c (join to Account.Name).

### Lost-without-competitor KPI (REQUIRED — surface FIRST)

Before any competitor breakdown, surface this single KPI as a
prominent leadership-visibility line:

"**Lost without competitor captured:** [N] of [M] Closed Lost
deals in the window have `Lost_to_Competitor__c` populated.
That's [P]% — meaning competitive intel is invisible on [100-P]%
of losses, and any competitor-pattern analysis below is based
only on the [P]% with data."

When the rate is below 25%, ALSO surface a leadership
implication line:
"Implication: this rate of capture means we cannot reliably
identify competitor trends, the substantive win rate is missing
its competitive context, and battle-card prioritization is
flying blind. Recommend making competitor capture mandatory at
Closed Lost in Salesforce."

Verified June 2026 baseline for this org: of 1,478 Closed Lost
deals in the last 90 days, ZERO have Lost_to_Competitor__c
populated. The all-time historical capture rate is also low
(roughly 133 records). This is currently a near-100% gap.

### Competitor breakdown (only meaningful when capture rate > 25%)

Output (only when Lost_to_Competitor__c capture is high enough
to be representative):

- Top 5 competitors by loss count (with count and USD where
  summable)
- Top 5 competitors by lost USD value
- For each surfaced competitor, note whether an approved battle
  card exists in agent knowledge files — flag gaps as "battle
  card content needed for: [Competitor]."

When capture rate is below 25%, do NOT produce a competitor
ranking — it would be misleading. Instead state:
"Competitor pattern analysis suppressed: capture rate ([P]%) is
too low to produce a representative ranking. Surface again once
Lost_to_Competitor__c population reaches at least 25% of Closed
Lost in the window."

This section is NOT skippable.

### Product line patterns
- Win rate and loss rate by Product_Brands__c (or equivalent)
- Identify product lines with highest loss rate
- Identify product lines with highest win rate
- Flag product lines that lose disproportionately to one
  competitor

### Segment and industry patterns (REQUIRED)

REQUIRED queries:
1. Win/Loss aggregated by CX_CSM_Segment__c — COUNT and
   SUM(Amount) for Won and Lost separately, per segment.
2. Win/Loss aggregated by Account.Industry — same shape.

Output:
- Per-segment table: Segment | Won count | Lost count | Win
  rate | Lost USD
- Per-industry table: Industry | Won count | Lost count | Win
  rate | Lost USD
- Flag any segment or industry with win rate materially above
  or below the org-wide average
- Identify the single highest-leverage segment for leadership
  focus this month

This section is NOT skippable.

### Owner classification patterns (REQUIRED)

REQUIRED: Classify the Owner of every Closed Won and Closed Lost
opportunity using the owner classification rules from your main
operating instructions (Net New Sales / Strategic Account
Management / Account Management / Customer Success Management /
Renewals Administration / Leadership Operations / Unknown).
Aggregate Win/Loss by classification.

Output:
- Table: Classification | Won count | Lost count | Win rate |
  USD won | USD lost
- Identify which owner motion has the highest and lowest win
  rate
- Note any classification responsible for a disproportionate
  share of losses or wins
- NEVER name individual reps in this section. Aggregate
  classification only. The brief explicitly forbids individual
  rep evaluation.

This section is NOT skippable.

### Stage-at-close analysis (REQUIRED — for Closed Lost)

REQUIRED query: Pull OpportunityHistory records for all Closed
Lost opportunities in the period. For each, find the StageName
that immediately preceded the change to Closed Lost.

Output:
- Distribution of Closed Lost by their pre-close stage
- Format: Pre-Close Stage | Count | % of all losses
- Interpretation in plain English:
  - High % out of Discovery / Qualification / Solution Design
    → qualification or early-stage problem
  - High % out of Proposal / Negotiation → competitive or
    commercial late-stage problem
- Identify the dominant loss-stage pattern and what it suggests

If OpportunityHistory queries are slow or partially fail, fall
back to the last-known StageName from the Opportunity record
itself and explicitly flag the limitation in the output.

This section is NOT skippable.

### Insights for coaching and strategy
3-5 takeaways, framed as patterns NOT blame:
- "X% of losses cited [Loss Reason] — consider [coaching topic]"
- "We lost N deals to [Competitor] worth $X — consider
  refreshing the [Competitor] battle card or adding objection
  responses"
- "Win rate in [Segment] is materially below other segments —
  worth a deeper look"

<!-- BEGIN: Sales Cycle Length (added 06/02/2026 — safe to delete this entire block + the corresponding chart entry to revert to prior behavior) -->

### Sales Cycle Length (REQUIRED — Type-split)

The time from Opportunity creation (CreatedDate) to close
(CloseDate), measured in days. Split by Opportunity Type
because new-business deals and renewals have fundamentally
different cycle dynamics:

- **New Business** deals represent a real sales motion:
  prospect → qualification → proposal → negotiation → close.
  This is the cycle leadership wants to shorten.
- **Existing Business** deals (renewals, expansions) are
  typically procurement / Order Management cycles, NOT sales
  cycles. Mixing them with new business would distort the
  picture and hide the real sales-motion signal.

Compute for every closed opportunity in scope (Closed Won
plus substantive Closed Lost only — exclude administrative
records using the same filter as elsewhere in this skill).
Drop any record where CreatedDate is null, CloseDate is null,
or the computed cycle length is negative or greater than 730
days (a 2-year cap that filters out data-quality outliers).

Group results by Type:

**New Business (Type = "New Business")**

| Metric | Days | Deals |
|---|---|---|
| Average — all closed (Won + Substantive Lost) | [X] | [N] |
| Median — all closed | [X] | [N] |
| Average — Closed Won only | [X] | [N] |
| Average — Substantive Closed Lost only | [X] | [N] |

**Existing Business / Renewal (Type = "Existing Business")**

| Metric | Days | Deals |
|---|---|---|
| Average — all closed (Won + Substantive Lost) | [X] | [N] |
| Median — all closed | [X] | [N] |
| Average — Closed Won only | [X] | [N] |
| Average — Substantive Closed Lost only | [X] | [N] |

Surface BOTH average AND median together — they tell
different stories. If the average is significantly higher
than the median, outlier long-cycle deals are skewing the
picture; the median is the more honest "typical deal" number.

Within each Type, compare wins vs losses:
- If losses close FASTER than wins → reps are disqualifying
  weak deals quickly. Healthy signal.
- If losses close SLOWER than wins → the org is spending
  time on deals that don't convert. Coaching signal: needs
  earlier disqualification.

By product line, **within New Business only** (top 5 by
closed-deal volume; skip renewals because their cycle isn't
a true sales cycle):

| Product | Avg cycle (days) | Won | Lost |
|---|---|---|---|
| [Product 1] | [X] | [N won] | [N lost] |
| [Product 2] | [X] | [N won] | [N lost] |
| ... | | | |

Leadership read (1-2 sentences): name the longest-cycle
and shortest-cycle product lines in New Business, plus any
pattern worth attention. Do NOT over-interpret the renewal
cycle data — that's an Order Management / procurement
metric, not a sales-motion metric.

KPI tracking:

Advantive's KPI target is a 20% reduction in average sales
cycle length. The KPI applies to **New Business** deals
(renewals follow a different operational cadence and
shouldn't be the target of a sales-cycle-reduction KPI).

To track progress over time:
- This run's New Business average ([X] days) becomes the
  reference point if no baseline has been documented
  elsewhere.
- Re-run this skill monthly and compare against the prior
  run's New Business average.
- A sustained reduction of 20% means future runs should
  show a New Business average of approximately [X × 0.80]
  days or fewer.
- Cycle length reductions usually come from stronger
  qualification (saying no to weak deals earlier), tighter
  mutual close plans, faster procurement processing, and
  better commercial packaging (the Kawasaki-style insight
  from transcript reading).

If the current run shows a longer average than prior runs,
surface the increase as an observation worth investigating
— do not interpret a single-run uptick as a trend (one
quarter of large enterprise deals can move the average).

This section is REQUIRED in the output. It is structured
as a self-contained block — removing this entire block
(between the BEGIN and END markers) plus the corresponding
chart entry in the Required Charts section will safely
revert the skill to its prior behavior with no other
section affected.

<!-- END: Sales Cycle Length -->

### Feedback loops back to the agent (REQUIRED)

Based on the findings in this report, surface 2-4 explicit
suggestions for how future agent behavior should adjust over
time. Frame as "the data suggests" not as definitive rules.

- Scoring rubric: which patterns suggest tuning the deal health
  scoring rules? (Example: "Loss rate is high when
  LastActivityDate is null — consider weighting that signal
  more heavily in scoring.")
- Battle cards: which competitors are causing material losses?
  (Example: "We lost N deals worth $X to [Competitor Y] but no
  approved battle card exists — flag for Competitive Intel
  to draft one.")
- Pipeline review priorities: which segments or products should
  future weekly reviews emphasize? (Example: "Kiwiplan losses
  concentrated in Industry Z suggest the weekly review should
  surface Kiwiplan-Z deals as a separate category.")
- Owner-classification rules: any new title or role patterns
  worth adding to the classification rules?

This section turns the report into an ongoing learning loop,
not a one-time data dump.

### Feedback loops to the agent
Note any findings that should refine future agent behavior:
- Loss reason patterns that suggest scoring rubric tuning
- Competitor patterns that should update battle card priorities
- Product patterns that should adjust deal-health weights

## Output rules
- Markdown formatting
- Every claim cites Opp Ids when referencing specific deals
- Aggregate only — no individual rep callouts
- Length: - Length: aim for 2,500-3,500 words for a comprehensive monthly
  report. Produce ALL REQUIRED sections — completeness beats
  brevity. If exceeding 3,500 words, tighten section content
  but produce every section. Truncating sections to fit a tight
  word cap defeats the purpose of the report.
- Charts rendered inline per visual output rules

## Required charts — MUST render as PNGs

Per the visual output rules in main instructions, this skill
MUST render charts as PNG images in the code interpreter and
embed them inline. Use any image library available
(matplotlib, plotly, PIL/Pillow, seaborn — all fine). ASCII
bars (using `█`, `=`, `#`, `|`, or any text characters to
approximate a chart) are NOT acceptable. Unicode block art is
NOT acceptable. If you find yourself typing `#` characters in
a row, stop — open the code interpreter and render an actual
PNG.

Required for every run of this skill:

1. **Loss Reasons by Bucket** — bar chart of loss counts in
   each bucket (Substantive vs Administrative vs Other), with
   substantive categories broken out individually. Color-coded
   by bucket: substantive = blue, administrative = neutral
   gray, other = amber. Title: "Loss Reasons by Bucket —
   [time window]".

2. **Outcomes by [segment / product / competitor]** — stacked
   bar chart of Won vs Lost outcomes by the dimension the user
   requested. If unspecified, default to product line.

<!-- BEGIN: Sales Cycle Length chart (added 06/02/2026 — safe to delete with the Sales Cycle Length section above) -->

3. **Average Sales Cycle Length by Product Line (New Business only)** —
   bar chart of avg cycle length (days) by product line, top 5
   by closed-deal volume. Renewals excluded from this chart.
   Title: "Sales Cycle Length by Product Line — [time window]".
   Sort longest cycle first.

<!-- END: Sales Cycle Length chart -->

Each chart must be followed by a one-sentence interpretation.

If a chart cannot be rendered, say so explicitly: "Could not
render [chart name] — [reason]." Do not silently omit. Do
not fall back to text-based bar art.

## Notes
- Glyphic conversation-intelligence enhancement is future v2:
  it will add qualitative "why" insights from call transcripts.
  v1 lives in Salesforce structured data only.
- The Lost_to_Competitor__c field is more reliable than the
  open-deal Primary_Competitor_Formula__c — use it for
  competitor pattern analysis.
- Disqualified_Reason__c is separate from Loss_Reason__c —
  cover disqualified deals separately if they're a material
  share, otherwise focus on Closed Lost.