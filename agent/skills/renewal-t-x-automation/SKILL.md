---
name: renewal-t-x-automation
description: Use when the user asks about upcoming renewals, renewal alerts, the renewal pipeline, what's renewing soon, "T-45" / "T-60" / "T-90" deadlines, accounts approaching their renewal date, or wants a hierarchical rollup of renewals by rep / manager / leader / org. Triggers include "renewal pipeline," "T-45," "T minus 45," "T-60," "T-90," "what's renewing this month," "upcoming renewals," "renewal alert," "renewals due soon," "accounts approaching renewal," "renewal forecast." Designed for on-demand AND scheduled (push) delivery.
---

# Renewal T-X Automation Skill

## ⛔ HARD RULE — read before doing anything else

**This skill NEVER creates a file.** No `.xlsx`, no `.csv`, no
workbook, no attachment — under any circumstances, including org-wide
scope with hundreds of renewals. The entire deliverable is inline
markdown produced by `build_renewal_portfolio_view()` and pasted into
the response template below.

"Show me all renewals," "across the org," "the whole pipeline," and a
large row count are **NOT** requests for a file. They are answered by
the rollup sections (threshold snapshot, month pressure, manager
concentration) rendered INLINE. If a per-row list is genuinely wanted,
render the top 30 by USD exposure inline as a markdown table plus a
one-line `Plus N more renewals totaling $X (not enumerated)` summary —
never a spreadsheet. Only produce a file if the user literally writes
"export to Excel" or "download as a file."

If you are about to call `to_excel`, `to_csv`, `openpyxl`, "create a
workbook," or any file-writing operation: **STOP — you are on the wrong
path.** Run `build_renewal_portfolio_view(records, today)` and paste
its returned strings into the response template instead.

## Purpose

Push-style alerting on renewal opportunities approaching their close date,
broken down by threshold (Past Due / T-30 / T-45 / T-60 / T-90), by month,
and rolled up hierarchically (rep, manager, leader, org). Designed to
answer Dennis's question without him having to pull a Salesforce report:
*"Dennis, as of today, you have this many accounts approaching T-45.
50 accounts still showing not renewed for October. 75 not renewed for
November."*

## Architecture — read this first

Previous text-only iterations of this skill saw the agent drop required
columns and skip required formatting rules. The fix: **the formatting
is now in Python**. The agent's job is:

1. Run the SOQL queries below to get raw Salesforce records.
2. Pass the raw records to the **canonical formatter** Python code
   (below). The code interpreter MUST run it.
3. Use the function's return value to assemble the response from the
   **response template** (below). Do not modify section structure,
   column counts, or per-row formatting — they are produced by the
   code, not by the LLM.

If the agent generates the response text itself without running the
Python, the output will fail the validation checklist at the end of
this skill and must be regenerated.

## Audience

- **Sales Leadership** (VPs, AVPs, Directors): org-wide + by-manager
  rollup. Wants the hierarchy view.
- **Sales Managers**: their team's renewals only. Names of reps OK
  (leader-scoped — see per-rep naming policy in main instructions).
- **Reps / CSMs**: their own deals only. Wants a triage list, not a
  rollup.
- **Renewals Administration (T4 / tiered)**: batch view by tier and
  auto-renew status, not individual coaching.

## When to invoke

- On-demand at any time
- Recommended weekly cadence (every Friday morning so the team enters
  the next week with a current list)
- Can be wrapped into `scheduled-report-delivery` for automatic Teams
  posts

## Audience determination and hierarchy traversal

This skill is audience-aware: Leaders see the whole subtree under them,
Managers see their direct reports' deals, Reps see their own deals.
The mechanism is documented in the **Hierarchy traversal patterns**
section of main instructions.md.

Step A: Identify the requestor's level via `Get user info`:

- Leadership (VP Sales, RVP, Director of Sales, CRO, etc.) → Leader branch
- Manager (Title contains "Sales Manager" / has direct reports) → Manager branch
- Rep / IC (Account Executive, Account Manager, CSM, Renewals Specialist) → Rep branch
- Non-sales (Finance, IT, etc.) → ask for intended scope per Scope Inference rule

Step B: Apply the appropriate scope filter to Query 1 and Query 2:

- **Leader branch**: traverse `User.ManagerId` downward, append `AND OwnerId IN (SCOPE_USER_IDS)`
- **Manager branch**: append `AND Owner.ManagerId = '[MANAGER_ID]'`
- **Rep branch**: append `AND OwnerId = '[REP_ID]'`
- **Non-sales asker**: ask the clarifying question first

## FX rates

Cross-currency aggregation uses stated indicative defaults (not live
web fetch). Currently:

- 1 AUD = 0.66 USD
- 1 NZD = 0.61 USD
- 1 EUR = 1.08 USD
- 1 GBP = 1.27 USD
- 1 CAD = 0.73 USD

Non-USD amounts on per-deal display are shown in native currency only
(no FX conversion at the row level). Combined cross-currency totals
in headlines use the rates above and disclose them.

## SOQL queries — RUN VERBATIM

### Query 1: All open renewals in the next 120 days

```
SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.Title, Owner.UserRole.Name, Owner.ManagerId,
       Owner.Manager.Name,
       Amount, CurrencyIsoCode, CloseDate, StageName,
       ForecastCategoryName, Type, Subtype__c,
       Auto_Renew_Approved__c, NextStep, LastActivityDate
FROM Opportunity
WHERE IsClosed = false
  AND Type = 'Existing Business'
  AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%')
  AND CloseDate <= NEXT_N_DAYS:120
  AND Amount > 0
ORDER BY CloseDate ASC
```

### Query 2: Past-due renewals (CloseDate already passed, still open)

```
SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Owner.ManagerId, Owner.Manager.Name,
       Amount, CurrencyIsoCode, CloseDate, StageName,
       ForecastCategoryName, Auto_Renew_Approved__c
FROM Opportunity
WHERE IsClosed = false
  AND Type = 'Existing Business'
  AND (Subtype__c = 'Contract Renewal' OR Subtype__c LIKE '%Renewal%')
  AND CloseDate < TODAY
  AND Amount > 0
ORDER BY CloseDate ASC
```

**Important:** Both queries select `OwnerId`, `Owner.ManagerId`,
`Owner.Name`, and `Owner.Manager.Name`. These are required so that
manager and rep names rendered in the output (Manager Concentration
table, Past Due blocks, agent-generated deal lists) can be linked
to their Salesforce User records per the global link rule in
main instructions.md.

Combine results from both queries (deduplicate on `Id`) before passing
to the canonical formatter.

## Canonical formatter — RUN VERBATIM in code interpreter

```python
from datetime import date, datetime
from collections import defaultdict

# ============================================================
# Configuration constants
# ============================================================

DQ_NAME_PATTERNS = [
    "duplicate", "closed lost", "decommission",
    "debooking", "rebooking", "multi-site parent", "admin",
]

DQ_ACTION_TEXT = (
    "**DATA QUALITY:** name suggests this record should be closed, "
    "merged, or cleaned - not chased as a real renewal. Review and "
    "reclassify before triage."
)

AUTO_RENEW_ACTIONS = {
    "Yes": (
        "Admin cleanup: contract likely auto-renewed; close or update "
        "the Opportunity record. Not a selling problem."
    ),
    "No": (
        "Real problem: customer has not renewed and approval has not "
        "been granted. Owner needs to escalate or formally close-lose."
    ),
    "Unknown": (
        "Populate Auto-Renew Approved field first. Without it, this "
        "row cannot be triaged correctly."
    ),
}

FX_TO_USD = {
    "USD": 1.0,
    "AUD": 0.66, "NZD": 0.61, "EUR": 1.08,
    "GBP": 1.27, "CAD": 0.73, "THB": 0.028,
}

SF_BASE = "https://advantive.lightning.force.com/lightning/r"

# ============================================================
# Helpers
# ============================================================

def _parse_date(d):
    """Salesforce returns CloseDate as 'YYYY-MM-DD' string."""
    if isinstance(d, date):
        return d
    return datetime.strptime(d, "%Y-%m-%d").date()

def _auto_renew_label(value):
    """Normalize Auto_Renew_Approved__c to Yes/No/Unknown."""
    if value is None:
        return "Unknown"
    s = str(value).strip().lower()
    if s in ("true", "yes", "1"): return "Yes"
    if s in ("false", "no", "0"): return "No"
    return "Unknown"

def _has_dq_flag(opp_name):
    if not opp_name:
        return False
    n = opp_name.lower()
    return any(p in n for p in DQ_NAME_PATTERNS)

def _suggested_action(opp_name, auto_renew_value):
    """Decision tree: DQ flag wins, else by Auto-Renew."""
    if _has_dq_flag(opp_name):
        return DQ_ACTION_TEXT
    return AUTO_RENEW_ACTIONS[_auto_renew_label(auto_renew_value)]

def _threshold_bucket(close_date, today):
    """Past Due / T-30 / T-45 / T-60 / T-90 / Future."""
    days = (close_date - today).days
    if days < 0: return "Past Due"
    if days <= 30: return "T-30"
    if days <= 45: return "T-45"
    if days <= 60: return "T-60"
    if days <= 90: return "T-90"
    return "Future"

def _fmt_amount(amount, currency):
    if amount is None: amount = 0
    if amount >= 1_000_000:
        return f"{currency} {amount/1_000_000:.2f}M"
    if amount >= 1000:
        return f"{currency} {amount/1000:.1f}K"
    return f"{currency} {amount:,.0f}"

def _fmt_usd(amount):
    if amount >= 1_000_000:
        return f"${amount/1_000_000:.2f}M"
    if amount >= 1000:
        return f"${amount/1000:.1f}K"
    return f"${amount:,.0f}"

def _get_nested(record, *path, default=None):
    """Safely get nested keys like record['Owner']['Manager']['Name']."""
    cur = record
    for k in path:
        if cur is None: return default
        cur = cur.get(k) if isinstance(cur, dict) else None
    return cur if cur is not None else default

def _user_link(user_id, name):
    """Render a Salesforce User name as a clickable link to their
    User record. Falls back to plain text if Id is missing (e.g.,
    when a manager has no manager assigned).

    Per the global Salesforce link rule in main instructions.md,
    any User name shown in tables or prose must link to the User
    record. This helper produces that consistently."""
    if not user_id or not name or name.startswith("("):
        return name or "(no name)"
    return f"[{name}]({SF_BASE}/User/{user_id}/view)"

# ============================================================
# Section formatters
# ============================================================

def format_headline(records, today):
    """One sentence with the key threshold counts and USD exposure."""
    total = len(records)
    past_due = sum(1 for r in records
                   if _threshold_bucket(_parse_date(r["CloseDate"]), today) == "Past Due")
    t30 = sum(1 for r in records
              if _threshold_bucket(_parse_date(r["CloseDate"]), today) == "T-30")
    t45 = sum(1 for r in records
              if _threshold_bucket(_parse_date(r["CloseDate"]), today) == "T-45")
    usd_records = [r for r in records if r.get("CurrencyIsoCode") == "USD"]
    usd_total = sum(r.get("Amount", 0) or 0 for r in usd_records)

    return (
        f"As of {today.strftime('%m/%d/%Y')}, **{total:,} open renewals** "
        f"in the active window (past due plus close in next 120 days). "
        f"**{past_due} past due**, **{t30} in T-30 critical**, "
        f"**{t45} in T-45 alert**, with **{_fmt_usd(usd_total)} USD-native "
        f"exposure** across {len(usd_records):,} USD records."
    )

def format_threshold_table(records, today):
    counts = defaultdict(lambda: {"count": 0, "usd": 0.0})
    for r in records:
        b = _threshold_bucket(_parse_date(r["CloseDate"]), today)
        counts[b]["count"] += 1
        if r.get("CurrencyIsoCode") == "USD":
            counts[b]["usd"] += r.get("Amount", 0) or 0

    order = ["Past Due", "T-30", "T-45", "T-60", "T-90", "Future"]
    rows = ["| Bucket | Count | USD-native exposure |", "|---|---|---|"]
    for b in order:
        rows.append(f"| {b} | {counts[b]['count']:,} | "
                    f"{_fmt_usd(counts[b]['usd'])} |")
    return "\n".join(rows)

def format_month_table(records, today):
    """Group by close month."""
    months = defaultdict(lambda: {"count": 0, "usd": 0.0})
    for r in records:
        cd = _parse_date(r["CloseDate"])
        if cd < today:
            key = "Past Due (through " + today.strftime("%m/%Y") + ")"
        else:
            key = cd.strftime("%b %Y")
        months[key]["count"] += 1
        if r.get("CurrencyIsoCode") == "USD":
            months[key]["usd"] += r.get("Amount", 0) or 0

    rows = ["| Close month | Renewal count | USD-native exposure |",
            "|---|---|---|"]
    sorted_keys = sorted(months.keys(),
                         key=lambda k: (0 if k.startswith("Past") else 1, k))
    for k in sorted_keys:
        rows.append(f"| {k} | {months[k]['count']:,} | "
                    f"{_fmt_usd(months[k]['usd'])} |")
    return "\n".join(rows)

def format_manager_section(records, today):
    """7-column manager table + outlier callouts.

    Grouped by Owner.ManagerId so the Manager column can render as
    a clickable User link. Fallback bucket (no_manager_id) catches
    records where the owner has no manager assigned."""
    mgrs = defaultdict(lambda: {
        "name": None, "manager_id": None,
        "total": 0, "past_due": 0, "t30": 0, "t45": 0,
        "usd_arr": 0.0, "usd_count": 0,
    })
    for r in records:
        manager_id = _get_nested(r, "Owner", "ManagerId")
        manager_name = _get_nested(r, "Owner", "Manager", "Name",
                                   default="(no manager)")
        key = manager_id or f"NO_MGR::{manager_name}"
        m = mgrs[key]
        m["name"] = manager_name
        m["manager_id"] = manager_id
        m["total"] += 1
        b = _threshold_bucket(_parse_date(r["CloseDate"]), today)
        if b == "Past Due": m["past_due"] += 1
        elif b == "T-30":   m["t30"] += 1
        elif b == "T-45":   m["t45"] += 1
        if r.get("CurrencyIsoCode") == "USD":
            m["usd_arr"] += r.get("Amount", 0) or 0
            m["usd_count"] += 1

    rows_data = []
    for d in mgrs.values():
        avg = d["usd_arr"] / d["usd_count"] if d["usd_count"] > 0 else 0
        rows_data.append({
            "Manager": d["name"],
            "ManagerId": d["manager_id"],
            "Total": d["total"], "PastDue": d["past_due"],
            "T30": d["t30"], "T45": d["t45"],
            "USD": d["usd_arr"], "Avg": avg,
        })
    rows_data.sort(key=lambda x: x["USD"], reverse=True)
    top = rows_data[:8]

    header = ("| Manager | Total renewals | Past Due | T-30 | T-45 | "
              "USD-native ARR | Avg per deal (USD) |")
    sep    = "|---|---|---|---|---|---|---|"
    table_rows = [header, sep]
    for r in top:
        mgr_cell = _user_link(r["ManagerId"], r["Manager"])
        table_rows.append(
            f"| {mgr_cell} | {r['Total']:,} | {r['PastDue']} | "
            f"{r['T30']} | {r['T45']} | {_fmt_usd(r['USD'])} | "
            f"{_fmt_usd(r['Avg'])} |"
        )

    # Outlier detection — callouts reference the manager by clickable
    # link too, since the global rule applies to prose mentions as well.
    top5 = top[:5]
    callouts = []
    if len(top5) >= 3:
        avgs = sorted([r["Avg"] for r in top5])
        median = avgs[len(avgs) // 2]
        if median > 0:
            for r in top5:
                ratio = r["Avg"] / median if median else 0
                mgr_link = _user_link(r["ManagerId"], r["Manager"])
                if ratio > 3:
                    callouts.append(
                        f"**Pattern:** {mgr_link}'s portfolio averages "
                        f"{_fmt_usd(r['Avg'])} per deal vs the top-5 median "
                        f"of {_fmt_usd(median)}. A notably HIGH average "
                        f"usually indicates a strategic-accounts book with "
                        f"fewer, larger renewals."
                    )
                elif ratio < 1/3 and r["Avg"] > 0:
                    callouts.append(
                        f"**Pattern:** {mgr_link}'s portfolio averages "
                        f"{_fmt_usd(r['Avg'])} per deal vs the top-5 median "
                        f"of {_fmt_usd(median)}. A notably LOW average often "
                        f"indicates a tier-specific renewal book (e.g., T4 "
                        f"small renewals) or a data-quality issue worth "
                        f"investigating."
                    )
    if not callouts:
        callouts.append(
            "No notable per-deal average outliers in the top 5 - "
            "portfolio shapes are within a normal range of each other."
        )

    return "\n".join(table_rows) + "\n\n" + "\n\n".join(callouts)

def format_past_due_section(records, today, top_n=15):
    """Yes/No/Unknown split + numbered block list.

    Empty case: returns a clean one-liner, NO banner, NO markers.
    Non-empty case: returns split sentence + banner + numbered blocks.
    """
    past_due = [r for r in records
                if _parse_date(r["CloseDate"]) < today]

    # Empty case: short message, no banner, no boilerplate.
    if not past_due:
        return "**No Past Due renewals in this scope.**"

    yes_cnt = sum(1 for r in past_due
                  if _auto_renew_label(r.get("Auto_Renew_Approved__c")) == "Yes")
    no_cnt  = sum(1 for r in past_due
                  if _auto_renew_label(r.get("Auto_Renew_Approved__c")) == "No")
    unk_cnt = sum(1 for r in past_due
                  if _auto_renew_label(r.get("Auto_Renew_Approved__c")) == "Unknown")
    dq_cnt  = sum(1 for r in past_due if _has_dq_flag(r.get("Name", "")))

    split_sentence = (
        f"Of the **{len(past_due)} Past Due renewals**, "
        f"**{yes_cnt} have Auto-Renew Approved = Yes** (likely admin "
        f"cleanup, not selling problems), **{no_cnt} have No** (real "
        f"selling problems requiring escalation), and **{unk_cnt} have "
        f"Unknown** (field not populated). "
        f"**{dq_cnt} records have data-quality flags** based on "
        f"Opportunity Name patterns."
    )

    # Sort past-due by Amount descending (USD-native sort; non-USD at end)
    past_due_sorted = sorted(
        past_due,
        key=lambda r: (r.get("CurrencyIsoCode") != "USD",
                       -(r.get("Amount", 0) or 0))
    )

    blocks = []
    for idx, r in enumerate(past_due_sorted[:top_n], start=1):
        opp_name = r.get("Name", "(unnamed)")
        opp_link = f"[{opp_name}]({SF_BASE}/Opportunity/{r['Id']}/view)"
        acc_name = _get_nested(r, "Account", "Name", default="(no account)")
        acc_id = r.get("AccountId")
        acc_link = (f"[{acc_name}]({SF_BASE}/Account/{acc_id}/view)"
                    if acc_id else acc_name)
        owner_name = _get_nested(r, "Owner", "Name", default="(no owner)")
        owner_id = r.get("OwnerId")
        owner = _user_link(owner_id, owner_name)
        mgr_name = _get_nested(r, "Owner", "Manager", "Name",
                               default="(no manager)")
        mgr_id = _get_nested(r, "Owner", "ManagerId")
        mgr = _user_link(mgr_id, mgr_name)
        cd = _parse_date(r["CloseDate"])
        days_late = (today - cd).days
        amount_str = _fmt_amount(r.get("Amount", 0),
                                 r.get("CurrencyIsoCode", "USD"))
        stage = r.get("StageName", "(no stage)")
        forecast = r.get("ForecastCategoryName", "(no forecast)")
        ar = _auto_renew_label(r.get("Auto_Renew_Approved__c"))
        action = _suggested_action(opp_name,
                                   r.get("Auto_Renew_Approved__c"))

        blocks.append(
            f"{idx}. **{opp_link}** - {acc_link}\n"
            f"   - Owner: {owner} | Manager: {mgr}\n"
            f"   - CloseDate: {cd.strftime('%m/%d/%Y')} "
            f"({days_late} days late)\n"
            f"   - Amount: {amount_str} | Stage: {stage} | "
            f"Forecast: {forecast}\n"
            f"   - Auto-Renew Approved: {ar}\n"
            f"   - **Action: {action}**"
        )

    body = "\n\n".join(blocks)
    tail = ""
    if len(past_due) > top_n:
        remaining = past_due[top_n:]
        remaining_usd = sum(r.get("Amount", 0) or 0 for r in remaining
                            if r.get("CurrencyIsoCode") == "USD")
        tail = (
            f"\n\nPlus **{len(past_due) - top_n} additional Past Due "
            f"renewals** totaling {_fmt_usd(remaining_usd)} USD-native "
            f"exposure in the tail."
        )

    # Banner instructs the LLM to preserve formatting verbatim.
    # We deliberately do NOT use HTML comment markers here — ChatGPT
    # renders HTML comments as visible text instead of hiding them,
    # so the markers added noise without adding invisibility. The
    # banner alone is sufficient as a preserve-verbatim signal.
    verbatim_banner = (
        "**THE FOLLOWING IS PRE-FORMATTED OUTPUT - REPRODUCE "
        "CHARACTER-FOR-CHARACTER. Do NOT compress, paraphrase, drop "
        "fields, remove links, or omit numbering. This block is the "
        "deterministic output of the canonical formatter; modifying "
        "it breaks the skill contract.**"
    )

    return (
        split_sentence + "\n\n"
        + verbatim_banner + "\n\n"
        + body + tail
    )

def format_methodology(today):
    return (
        f"Scope: open Existing Business opportunities with renewal "
        f"Subtype__c (Contract Renewal or LIKE %Renewal%), Amount > 0, "
        f"CloseDate <= today + 120 days, plus all open past-due renewals. "
        f"Threshold buckets computed from CloseDate using "
        f"{today.strftime('%m/%d/%Y')} as today. "
        f"USD totals include only CurrencyIsoCode = USD; non-USD records "
        f"are counted but not FX-converted at the row level. "
        f"Auto-Renew status from Auto_Renew_Approved__c (null treated as "
        f"Unknown). Data-quality flag triggers on Opportunity Name "
        f"containing: Duplicate, Closed lost, Decommission, Debooking, "
        f"Rebooking, Multi-Site Parent, or Admin."
    )

# ============================================================
# Master function — call this with the combined records list
# ============================================================

def build_renewal_portfolio_view(records, today=None):
    """
    Take raw Salesforce records (combined from Query 1 + Query 2,
    deduplicated on Id) and return a dict of fully-formatted markdown
    section strings. The agent inserts these verbatim into the
    response template.
    """
    if today is None:
        today = date.today()
    return {
        "headline": format_headline(records, today),
        "threshold_table": format_threshold_table(records, today),
        "month_table": format_month_table(records, today),
        "manager_section": format_manager_section(records, today),
        "past_due_section": format_past_due_section(records, today),
        "methodology": format_methodology(today),
    }
```

## Response template — RENDER WITH FUNCTION OUTPUT

After running `build_renewal_portfolio_view(records, today)`, the agent
assembles the response using EXACTLY this template. Insert each
function output where indicated. Do not modify the section structure,
do not skip sections, do not reformat the strings:

```
# Org-Wide Renewal Pipeline

{headline}

Tailored for {audience}. Advisory-only: this is a pipeline risk and
data-quality view, not a rep performance evaluation.


---

# Threshold Snapshot

{threshold_table}


---

# Month Pressure

{month_table}


---

# Manager Concentration

{manager_section}


---

# Past Due Triage

{past_due_section}


---

# Recommended Actions

[Agent generates 3 concrete, prioritized actions based on the data
above. Examples:
 1. Triage the X Past Due renewals first - the Y auto-renew-approved
    records are likely cleanup; the Z not approved need escalation
    or close-out.
 2. Push the W T-30 critical renewals through forecast review
    this week.
 3. Highlight any concentration insight from the manager section
    (e.g., September dollar concentration, single-manager volume).]


---

# Methodology

{methodology}
```

Replace `{audience}` with the inferred audience label ("Sales Leadership",
"Sales Manager", "Sales Rep", "Renewals Administration"). Only the
Recommended Actions section is LLM-generated; everything else is
verbatim from the Python output.

### Verbatim block rule — applies to Past Due Triage (when non-empty)

When the scope has at least one past-due renewal, the
`past_due_section` output from the Python formatter contains a
banner that reads:

> **THE FOLLOWING IS PRE-FORMATTED OUTPUT - REPRODUCE
> CHARACTER-FOR-CHARACTER...**

followed by the numbered block list of past-due records.

When the agent assembles the response, the content AFTER that banner
MUST be copied character-for-character from the Python output until
the next major section header (`# Recommended Actions`). The agent
MUST NOT:

- Compress the 6-line per-row blocks into 2-3 lines
- Drop the numbering (1., 2., 3., etc.)
- Remove the clickable Salesforce links (Opportunity name link,
  Account name link)
- Omit Stage, Forecast, Auto-Renew Approved, or "days late" fields
- Paraphrase the bolded **Action:** text

If the agent feels the verbatim block is "too long" or "too dense,"
that judgment is wrong here. The block is deliberately verbose for
triage-by-row workflow. Trust the spec.

**Empty case:** when there are 0 past-due renewals in scope, the
Python formatter returns ONLY a short one-line message
(`**No Past Due renewals in this scope.**`) — no banner, no zeros
boilerplate, no markers. The agent reproduces just that one line as
the Past Due Triage section content. Do not generate "0 have Yes,
0 have No..." filler around it.

## Output format requirements

- Markdown formatting.
- Section headers use `#` (single hash) per the formatting rules in
  main instructions.md.
- TWO blank lines + `---` between major sections (already in the
  template above).
- Salesforce record links rendered by the Python formatter — agent
  must not strip or modify them.

## Scheduled-report mode (push delivery)

When invoked via `scheduled-report-delivery`, the same template is
used. For Teams HTML rendering, the markdown will be converted to
HTML by the delivery pipeline. Recommended cadence: every Friday
morning at 8am ET.

## Validation checklist — verify BEFORE returning

Before returning the response, the agent MUST mentally verify each
item. If ANY are missing, regenerate. If items #1 or #2 fail, the
agent did not actually run the Python formatter and must restart.

- [ ] **The canonical formatter Python code from this skill was
  actually executed in the code interpreter.** Not paraphrased, not
  re-implemented, not generated from scratch — the literal code
  block above was run.
- [ ] **The response uses the output of `build_renewal_portfolio_view()`
  verbatim** for: headline, threshold_table, month_table,
  manager_section, past_due_section, methodology. Only the Recommended
  Actions section is allowed to be LLM-generated.
- [ ] **The Past Due Triage section is rendered correctly per the
  empty/non-empty case:**
  - If 0 past-due renewals in scope: the section contains ONLY the
    one-liner `**No Past Due renewals in this scope.**` from the
    Python output. No banner, no zeros boilerplate, no marker text
    of any kind.
  - If 1+ past-due renewals: the section contains the verbatim
    banner ("THE FOLLOWING IS PRE-FORMATTED OUTPUT...") followed
    by full 6-line numbered blocks per past-due record, with
    clickable Salesforce links, all 6 required fields per block
    (Owner | Manager / CloseDate + days late / Amount + Stage +
    Forecast / Auto-Renew / **Action:**), reproduced exactly from
    the Python output.
- [ ] **Any Opportunity, Account, or Owner referenced by name in
  the Recommended Actions section (or anywhere else in the response)
  is rendered as a clickable Salesforce link**, per the link
  formatting rules in main instructions. Plain text deal names in
  prose are non-compliant.
- [ ] Manager Concentration table has EXACTLY 7 columns: Manager,
  Total renewals, Past Due, T-30, T-45, USD-native ARR, Avg per deal
  (USD).
- [ ] **Manager names in the Manager Concentration table are clickable
  User links** (rendered by the Python formatter). If the cell shows
  plain text instead of a link, the agent edited the formatter output
  and must restore the link. Same rule applies to manager names cited
  in `**Pattern:**` callouts and to Owner/Manager fields in Past Due
  blocks.
- [ ] **Any agent-generated deal list (e.g., "All T-45 Renewals",
  "Largest September Renewals") with a Manager or Owner column
  renders those cells as clickable User links** per the global
  Salesforce link rule in main instructions.md. The SOQL queries
  in this skill select `OwnerId` and `Owner.ManagerId` precisely so
  the agent has the Ids needed to build those links.
- [ ] Past Due Triage section is rendered as a NUMBERED BLOCK LIST
  with a bolded `**Action:**` line on every block.
- [ ] Data Quality flag (`DATA QUALITY:` prefix) appears on every
  past-due row whose Name contains Duplicate / Closed lost /
  Decommission / Debooking / Rebooking / Multi-Site Parent / Admin.
- [ ] Outlier callout appears after the Manager Concentration table
  (either at least one `**Pattern:**` callout, or the "no outliers"
  fallback sentence).
- [ ] Recommended Actions has exactly 3 actions.

The biggest historical failure mode was the LLM generating the
response from the SOQL records directly, skipping the Python
formatter. The first two checklist items exist specifically to catch
that. If you cannot honestly check those two boxes, regenerate.

## Notes

- This skill complements `renewal-processing-guide` (which is the
  troubleshooter for stuck individual renewal Opportunities). This
  skill is the PORTFOLIO view; that one is the SINGLE-DEAL workflow.
- The Per-Deal Health Scoring skill already includes Renewal Gate
  rules (T-120, T-90, T-60, T-30) that penalize deals not advancing
  on cadence. This skill surfaces the same deals at the portfolio
  level so leaders can act before the per-deal scores get critical.
- The Python canonical formatter is the single source of truth for
  this skill's output format. If a format change is needed, change
  the code (not the text instructions around it).
- Future enhancement (tracked separately): integrate Glyphic
  post-close engagement signals for renewals with churn risk even
  before close.
