# Competitor Watch List

**Status:** Active monitoring
**Last reviewed:** 2026-05-27
**Reviewed by:** Harun Karduz (compiled from Salesforce loss data)
**Next review due:** Quarterly, or when any listed competitor crosses the 5-deal promotion threshold

## Purpose

This is the long-tail companion to the formal competitor battle
cards. Each competitor listed here has appeared 1-2 times in
Advantive's documented Closed Lost data (via the
`Lost_to_Competitor__c` field). That sample size is too small
to support a full battle card — patterns from 1-2 deals are
anecdotes, not strategic insights — but the competitors are
real enough to warrant tracking.

If any competitor on this list accumulates **5 or more
documented losses**, promote it to a full battle card following
the data-grounded process used for Amtech, NetSuite, SAP, and
Epicor.

## Important data caveat

`Lost_to_Competitor__c` field adoption collapsed in 2025
(roughly 0.11% population vs 1.1% in 2023-2024). This means
the actual 2025 competitive picture across all listed
competitors is unknown — some entries on this watch list may
have material activity that didn't get captured. Until Sales
Ops restores field discipline, treat the absolute counts and
dollar values as floors, not ceilings.

## Watch list — ranked by lost USD

| Competitor | Losses | Lost USD | Active range |
|---|---|---|---|
| Aptean | 1 | $584.2K | 2024-05-13 |
| NorthScope | 2 | $298.6K | 2024-09-16 — 2024-09-25 |
| Insequence Corporation | 1 | $241.3K | 2024-05-19 |
| Fishbowl (Orem, UT) | 2 | $209.4K | 2023-02-15 — 2023-04-18 |
| Acumatica (Washington) | 2 | $203.1K | 2023-06-22 — 2023-12-08 |
| QC Calc (US) | 1 | $196.5K | 2023-08-31 |
| Siemens | 1 | $158.9K | 2024-11-06 |

Combined lost USD: ~$2.02M across 10 deals.

## Per-competitor notes

### Aptean
- 1 documented loss, $584.2K — surprisingly large single deal.
- Aptean is a major ERP/distribution-software vendor with
  multiple acquired product lines, including some that overlap
  Advantive's portfolio.
- **Trigger for promotion to full card:** if 4+ more losses
  surface in any vertical, this becomes the next priority
  after the existing four cards.

### NorthScope
- 2 documented losses, both September 2024.
- NorthScope specializes in seafood and food processing ERP.
- **Trigger for promotion:** more losses in Food and Beverage
  vertical would justify a full card, especially given the
  existing SAP card already flags F&B as a competitive battleground.

### Insequence Corporation
- 1 documented loss, $241.3K.
- Insequence is in manufacturing-adjacent software.
- **Trigger for promotion:** another 4+ losses in
  manufacturing.

### Fishbowl (Orem, UT)
- 2 documented losses, both 2023.
- Fishbowl is a smaller inventory/QuickBooks-adjacent vendor
  targeting smaller businesses.
- **Status:** less likely to escalate, but worth tracking. If
  Advantive starts losing more SMB deals, Fishbowl-style
  competitors may be the reason.

### Acumatica (Washington)
- 2 documented losses, both 2023.
- Acumatica is a cloud ERP vendor with growing distribution
  and manufacturing presence — same vertical territory as
  Epicor and NetSuite.
- **Trigger for promotion:** notable. Acumatica is a credible
  cloud ERP competitor and could overlap with DDI in
  distribution. If 4+ more losses surface in DDI / distribution
  context, this becomes priority for promotion ahead of other
  watch-list items.

### QC Calc (US)
- 1 documented loss, $196.5K.
- QC Calc is a quality-control software vendor — directly
  overlapping with InfinityQS territory.
- **Trigger for promotion:** any additional InfinityQS losses
  to QC Calc. Could indicate an InfinityQS-specific competitive
  pocket worth its own card.

### Siemens
- 1 documented loss, $158.9K.
- Siemens has broad industrial software offerings; the loss
  context isn't clear from the data alone.
- **Status:** unusual entry — likely a one-off rather than a
  recurring competitor in Advantive's space. Watch for
  pattern.

## Excluded from this watch list

The following entries in the `Lost_to_Competitor__c` data are
NOT real competitors and should not be tracked here:

- **"Unknown"** — 11 deals, $2.14M. Placeholder for unidentified
  competition. The losses are real; the competitor identity
  isn't. Treat as a data hygiene gap, not a competitor.
- **"Unknown Accounting & ERP Company (US)"** — 10 deals,
  $756.9K. Same pattern as above.
- **"Status Quo (Competitor Account)"** — 3 deals, $564K.
  Represents "customer decided to do nothing" — that's a
  no-decision loss, not a competitive loss. Different sales
  motion entirely.
- **"Other"** — 2 deals, $156.1K. Placeholder catch-all.

These four placeholder categories collectively account for
$3.62M in attributed losses — actually more than the entire
watch list combined. **The single biggest opportunity to
improve Advantive's competitive intelligence isn't adding more
named competitors to this list — it's getting reps to fill in
WHICH specific competitor on those 26 deals tagged "Unknown"
or "Status Quo."**

## Promotion criteria summary

To move from this watch list to a full battle card:
- **5 or more documented losses** with a populated
  `Lost_to_Competitor__c` field linking to the same competitor
  account, AND
- **At least 3 of those losses with populated
  `Product_Brands__c`** so the card can be grounded in a
  specific product battle line, AND
- **A coherent industry or segment pattern** across the loss
  set (random scattered losses don't warrant a card even at
  5+ deals)

## Review cadence

This watch list should be regenerated quarterly by running the
same discovery query that produced the original ranked table.
Specifically:

```
Pull all Closed Lost opportunities where Lost_to_Competitor__c
is populated, group by competitor Account.Name, and rank by
both count and lost USD. Compare against the watch list
threshold (5 deals) and flag any competitor that has crossed
into full-card territory.
```

If this watch list document hasn't been refreshed in 6 months,
treat it as stale.