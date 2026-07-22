---
name: deal-desk-analysis
description: Use when the user asks about discount leakage, "money left on the table" from software or services discounts, payment-terms concessions (net 30 / 60 / 90), guardrail-break dollar values, deal-desk financial impact, "did the discount help us win," or any aggregate dollar-value analysis on bookings/discounts/concessions. Triggers include "discount leakage," "money left on the table," "software discount," "services discount," "payment terms breakdown," "net 60 deals," "guardrail dollar value," "deal desk analysis," "did the discount help win," "how much are we giving away," "concession analysis."
---

# Deal-Desk Analysis Task

## Purpose
Quantify the dollar impact of discounting and non-standard terms on
closed-won bookings, and surface where concessions are concentrated.

Six built-in analyses (all REQUIRED in every response unless the user
explicitly restricts scope):

1. **Native-currency totals** — leakage per currency, never silently
   combined.
2. **USD-equivalent combined total** — single cross-currency figure
   using a stated FX assumption, so the user has one number to anchor
   on.
3. **Benchmark ratio** — leakage as a percentage of total software
   bookings in the same scope, so the absolute number has context.
4. **Trailing 4-quarter trend** — same query for the previous 3
   quarters, so the user can see whether leakage is growing,
   shrinking, or flat.
5. **Distribution buckets** — deals grouped by discount band (or
   payment-terms tier when the question is about terms), so the user
   sees the long tail vs the fat middle.
6. **Manager-level concentration** — leakage rolled up by the deal
   owner's manager. NEVER name individual reps in this skill
   (coaching-not-evaluation).

Add a 7th analysis (**Concession Effectiveness Comparison**, Section 6
below) when the user's question is specifically about whether
discounting drives wins.

## Audience
- **Sales Leadership / VPs of Sales** — portfolio view, trend,
  where to invest manager attention.
- **Deal Desk / RevOps** — discount band distribution, concession
  effectiveness, payment-terms exposure.
- **Finance** — leakage totals for booking-quality reviews.
- **Sales Managers** — manager-rollup of concentration on their team
  (rep-level detail belongs in per-deal-health-scoring, not here).

## When to invoke
- On-demand when any of the trigger phrases appear.
- Recommended monthly before booking close.
- Useful before QBR for the "are we giving margin away" exec
  narrative.
- After major pricing changes to measure adoption.

## FX rates (REQUIRED for cross-currency aggregation)
This skill MUST report a single USD-equivalent combined total. Use
stated indicative FX rates — do NOT fetch from the web.

### Rate sourcing
1. **User-provided rates** — if the user includes FX rates in their
   message, use those exactly.
2. **Default indicative rates** — otherwise, use these:
   - 1 AUD = 0.66 USD
   - 1 NZD = 0.61 USD
   - 1 EUR = 1.08 USD
   - 1 GBP = 1.27 USD
   - 1 CAD = 0.73 USD

These defaults are deliberately stated, not live-fetched. Finance
should validate with month-end rates before treating any
USD-equivalent figure as booked.

### FX disclosure (REQUIRED in every response)
Place this disclosure line directly under the native-currency
breakdown table, verbatim, with the rates that were actually used:

"USD-equivalent figures use indicative FX rates: 1 AUD = 0.66 USD,
1 NZD = 0.61 USD, 1 EUR = 1.08 USD, 1 GBP = 1.27 USD, 1 CAD = 0.73 USD.
Finance should validate with month-end rates before treating as booked."

If the user provided their own rates, substitute those and update the
sentence to "USD-equivalent figures use FX rates provided in the
request: ..."

### Policy alignment
This skill applies FX conversion for portfolio-level aggregation only.
Per-deal reporting skills (e.g., `closed-deal-reality-check`) continue
to follow the strict no-FX policy — per-deal `Amount` is reported in
native currency only. The policies differ on purpose: per-deal numbers
are hard facts that converting would distort, while portfolio totals
need a single anchor number.

## SOQL queries — RUN VERBATIM

### Query 1: Discount leakage — current period
Default period: last fiscal quarter. Resolve to actual date range and
state it explicitly in the response.

SELECT Id, Name, CurrencyIsoCode, Total_eACV_SW_Clone__c,
       Preapproved_Discount_Percent__c, Product_Brand__c,
       OwnerId, Owner.Name, Owner.ManagerId, Owner.Manager.Name,
       CloseDate, Account.Name
FROM Opportunity
WHERE IsClosed = true
  AND IsWon = true
  AND CloseDate >= [QUARTER_START]
  AND CloseDate <= [QUARTER_END]
  AND Total_eACV_SW_Clone__c > 0
  AND Preapproved_Discount_Percent__c > 0
ORDER BY Total_eACV_SW_Clone__c DESC

CONNECTOR NOTE: if the result set exceeds the connector cap, split
the query by CurrencyIsoCode and re-aggregate in code.

For each row, estimated discount given:

estimated_discount = Total_eACV_SW_Clone__c × discount_pct / (100 − discount_pct)

Rationale: Total_eACV_SW_Clone__c is the after-discount booked value.
The formula back-calculates the discount given. (Sanity check: if
list = $100 and discount = 20%, sale = $80, formula returns
80 × 20/(100−20) = $20. Correct.)

### Query 2: Discount leakage — trailing 4 quarters (trend)
Run Query 1 once per quarter for the current quarter and the
previous 3 quarters. Report each quarter's USD-equivalent leakage and
the quarter-over-quarter delta.

### Query 3: Total software bookings in scope (benchmark denominator)
SELECT SUM(Total_eACV_SW_Clone__c) total_bookings, CurrencyIsoCode
FROM Opportunity
WHERE IsClosed = true
  AND IsWon = true
  AND CloseDate >= [QUARTER_START]
  AND CloseDate <= [QUARTER_END]
  AND Total_eACV_SW_Clone__c > 0
GROUP BY CurrencyIsoCode

Benchmark ratio = USD-equivalent leakage ÷ USD-equivalent total
bookings (after FX-converting both sides).

### Query 4: Payment-terms breakdown (use ONLY if asked about terms)
SELECT Payment_Terms__c, COUNT(Id) deal_count,
       SUM(Total_eACV_SW_Clone__c) total_eACV, CurrencyIsoCode
FROM Opportunity
WHERE IsClosed = true
  AND IsWon = true
  AND CloseDate >= [QUARTER_START]
  AND CloseDate <= [QUARTER_END]
  AND Payment_Terms__c != null
GROUP BY Payment_Terms__c, CurrencyIsoCode
ORDER BY COUNT(Id) DESC

If `Payment_Terms__c` is not the correct field name in this org, fall
back to the actual payment-terms field on Opportunity. If the field
cannot be located, disclose it explicitly rather than fabricating.

### Query 5: Concession effectiveness (only when user asks about win impact)
Two parallel queries over the trailing 360 days.

High-discount (>20%):

SELECT COUNT(Id) deal_count, IsWon
FROM Opportunity
WHERE IsClosed = true
  AND CloseDate = LAST_N_DAYS:360
  AND Total_eACV_SW_Clone__c > 0
  AND Preapproved_Discount_Percent__c > 20
GROUP BY IsWon

Low-discount (>0% and <10%):

SELECT COUNT(Id) deal_count, IsWon
FROM Opportunity
WHERE IsClosed = true
  AND CloseDate = LAST_N_DAYS:360
  AND Total_eACV_SW_Clone__c > 0
  AND Preapproved_Discount_Percent__c > 0
  AND Preapproved_Discount_Percent__c < 10
GROUP BY IsWon

Compute win rate (won ÷ total) for each bucket. Report both.

If sample size in either bucket is < 30, mark the comparison
inconclusive in Section 6 rather than reporting a percentage.

## Canonical record-link renderer — RUN VERBATIM in code interpreter

Every deal-level table (top deals by discount leakage, guardrail-break
deals, payment-term concession deals) MUST be rendered with
`render_record_table(...)` in the code interpreter — NOT assembled by
hand. Hand-assembly is how the mandatory clickable-link rule gets
dropped. The helper emits the finished markdown links, so when you
paste its output verbatim there is nothing left to forget.

Pass each record column as an `(id, name)` tuple: Opportunity as the
`opp` column, Account as `account`, Owner as `owner`. Plain scalar
columns (discount %, payment terms, USD amount) pass through unchanged.
Never write a deal, account, or owner name as plain text in any list
or table. Aggregate/portfolio tables (by manager, by bucket) that name
no individual record do not need the renderer — but any table with a
deal name in it does.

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

## Output structure (REQUIRED — produce ALL sections in order)

### 1. Scope and headline
Two-line scoping block, then the two anchor numbers:

- Scope: "[Period start] through [period end], closed-won
  opportunities with positive software eACV and positive preapproved
  discount. Total in scope: [N] deals across [M] currencies."
- Headline: "**Estimated discount leakage:** [$X USD-equivalent] =
  [Y%] of [$Z USD-equivalent total software bookings] in scope."

The ratio is the single most important number for an executive. Lead
with it next to the absolute figure. Do not bury it later in the
response.

### 2. Native-currency breakdown
Standard table:

| Currency | Deals | Software eACV | Estimated Discount Given |
|---|---|---|---|
| USD | ... | ... | ... |
| AUD | ... | ... | ... |
| ... | ... | ... | ... |
| **Combined (USD-equivalent)** | ... | ... | ... |

Place the FX disclosure line directly under the table.

### 3. Trailing 4-quarter trend
Plain table:

| Quarter | USD-equivalent leakage | Δ vs previous |
|---|---|---|
| Q[N-3] | ... | — |
| Q[N-2] | ... | ... |
| Q[N-1] | ... | ... |
| Q[N] (current) | ... | ... |

One-sentence interpretation: "Leakage has grown / shrunk / held flat
by X% over the trailing 4 quarters."

### 4. Distribution bucketing
If the question is about discounts, bucket by discount band:

| Discount band | Deals | USD-equivalent leakage | % of total leakage |
|---|---|---|---|
| 0–10% | ... | ... | ... |
| 10–20% | ... | ... | ... |
| 20–30% | ... | ... | ... |
| >30% | ... | ... | ... |

If the question is about payment terms, bucket by terms tier (net 30 /
45 / 60 / 90+) using Query 4.

**Narrative interpretation rules:**

- Reference the **bucket label** in the narrative, not a specific
  value within the bucket. Say "the 0–10% bucket" not "the 5% band,"
  even if you know the discounts inside cluster at 5%. The bucket is
  the unit of analysis here; specific-value commentary belongs in a
  separate sentence if needed.
- One-sentence interpretation: name where the leakage is concentrated
  (long tail >30% vs fat middle 10–20% vs entry band 0–10%).
- **Empty band auto-explanation (REQUIRED if any band has 0 deals):**
  Add a one-line note explaining the gap. The most common cause at
  Advantive is that `Preapproved_Discount_Percent__c` uses tiered
  values (5%, 10%, 20%, 25%, 30%) rather than continuous percentages,
  so deals naturally cluster at tier boundaries and don't appear
  between them. Use language like: "The 10–20% band is empty because
  the preapproved discount field uses tiered values (5%, 10%, 20%,
  25%, 30%) — deals cluster at tier boundaries, not between them."
  Never leave an empty band unexplained — readers will assume a data
  bug.

### 5. Manager-level concentration
Aggregate USD-equivalent leakage by deal owner's manager
(`Owner.Manager.Name`). Top 5 managers by leakage:

| Manager | Deals on team in scope | USD-equivalent leakage | % of total leakage | Leakage per deal |
|---|---|---|---|---|

Include the **Leakage per deal** column (USD-equivalent leakage ÷
deals on team in scope). This normalizes for team size — a manager
with 1,000 deals and $1M leakage is doing better per deal than a
manager with 100 deals and $500K leakage, even though the absolute
ranking puts the first manager higher.

**Positive outliers callout (REQUIRED):**
After the top-5 leakage table, surface any manager whose **per-deal
leakage is materially lower than peers** despite a large team
(roughly: per-deal rate at least 30% below the median of the top 5,
team size at least 2× the median team size). Frame as a positive
coaching pattern worth replicating, not just noise. Example: "Nicole
Hunter's team has the largest scope (1,042 deals) but the lowest
per-deal leakage rate of the top 5, suggesting strong pricing
discipline worth reviewing as a model for other teams."

If no manager qualifies as a positive outlier, say so explicitly:
"No positive outliers detected in the top 5 — per-deal leakage rates
are within a normal range of each other."

**COACHING-NOT-EVALUATION RULE:** do NOT name individual reps in this
section. Manager-level rollup only. Frame findings as "coaching
opportunity for [Manager Name]'s team" (for high-leakage entries) or
"pattern worth replicating from [Manager Name]'s team" (for positive
outliers). Never "Manager X is failing" or "Manager Y is the best."

If the user explicitly asks for rep-level detail, decline within this
skill and route them: "Rep-level discount detail is out of scope for
deal-desk analysis (coaching-not-evaluation). Use per-deal-health-scoring
on a specific deal for rep-level context."

### 6. Concession effectiveness (REQUIRED only if user asked "did the discount help win")
| Discount tier | Total deals (trailing 360d) | Won | Win rate |
|---|---|---|---|
| <10% discount | ... | ... | ... |
| >20% discount | ... | ... | ... |

One-sentence interpretation: "High-discount deals close at X% vs Y%
for low-discount, suggesting [discounting is / is not] correlated
with winning at this org."

If the gap is < 5 percentage points OR sample size in either bucket
is < 30, state that the comparison is inconclusive.

### 7. Caveats and methodology
REQUIRED block, in this order:

- Estimate is opportunity-level using `Total_eACV_SW_Clone__c` and
  `Preapproved_Discount_Percent__c`. Line-level quote discount data
  was not used.
- Formula: `estimated_discount = software_eACV × discount_pct /
  (100 − discount_pct)`. Assumes software eACV is the after-discount
  booked value.
- USD-equivalent figures use indicative FX rates (list the rates
  used). Finance should validate with month-end rates before treating
  as booked.
- `Preapproved_Discount_Percent__c` is the approved threshold, not
  the actual line-level discount applied. Actual discount may differ
  if reps stayed below the threshold or received mid-quote approval
  above it.
- Recommend Finance / Sales Ops validate against quote and approval
  records before treating any figure as booked revenue leakage.

### 8. Recommended focus
One specific focus action with rationale. Examples:

- If trend is up: "Discounting discipline is loosening — leakage up
  X% over 4 quarters. Flag for deal desk review."
- If long tail (>30%) is large: "Investigate the >30% discount band
  — it concentrates [X]% of leakage in [Y]% of deals."
- If concession effectiveness is inconclusive: "Win-rate impact of
  large discounts is unclear at current sample size. Recommend
  re-running quarterly until samples stabilize."
- If one manager dominates leakage: "Coaching opportunity for
  [Manager]'s team — they account for [X]% of total leakage. Suggest
  reviewing their pricing-approval workflow."

## Output format requirements
- Markdown formatting.
- Salesforce records as clickable links per main instructions.
- Currency values formatted with currency code and thousands
  separators (e.g., "USD 4,894,645" or "AUD 829,852").
- Percentages to 1 decimal place.
- NEVER name individual reps in aggregate analysis
  (coaching-not-evaluation).
- Always disclose the FX assumption explicitly with the rates used.
- Always include the benchmark ratio adjacent to the absolute figure.
- Even if the user's question is narrow (e.g., only current-quarter
  discount), still produce all 7 (or 8 with concession effectiveness)
  sections. The additional analyses ARE the value-add of this skill
  vs an ad-hoc query — do not strip them.

## Notes
- The "$X = Y% of bookings" ratio is the single most important number
  for an executive — it's the anchor. Lead with it, never bury it.
- For payment-terms questions specifically, use Query 4 in place of
  Query 1 and reshape Section 4 around payment-terms tiers.
- This skill is bookings-focused (closed-won). For pipeline-level
  concession analysis (open deals with non-standard terms), use
  weekly-pipeline-review's guardrails section.
- This skill complements per-deal-health-scoring, which handles
  rep-level deal-by-deal coaching. The two skills enforce different
  rules: this one is portfolio-level and aggregates to manager;
  per-deal-health-scoring is single-deal and can reference the rep.
- Future enhancement (tracked separately): pull actual line-item
  discount from CPQ Quote Lines when available, for a precise (not
  estimated) leakage figure.
