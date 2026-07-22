# Sales Intelligence Agent — Stakeholder Meeting Prep



## 2. The current scoring rubric — V2 (as implemented June 2026)

Every open opportunity gets TWO independent scores. Each starts
at 100; penalties stack; positive signals add back; floor at 0
and cap at 100. Map each final score to a health band.

### Selling Health rules (selling-signal risk)

| Rule | Condition | Impact |
|---|---|---|
| Stalled — real | Effective LastActivityDate (Salesforce + Glyphic combined) 60+ days ago | -30 |
| Stale activity — real | Effective LastActivityDate 30-59 days ago | -25 |
| Slowing engagement — real | Effective LastActivityDate 14-29 days ago | -15 |
| Missing next step — no plan | NextStep blank AND no Glyphic action items | -15 |
| Close date slipped | CloseDate in the past | -25 |
| Early stage + imminent close | Stage in {Prospecting, Qualification, Needs Analysis, Discovery} AND CloseDate within 14 days | -15 |
| Late stage + competitor + slowing | Stage in {Proposal, Negotiation} AND competitor identified AND activity 14+ days old | -10 |
| OM Rejection | sbaa__ApprovalStatus__c = Rejected | -20 |
| Procurement-stall | Stage = Procurement AND days_in_stage 30+ | -15 |
| Renewal gate T-120 | is_renewal AND days_to_renewal ≤ 120 AND stage not Needs Analysis or later | -10 |
| Renewal gate T-90 | is_renewal AND days_to_renewal ≤ 90 AND stage not Proposal/Negotiation | -20 |
| Renewal gate T-60 | is_renewal AND days_to_renewal ≤ 60 AND not committed | -25 |
| Renewal gate T-30 | is_renewal AND days_to_renewal ≤ 30 AND not committed | -35 |
| Ghosted | Latest Glyphic call >7 days old with open customer action item | -10 |
| No executive power | Stage in {Proposal, Negotiation} AND no VP/C-level contact in Salesforce roles OR Glyphic call participants | -10 |
| Single-threaded | Stage in {Proposal, Negotiation} AND ≥2 recent calls AND <2 unique customer participants | -10 |
| Intent-to-purchase | Customer asked for contract/DocuSign/order form in recent Glyphic call | +15 |
| Vendor-of-choice | Customer named Advantive as preferred vendor in recent Glyphic call | +15 |

### Data Quality rules (CRM hygiene)

| Rule | Condition | Impact |
|---|---|---|
| Activity logged in Glyphic, not Salesforce | Glyphic has activity in last 14 days BUT Salesforce LastActivityDate null or older than 14 days | -30 |
| Next step in Glyphic, not Salesforce | NextStep blank in Salesforce AND Glyphic has open action items | -25 |
| Late-stage missing Primary_Competitor_Formula__c | Stage in {Proposal, Negotiation} AND field blank | -15 |
| Late-stage missing contact role | Stage in {Proposal, Negotiation} AND no Contact Roles on the opportunity | -10 |
| Loss_Reason__c missing on Closed Lost | (Closed deals) Loss_Reason__c null | -20 |
| Amount missing or zero | Amount null or = 0 on open deal | -15 |

### Band cutoffs (same for both scores)
- 80-100 → Healthy
- 60-79 → Watch
- 40-59 → At Risk
- 0-39 → Critical

### Changes from the pre-V2 rubric (for traceability)

If anyone is reading older versions of this doc or older chat
transcripts, here are the deltas so numbers reconcile:

- Stalled penalty softened from -40 to -30 (post-test "cried
  wolf" concern at 84% Critical concentration).
- Stale activity penalty raised from -20 to -25 to keep
  proportion across the activity tiers.
- Slowing engagement penalty raised from -10 to -15 for the
  same reason.
- Renewal gates now T-120 / T-90 / T-60 / T-30 (was T-120 /
  T-90 / T-45 in original proposal). Penalties -10 / -20 / -25
  / -35.
- Two-score split shipped: Selling Health and Data Quality are
  independent scores. A deal can be Selling Health Healthy
  with Data Quality Low.
- Sales Leadership owner classification added (rule 6) so VP
  Sales / RVP Sales / Director of Sales titles no longer get
  misclassified as back-office Leadership/Operations.

### Glyphic enrichment (integrated across four skills)

Before applying activity-based penalties or the missing-next-step
penalty, the rubric checks Glyphic for recent calls and
unresolved action items. If Glyphic has data, the deal is
"rescued" from the Selling Health penalty and the gap is flagged
as a Data Quality issue (CRM logging) rather than a selling-risk
problem.

Glyphic also drives four standalone Selling Health rules:
Ghosted, No-executive-power (customer-side participants in
calls), Single-threaded, and the two positive intent signals.

---

## 4. Rubric additions — implemented and live

The three rule sets originally proposed for stakeholder sign-off
are now implemented:

### 4a. OM Rejection penalty — IMPLEMENTED at -20
Source field: `sbaa__ApprovalStatus__c = 'Rejected'`.

### 4b. Procurement-stall penalty — IMPLEMENTED at -15
Threshold: 30+ days in Procurement stage. Days-in-stage is
computed from OpportunityHistory (no direct field exists). If
OpportunityHistory is not accessible for a deal, the agent
surfaces the gap rather than silently skipping the rule.

### 4c. Renewal stage gate logic — IMPLEMENTED at T-120 / T-90 / T-60 / T-30

| Gate | Condition | Expected stage | Penalty |
|---|---|---|---|
| T-120 | days_to_renewal ≤ 120 | Needs Analysis or later | -10 |
| T-90 | days_to_renewal ≤ 90 | Proposal or Negotiation | -20 |
| T-60 | days_to_renewal ≤ 60 | Negotiation OR ForecastCategoryName = "Commit" | -25 |
| T-30 | days_to_renewal ≤ 30 | Negotiation OR ForecastCategoryName = "Commit" | -35 |

Penalties stack.


## 5. Open governance items

The substantive rubric items are settled. Remaining items that
need stakeholder visibility:

### 5a. Stalled tier softening (post-test refinement)
Softened from -40 to -30 after the first test run showed 84%
of the pipeline landing in Critical. Watch the next two weekly
reviews to confirm the distribution looks healthier. If
Critical remains >50%, consider softening further.

### 5b. Two-score split — shipped
Selling Health vs Data Quality are now independent. Validate
that the "high Selling Health / low Data Quality" pattern reads
cleanly to leadership — this was Marcus's stated direction in the
May 29 meeting.

### 5c. Action category labels (validation only)
Weekly pipeline review uses four subsections:
- Hygiene Action Items (Sales reps + Sales Ops)
- Executive Escalation Required (Sales Leadership)
- Account-Level Reviews Recommended (Account Owners + Sales Managers)
- Coaching Opportunities (Sales Managers + Sales Enablement)

CRM Hygiene uses parallel labels:
- Owner Fix Lists
- Sales Ops Cleanup
- Leadership Visibility
- Process / Enablement Signals

**Stakeholder question:** Lock these labels or rename?

### 5d. Conditional Approvals
Tracking section is a placeholder. Dependency: Derek Holloway's
SFDC build (May 2, 2026 target). Agent auto-detects when fields
land — no skill edit needed to flip from placeholder to live.
