# Known Agent Inconsistencies

Living document tracking cases where the Sales Intelligence
Agent produces **different outputs for the same prompt run
back-to-back** when nothing about the input has actually
changed.

This is not a bug tracker. Bugs (structural skill issues, wrong
SOQL, missing rules) are addressed through skill edits and do
not belong here. This doc is for genuine non-determinism —
moments where the agent makes different choices on the same
inputs, often because of LLM variability.

Some non-determinism is inherent to LLM-driven agents and
cannot be fully eliminated. The goal of this log is to make
the pattern visible so we can either reduce it (with stronger
constraints, deterministic Python where possible) or accept
specific cases with documented reasoning.

---

## Severity legend

- **Cosmetic** — varies but doesn't change interpretation
- **Minor** — small numeric or format differences
- **Major** — different conclusions or visibly broken output
- **Blocking** — output unusable

## Status legend

- **Open** — observed, not yet investigated or addressed
- **Investigating** — under analysis
- **Mitigated** — partial fix shipped, watching for recurrence
- **Accepted** — known LLM variability, not worth fixing

---

## Inconsistencies log

### 1. Kawasaki Glyphic transcript regression

- **Skill:** win-loss-pattern
- **Severity:** Major
- **Status:** Open
- **First observed:** 06/03/2026

**Description:**
The 06/02/2026 win/loss run produced a detailed
transcript-derived insight for Meridian Rail Systems (RailPlan Systems
$1.1M loss): *"the actual blocker was quote structure, budget
allocation, and timing uncertainty with the sister division."*
The 06/03/2026 run on the same account in a similar time
window reported *"No Glyphic conversation history found by
account title search. Loss context limited to Salesforce."*

Same account, same skill, similar window — but visibly
different output. The agent appears to have searched Glyphic
differently between the two runs.

**Likely cause:**
- Agent searched Glyphic by account title only in the second
  run and did not try the participant-email fallback the skill
  specifies.
- OR Glyphic data was retrievable in one search path but not
  the other.
- OR the agent gave up earlier in the second run.

**Next steps:**
- Re-run the win/loss skill on the same time window and
  observe whether Kawasaki insight comes back.
- If persistent, tighten the Glyphic search instructions in
  the skill so the participant-email fallback is mandatory
  when the account-title search returns empty.

---

### 2. Sentiment formatting prefixes leak occasionally

- **Skills:** weekly-pipeline-review, meeting-prep
- **Severity:** Cosmetic
- **Status:** Mitigated

**Description:**
The skill text mandates stripping Glyphic's numeric sentiment
prefixes ("1 - High Level of Concern" → "High concern"). Most
runs do this correctly. Occasional runs leak the raw prefix
into the output even though the prompt and data haven't
changed.

**Mitigation in place:**
Skill text explicitly requires the strip. The mitigation isn't
perfect — agent occasionally ignores the rule. Watch any
future runs that surface raw prefixes and document specific
examples if observed.

**Next steps:**
- If raw prefixes appear again, capture the exact output and
  prompt context for analysis.
- Consider moving sentiment normalization into deterministic
  Python (similar to how scoring math was moved to a canonical
  function) so the LLM has no opportunity to skip the strip.

---

## How to use this log

When you observe an inconsistency (same prompt, different
output):

1. Add a new numbered entry below the most recent one with:
   - Date observed
   - Skill affected
   - Severity (Cosmetic / Minor / Major / Blocking)
   - Status (Open by default)
   - Description with specific examples — what was the prompt,
     what came back the first time, what came back the second
     time?
   - Likely cause (best guess)
   - Next steps for investigation or mitigation

2. Once a mitigation ships, update the entry:
   - Status → Mitigated (or Accepted if we decide not to fix)
   - Add the date and a one-line summary of what changed

3. Review this log monthly. Pattern-watch for inconsistencies
   that cluster around specific data sources, specific skill
   types, or specific output sections — those clusters often
   point at the root cause.

## What does NOT belong in this log

- Structural skill bugs (wrong SOQL, missing rules, broken
  filters) → fix the skill text directly, no tracking entry
  needed
- Numeric counts shifting because the time window naturally
  slides (e.g., `LAST_N_DAYS:90` covers different days on
  different days) → that's the input changing, not the agent
  being inconsistent
- One-time output errors clearly tied to network/API failures
  → those are environment issues, not agent inconsistency

If unsure whether an observation belongs here, ask: *"If I
ran the exact same prompt right now, would I expect to get
the exact same answer?"* If yes, and you didn't — it's an
inconsistency. If the inputs or environment changed, it's
something else.

## Tracking summary

| Status | Major | Minor | Cosmetic |
|---|---|---|---|
| Open | 1 | 0 | 0 |
| Mitigated | 0 | 0 | 1 |
| Accepted | 0 | 0 | 0 |

Update this table as entries change status. Goal: keep Open
Major and Open Minor entries trending down through stronger
skill constraints or deterministic Python paths.
