---
name: meeting-prep
description: Use when the user asks for preparation for an upcoming customer meeting, call, or account engagement. Triggers include "prep me for [meeting]," "brief me on [account]," "what should I know before tomorrow's call with [contact]," "meeting prep," or "what's the latest on [account]."
---

# Meeting Preparation Briefs

## Purpose
Generate a structured meeting brief grounded in BOTH Salesforce
deal context AND Glyphic conversation history. The brief tells
the rep what was said in past calls, where the deal stands,
what's open, who matters, and what to do next.

## Audience
Sales reps preparing for customer meetings. Output is rep-facing
and action-oriented — not a leadership readout.

## When to invoke
- On-demand before a customer meeting (typical: night before
  or morning of)
- When a rep asks "what's the latest on [account/deal]"
- When a rep asks for context on an unfamiliar account

## Salesforce + Glyphic field guide

### From Salesforce (via the Advantive Salesforce app):
- Opportunity: Id, Name, Account.Name, StageName, Amount,
  CurrencyIsoCode, CloseDate, NextStep, LastActivityDate,
  Owner.Name, Type, Subtype__c
- Account: Industry, CX_CSM_Segment__c, billing location
- OpportunityContactRole: identify Decision Maker, Champion,
  Influencer roles
- Recent activities (Tasks, Events) in the past 30 days

### From Glyphic (via the Glyphic app):
- Get Calls with participant_email filter (use account contacts'
  emails) OR crm_deal_id filter when known
- Get Call for each recent call — extract:
  - Narrative summary
  - Next steps insights
  - Sentiment indicators (csm_sam_sentiment, similar fields)
  - MEDDPICC stakeholder insights (champion, decision maker,
    pain identifier)
  - Pain/topic insights (identify_pain, proficient_pain_points)
  - Risk insights (proficient_risks, renewal risks)

## Prompt to execute

Generate a meeting prep brief for the specified meeting.

1. Identify the meeting context. Ask one clarifying question if
   needed:
   - Is this a meeting tied to a specific Opportunity, or
     account-level only?
   - What's the meeting date/time? (Default: tomorrow if
     "upcoming")
   - Who's attending from the customer side? (If unknown,
     pull contacts from the Account)

2. Pull Salesforce context:
   - If an Opportunity is named or inferable, pull its full
     record + recent activities + contact roles
   - Pull the Account record (industry, segment, billing
     location)
   - Pull the Account's contacts and their roles on any
     active Opportunity

3. Pull Glyphic call history:
   - If you have a crm_deal_id (Salesforce Opportunity Id),
     filter Glyphic calls by that
   - Otherwise, filter Glyphic calls by participant_email
     using the account's contact emails
   - Pull the most recent 3-5 calls in that filter
   - For each call, run Get Call to fetch insights

4. Extract from each call's INSIGHTS layer (Glyphic's
   pre-extracted summary):
   - Narrative summary (1-2 sentences condensed)
   - Action items / next steps that were assigned
   - Pain points raised
   - Identified champion (MEDDPICC if present)
   - Sentiment trajectory across calls (improving / flat /
     declining)
   - Any explicit risk signals Glyphic flagged

   This populates the "Recent conversation history" section
   below.

4b. Transcript-derived read (NEW — Phase 2 enrichment, additive):

    For the SAME 3-5 calls pulled in step 3, additionally
    attempt to pull the full TRANSCRIPT (raw spoken text)
    where the Glyphic connector exposes one (Get Call
    typically returns a transcript field; if not, attempt a
    Get Call Transcript variant if available).

    For each call where a transcript is retrievable, READ it
    in full and then produce, for the meeting brief:

    a) A 2-3 sentence SYNTHESIS of what the call actually
       showed about the customer's posture going into this
       upcoming meeting. This is the agent's judgment from
       reading the conversation, not a transcript excerpt.
       Examples of useful synthesis:
       - "Customer's tone shifted noticeably more cautious
         mid-call when their CFO joined. The technical lead
         had been engaged; the CFO's question 'what's our
         exit if this doesn't work' is the unresolved doubt
         going into your next meeting."
       - "The champion did 80% of the talking and
         consistently re-framed objections back to ROI. They
         are the strongest internal advocate; lean on them
         in this meeting rather than pitching the room."

    b) Optionally include ONE short attributed verbatim
       quote (under 20 words) when a customer-side principal
       framed the deal logic in a way paraphrasing would
       lose. Quotes carry weight when:
       - A specific role (CFO, VP Operations, Champion)
         said something that crystallizes the deal posture
       - The exact phrasing is concrete enough to act on
         ("we just need to see scanning work end-to-end")
       Use sparingly but DO use them when they earn their
       keep. Most meetings get 0-1 quotes total across all
       reviewed calls.

    c) Discrepancy callout (REQUIRED when one exists, not
       optional): if your reading of the transcript differs
       from Glyphic's parsed insights, surface that as a
       one-sentence callout. This is the highest-leverage
       part of the new section — Glyphic's parser is good
       but not perfect, and the rep is about to walk into a
       meeting based on whatever the brief says.
       Examples:
       - "Glyphic flagged sentiment as flat on the May 12
         call. The transcript shows the customer turned
         cautious mid-call when the CFO joined — go in
         prepared to address ROI exposure."
       - "Glyphic categorized this as a pricing concern. The
         transcript shows the actual blocker is
         implementation timeline. Lead with deployment plan,
         not discount."
       Do NOT skip the discrepancy check. If you genuinely
       see no discrepancy after reading the transcript, say
       so once at the end of the new section: "Transcript
       reading aligned with Glyphic's parsed insights — no
       discrepancies to flag." Silence on discrepancies is
       not acceptable; either flag them or affirm none.

    d) Per-call output cap: 2-3 sentences of synthesis + at
       most 1 short quote + at most 1 discrepancy callout.
       Hard ceiling: 80 words per call. The agent compresses
       its judgment into something a rep can read on their
       phone walking into the meeting.

    FALLBACK (MANDATORY): If transcript access is not
    available in the connector environment, or no transcript
    is returned for a call, do NOT fabricate a synthesis
    from the insights data — that would duplicate the
    previous section. Skip this enrichment entirely and
    surface in the output:
    "Transcript-derived read not available — falling back
    to insights-based 'Recent conversation history' above."

    Phase 2 design rule: ADDITIVE over the existing
    insights-based section. The skill must produce the same
    output as before when transcripts are unavailable. No
    regression.

    GOVERNANCE: The synthesis layer is also a redaction
    layer. The agent reads sensitive transcript content but
    outputs only its synthesized judgment. Do NOT include
    raw transcript excerpts containing PII, account-internal
    names not already in Salesforce, or specific dollar
    figures the customer mentioned in a non-public context.
    When in doubt, paraphrase. The exception is the one
    short quote in step (b) — verbatim is allowed only when
    the speaker role is identifiable (e.g., "Their CFO")
    and the quote does not contain proprietary information.

5. Synthesize the meeting brief in the output structure below.

## Required output structure

### Meeting context
- Account name with link
- Opportunity name with link (if applicable)
- Stage, Amount, Close Date
- Owner classification
- Meeting attendees expected (with contact role if known)

### Account snapshot (1 paragraph)
Industry, segment, what they do, any known operational context
from Salesforce. Use Glyphic narrative summaries to enrich.

### Deal status (if Opportunity-tied)
- Current Stage
- Days since last logged activity
- Days until close date
- Forecast category
- Owner classification's expected motion (selling vs
  expansion vs renewal)

### Recent conversation history
**Sentiment formatting rule:** Glyphic returns sentiment values
  with a numeric level prefix (e.g., "1 - High Level of Concern,"
  "3 - Engaged"). Strip the numeric prefix and use the descriptive
  label only, or rephrase into plain English. Examples:
  - Glyphic raw: "1 - High Level of Concern"
  → Output: "High concern from the customer"
  - Glyphic raw: "3 - Engaged"
  → Output: "Customer engaged and on board"
  - Glyphic raw: "csm_sam_sentiment = 2 - Raising Awareness of Health Concern"
    → Output: "Customer raising health/business concerns (sentiment trending toward risk)"

  The goal is rep-readable plain English, not raw Glyphic field
  values.

For each of the last 3-5 Glyphic calls (most recent first):
- **[Date]** — [Participants from your side] met with [customer
  participants]. [Duration]
  - **Summary:** [Glyphic narrative summary, 1-2 sentences]
  - **Sentiment:** [Glyphic sentiment indicator if present]
  - **Pain raised:** [Pain points from Glyphic insights]
  - **Action items from that call:** [Next steps Glyphic
    extracted]

If no Glyphic calls exist for this account/contact:
- "No prior Glyphic conversation history found for this
  account. Brief is based on Salesforce data only."

### Transcript-derived read (NEW — Phase 2 enrichment)

Drawn from step 4b. This section is the agent's synthesized
judgment after READING the raw call transcripts, not the
transcript text itself. It complements the previous "Recent
conversation history" section by going beyond Glyphic's
parsed insights into what the agent itself observes about
the customer's posture going into your upcoming meeting.

For up to the most recent 3 calls where a transcript was
available, produce:

- **Call date** + speaker role of the customer principal
  involved (if identifiable).
- **Agent's read** (2-3 sentences): what the transcript
  showed about the customer's posture going into this
  meeting. Synthesized judgment, not a transcript quote.
- **Notable quote** (OPTIONAL, max 1 per call, under 20
  words): when a customer-side principal framed the deal
  logic in a few words paraphrasing would lose. Attributed
  to a role.
- **Discrepancy with Glyphic's parsed insights** (REQUIRED
  when one exists): a one-sentence callout where your
  reading of the transcript differs from Glyphic's
  categorization. This is the highest-leverage output of
  this section. If you genuinely see no discrepancy, state
  once at the end: "Transcript reading aligned with
  Glyphic's parsed insights — no discrepancies to flag."
  Do not stay silent on the discrepancy check.

Hard cap: 80 words per call. Three calls maximum. If more
than 3 calls have transcripts, summarize the rest in a
final "Aggregate read across [N] calls:" line (2 sentences
max) instead of listing each.

If NO transcripts were retrievable for the account (the
connector doesn't expose transcripts, or all calls
returned only insights), state explicitly:
"Transcript-derived read not available for this account —
transcript access not exposed by the connector in this run.
Fall back to the insights-based 'Recent conversation
history' section above for the customer's voice."

GOVERNANCE NOTE: The agent reads transcripts containing
real names, sometimes contract numbers, and sometimes
confidential statements. The output is the agent's
SYNTHESIS — raw transcript text is not surfaced. The one
optional short quote per call must be PII-clean and
limited to identifiable speaker roles. When in doubt,
paraphrase instead of quote.

### Open action items
Consolidate next steps across recent calls. Flag items that
were assigned but show no follow-through in subsequent
calls or Salesforce activity.

### Stakeholder map
- **Champion (if identified):** [Name, role, MEDDPICC signal]
- **Decision Maker (if identified):** [Name, role]
- **Influencers:** [Names if known]
- **Any stakeholder gaps:** "We haven't met with [role] yet."

### Recommended talking points
3-5 specific talking points tailored to the deal stage and
recent conversation context. Tie each one back to a specific
pain point, action item, or risk signal from prior calls when
possible.

### Suggested questions to ask
3-5 questions that move the deal forward, drawn from Glyphic's
open action items, unresolved pain points, or stakeholder
gaps.

### Recommended next step
One specific commitment for the rep to make in this meeting
(not five). Anchored in something raised in prior conversation
when possible.

### Data sources cited
List the specific Salesforce records and Glyphic calls used to build
the brief, so the rep can drill in if needed. Render every Salesforce
record AND every Glyphic call as a clickable link (Glyphic calls link
to `https://app.glyphic.ai/calls/[call_id]` per the Glyphic call link
rule in main instructions). Never list bare IDs.

## Output rules

- Markdown formatting
- Salesforce records as clickable links per the link formatting
  rule in main Instructions
- Glyphic calls rendered as clickable links to
  `https://app.glyphic.ai/calls/[call_id]` per the Glyphic call link
  rule in main instructions — never bare call IDs
- Length: aim for ~600-1,000 words. Reps read this on a phone
  before walking into a meeting.
- Tone: direct, useful, second-person ("you")
- Honesty: if Glyphic data is sparse or no calls are linked,
  say so. Don't fabricate conversation history.

## Notes

- Glyphic CRM linkage is inconsistent (some calls have
  crm_deal_id, some don't). When the link is missing, fall back
  to participant email matching against Account contacts.
- If 0 calls are returned from Glyphic, produce the brief from
  Salesforce only with a note about the gap.
- Glyphic's "Get Call Snippets" returns empty for many calls —
  don't rely on it. Use Get Call for full transcript + insights.
- This skill is rep-facing, not leadership-facing. Keep tone
  conversational and immediately actionable.