---
name: closed-deal-reality-check
description: Use when the user wants to check whether recently closed Salesforce deals reflect actual customer reality, especially when Glyphic shows ongoing post-close engagement. Triggers include "closed-deal reality check," "premature close candidates," "post-close risk," "are we losing deals too soon," "recovery candidates," "customer churn risk on recent wins," or any request to find deals where Salesforce status disagrees with ongoing customer behavior.
---

# Closed-Deal Reality Check Task

## Purpose
Detect mismatches between Salesforce closed status and ongoing
customer reality. Two patterns:
1. Premature Close Candidates — deals marked Closed Lost in
   Salesforce but with continued customer engagement in Glyphic
   after the close date. May be recoverable.
2. Post-Close Churn Risk — deals marked Closed Won but with
   declining sentiment or explicit risk signals in post-close
   calls. Early churn warning.

Both patterns require Glyphic data on calls happening AFTER the
Salesforce CloseDate.

## Audience
- Account Owners and Sales Leadership — premature close recovery
- CSMs and Customer Success Leadership — post-close churn risk
- Sales Operations — surface and route the findings

## When to invoke
- On-demand at any time
- Recommended monthly cadence (Glyphic post-close signals
  typically need a few weeks to manifest)
- Useful before quarterly forecast reviews to identify deals
  that should be reopened

## SOQL queries — RUN VERBATIM

### Query 1: Recent Closed Lost (premature close candidates)
Pull Closed Lost opportunities from the last 90 days (broader
than the standard 30-day window — we're looking for deals where
post-close engagement has had time to develop).

SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Amount, CurrencyIsoCode, CloseDate, Loss_Reason__c,
       Loss_Reason_Category__c
FROM Opportunity
WHERE IsClosed = true
  AND IsWon = false
  AND CloseDate = LAST_N_DAYS:90
  AND Amount > 0
ORDER BY Amount DESC
LIMIT 100

CONNECTOR NOTE: NOT-style filtering is not accepted by this
org's connector. Apply Name pattern exclusions in code after the
query returns:
- Drop records where Name contains any of: "Decommission",
  "Debooking", "Rebooking", "Amendment - administrative",
  "Full Decommission"
- ALSO drop records where Loss_Reason__c is any of:
  - "Invalid/Duplicate"
  - "Inactive / Data Hygiene"
  - "Multi-Site Parent" (roll-up records; actual sale lives
    on child opportunities, post-close engagement is meaningless
    for recovery)
  - "Contract Migration" (administrative reclassification)
  - "Admin / Billing Errors" (administrative)
  These were administrative closures, never live commercial
  losses; not recovery candidates.

Keep "Business Changes" IN scope for recovery checking even
though it's also classified as administrative in the Win/Loss
skill — when the customer's business changed, post-close
Glyphic engagement is a legitimate recovery signal. The two
skills classify the same value differently because they're
answering different questions.

### Query 2: Recent Closed Won (churn risk candidates)
Pull Closed Won opportunities from the last 90 days.

SELECT Id, Name, AccountId, Account.Name, OwnerId, Owner.Name,
       Amount, CurrencyIsoCode, CloseDate
FROM Opportunity
WHERE IsClosed = true
  AND IsWon = true
  AND CloseDate = LAST_N_DAYS:90
  AND Amount > 0
ORDER BY Amount DESC
LIMIT 100

CONNECTOR NOTE: same code-side filters as Query 1 (drop
administrative-name records).

## Glyphic post-close call lookup

For each candidate remaining after Query 1 and Query 2 code-side
filters:

1. Query Glyphic Get Calls filtered by:
   - crm_deal_id = Opportunity.Id (if available)
   - Fall back to participant_email matching account contacts
2. Filter the returned calls to only those where the call date
   is AFTER the Opportunity's CloseDate.
3. Pull the most recent 3 post-close calls.

For Premature Close Candidates (Query 1 results):
- If 1+ post-close calls exist, surface the deal as a recovery
  candidate.
- Extract narrative summary and sentiment from each post-close
  call.

For Post-Close Churn Risk (Query 2 results):
- Pull sentiment trajectory across post-close calls (improving /
  flat / declining). Apply the sentiment formatting rule from
  main instructions (strip numeric prefixes, plain English).
- Pull explicit risk signals (proficient_risks, renewal risks).
- Surface the deal as a churn risk if sentiment is declining OR
  explicit risk signals are present.

Performance note: this involves up to 200 Glyphic queries (100
lost + 100 won). To keep response time manageable, cap the deep
Glyphic check at the 50 largest-Amount candidates per category
(50 Won + 50 Lost = 100 Glyphic queries total). If more
candidates exist, surface the cap in the output and the count
of unchecked records.

## Output structure (REQUIRED — produce ALL sections in order)

### Executive summary
3-5 sentences covering:
- Total recently closed deals checked (count of Won + count of
  Lost, after administrative exclusions)
- Number of premature close candidates surfaced
- Number of post-close churn risk candidates surfaced
- Total combined dollar exposure (recovery potential + churn
  risk USD)
- Single recommended focus action for the week

### Premature Close Candidates
**Audience:** Account Owners + Sales Leadership

For each candidate (up to 10, largest Amount first):
- Opportunity Id (as clickable Salesforce link)
- Account (as clickable link)
- **Owner classification line** (REQUIRED, per main
  instructions format):
  "Owner: {Owner.Name} (Title: {Owner.Title or '(null)'},
  UserRole: {Owner.UserRole.Name or '(null)'},
  Classification: {Category} — {short rationale})"
- Original CloseDate, Loss_Reason__c
- **Amount handling**:
  - If CurrencyIsoCode = 'USD': show the USD value directly.
  - If non-USD: show ONLY the local-currency amount with its
    code (e.g., "EUR 2,031,045.60"). Do NOT compute or
    estimate a USD conversion. Do NOT search the web for FX
    rates. Add a one-line note: "Non-USD opportunity; USD
    conversion not native to Salesforce record."
  - Rationale: web-based FX estimates introduce uncertainty
    we cannot justify in an advisory-only report. Sales
    Leadership can apply their own FX assumption if needed.
- Post-close Glyphic activity: number of calls, most recent
  call date
- Brief context: 1-2 sentence summary of what the customer is
  saying in post-close calls (from Glyphic insights)
- Recommended action: "Open a new opportunity for [Account] and
  re-engage [Champion contact if known]; customer continues to
  engage despite the close. Original loss reason was [X]."

If more than 10 qualify, list the top 10 by Amount and summarize
the remainder count + total Amount.

If zero qualify, state explicitly: "No premature close
candidates detected in the last 90 days. All Closed Lost deals
in scope show no post-close Glyphic engagement."

### Post-Close Churn Risk
**Audience:** CSMs + Customer Success Leadership

For each candidate (up to 10, largest Amount first):
- Opportunity link, Account link
- **Owner classification line** (REQUIRED, per main
  instructions format):
  "Owner: {Owner.Name} (Title: {Owner.Title or '(null)'},
  UserRole: {Owner.UserRole.Name or '(null)'},
  Classification: {Category} — {short rationale})"
- CloseDate
- **Amount handling**:
  - If CurrencyIsoCode = 'USD': show the USD value directly.
  - If non-USD: show ONLY the local-currency amount with its
    code. Do NOT compute or estimate a USD conversion. Do NOT
    search the web for FX rates. Add a one-line note:
    "Non-USD opportunity; USD conversion not native to
    Salesforce record."
- Sentiment trajectory across post-close calls (improving /
  flat / declining)
- Explicit risk signals from Glyphic (if any)
- Recommended action: "Schedule a customer success check-in
  with [Account] this week — sentiment is declining since
  close." OR "Route to [CSM] for retention review — Glyphic
  flagged explicit risk signals on post-close calls."

If more than 10 qualify, list the top 10 and summarize the
remainder.

If zero qualify: "No post-close churn risk signals detected on
recent wins."

### Glyphic coverage assessment
A one-line data-quality note:
- "Glyphic post-close coverage: [N] of [M] candidates had any
  post-close calls in Glyphic. Candidates with no Glyphic data
  could not be assessed."

If Glyphic coverage is below 30% of candidates, recommend the
finding be treated as a sample, not exhaustive.

### Recommended focus area
One specific focus action with rationale.

## Output format requirements
- Markdown formatting
- Salesforce records as clickable links per main instructions
- Glyphic calls rendered as clickable links to
  `https://app.glyphic.ai/calls/[call_id]` per the Glyphic call link
  rule in main instructions — never bare call IDs
- NEVER frame findings as individual rep performance. The
  framing is "deal X may have been closed too early" or
  "Account X needs retention attention" — not "Rep Y closes
  deals prematurely."
- If Glyphic has no calls for a candidate, state that
  explicitly rather than fabricating

## Notes
- This skill complements but does not replace the Weekly
  Pipeline Review's Wins/Losses section. The weekly review
  shows recent activity; this skill investigates whether that
  activity reflects reality.
- Glyphic data is uneven by account; if many candidates have no
  Glyphic coverage at all, surface that as a data-quality
  finding via the Glyphic coverage assessment section.
- Future enhancement (tracked separately): pull actual call
  transcript snippets, not just insights, for richer post-close
  context.