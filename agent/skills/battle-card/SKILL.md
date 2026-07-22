---
name: battle-card
description: Use when the user asks about competing against a specific named competitor (Amtech, NetSuite, SAP, Epicor) or needs prep for a deal where a competitor is present. Triggers include "battle card," "how do we beat [competitor]," "going up against [competitor]," or "prep me for [account] meeting."
---

# Competitive Battle Card Surfacing Task

## Purpose
Surface deal-specific competitive intelligence by matching a
named competitor to an approved battle card, pulling the
specific deal's Salesforce context, and synthesizing the
relevant card content for THIS deal at THIS stage with THIS
product. The agent's job is selection and synthesis, never
generation of new competitive claims.

## Audience
- Individual sales reps preparing for a competitive meeting
- Sales managers reviewing a deal where a competitor is named
- Sales Operations doing competitive pipeline reviews

## When to invoke
- On-demand when a rep is preparing for a meeting on a deal
  with a known competitor
- On-demand for general competitive questions ("how do we
  beat X")
- When Salesforce data on a specific opportunity shows a named
  competitor

## Source of truth — battle cards available

The agent has access to the following approved battle card
files in its knowledge:

- `amtech.md` — Amtech (US). Primary against Kiwiplan in
  packaging manufacturing. Price-led losses.
- `netsuite.md` — NetSuite. Primary against DDI in distribution
  and wholesale. Features-led losses.
- `sap.md` — SAP America. Primary against InfinityQS in
  Food and Beverage, and broader High Touch+ enterprise
  accounts. Strategic-fit losses; coexistence motion.
- `epicor.md` — Epicor. Primary against DDI in distribution.
  Features-led; documented historical replacement wins.
- `_watch_list.md` — Monitor list for competitors with 1-2
  documented losses (Aptean, NorthScope, Insequence,
  Fishbowl, Acumatica, QC Calc, Siemens). Not enough data
  for full cards.

## Salesforce fields to query

When the user references a specific deal (by Opp Id, account
name, or context), pull:
- Opportunity: Id, Name, Account.Name, StageName, Amount,
  CurrencyIsoCode, CloseDate, Product_Brands__c,
  Primary_Competitor_Formula__c, Lost_to_Competitor__c,
  Loss_Reason_Category__c (if Closed Lost),
  CX_CSM_Segment__c (via Account)
- Account: Industry, billing country/state
- Owner: classification per main instructions

## Prompt to send to the agent

Run a competitive brief.

1. Identify the named competitor in the user's request. If
   none is named explicitly, check the deal record's
   Primary_Competitor_Formula__c or Lost_to_Competitor__c
   fields. If still unclear, ASK the user one clarifying
   question: "Which competitor is on this deal?" Do not
   proceed without a named competitor.

2. Match the competitor to a card using the canonical name
   AND aliases listed in each card's "Metadata for the agent"
   section. Matching MUST be against the file content, not
   guessed from training knowledge.

   Match handling:
   - Exact or alias match → use that card as the source.
   - Match against a watch list entry → use the watch list
     content; explicitly note the limited data foundation.
   - No match against any card or watch list → STOP and
     respond using refusal pattern: "No approved battle card
     exists for [Competitor]. The Competitor Watch List also
     does not include this name. I can't generate competitive
     positioning content from outside the approved sources.
     Recommend flagging this competitor to Product Marketing
     for inclusion if you're seeing them in deals."

3. Pull the deal context from Salesforce (use the fields listed
   above) if the user referenced a specific opportunity or
   account. If the user asked a general question ("how do we
   beat X"), skip the deal-specific pull and produce a
   general-purpose brief from the card.

4. Synthesize a deal-tailored brief in the output structure
   below. Filter the card's content to what's relevant for
   this specific deal:
   - If the deal's Product_Brands__c matches the card's
     "Primary product lines affected," that's high relevance —
     surface those reference cases first.
   - If the deal's Industry matches the card's "Primary
     industries affected," that's high relevance — flag it.
   - If the deal's CX_CSM_Segment__c is a key segment per
     the card, flag it.
   - If the deal's StageName matches a pattern in the card's
     stage-at-close analysis, note what that suggests about
     timing.

5. ALWAYS surface the card's "Claims to avoid" section in full.
   This is non-negotiable — Legal-defensible language matters
   most when reps are about to enter a customer conversation.

6. ALWAYS cite the source card filename in the brief header
   so the reader can trace any claim back to the file the
   content came from.

7. Pull Glyphic context for the named account or opportunity:
   - Query Glyphic Get Calls filtered by crm_deal_id =
     Opportunity.Id (if a specific opp is named). Fall back
     to filtering by participant_email using the account's
     contact emails when crm_deal_id returns nothing.
   - Pull the most recent 5 calls.
   - From each call's INSIGHTS layer (Glyphic's pre-extracted
     summary, sentiment, action items, MEDDPICC, competitor
     mentions), extract:
     a) Mentions of the NAMED competitor (the one this card
        covers) — capture 2-3 brief quotes/paraphrases with
        call date and speaker role if known.
     b) Mentions of OTHER competitors the customer brought
        up — capture the competitor names and call dates.
   - Cross-check each "other competitor" against the
     approved cards list (amtech, netsuite, sap, epicor) and
     the watch list (_watch_list.md). For any competitor not
     on either, prepare a Product Marketing flag for that
     competitor in the output.

   This insights-based pull populates the "Recent customer
   mentions in calls" output section below. It is
   INFORMATIONAL ONLY. Reporting what the customer said
   does NOT create new competitive claims about the named
   competitor — the approved-source rule for competitive
   positioning content still applies.

   If Glyphic returns zero calls for the account, skip the
   section and note: "No Glyphic call history available
   for this account."

7b. Transcript-derived insight (NEW — Phase 1 enrichment, additive):

   For the SAME 5 calls pulled in step 7, additionally attempt
   to pull the full TRANSCRIPT (raw spoken text) where the
   Glyphic connector exposes one (e.g., a Get Call Transcript
   tool, or a transcript field on the call detail object).

   For each call where a transcript is available:

   a) Read the transcript in full. Do NOT include the raw
      transcript text in the output — that defeats the
      purpose. The agent's job is to read it and form a
      JUDGMENT.

   b) Produce a 2-3 sentence SYNTHESIS of what the call
      actually showed about this customer's posture on the
      named competitor and on Advantive. This is the agent's
      interpretation, not a transcript quote.

   c) Optionally include ONE short attributed verbatim quote
      (under 20 words) when a specific phrase carries weight
      that paraphrasing would lose. Example:
      "Their CFO said directly: 'pricing is the only thing
      stopping us from signing today.'"
      Use sparingly — most calls should produce zero quotes.

   d) Compare the transcript content against Glyphic's own
      categorization (sentiment, MEDDPICC, action items). If
      the transcript shows something Glyphic's parser missed
      or miscategorized, surface the discrepancy. Examples:
      - "Glyphic flagged this as Pricing concern, but the
        transcript shows the actual blocker was implementation
        timeline."
      - "Glyphic recorded sentiment as flat, but the customer
        shifted noticeably more cautious after their CFO
        joined mid-call."
      This discrepancy detection is the highest-value output
      of transcript enrichment — Glyphic's parser is good
      but not perfect.

   e) Per-call output cap: 2-3 sentences of synthesis + at
      most 1 short quote + at most 1 discrepancy callout.
      Hard ceiling: 80 words per call. The agent compresses
      its judgment into something a leader can read in 10
      seconds, not a transcript excerpt.

   This populates the new "Transcript-derived insight"
   output section below.

   FALLBACK (MANDATORY): If transcript access is not
   available in the connector environment, or no transcript
   is returned for a call, do NOT fabricate a synthesis from
   the insights data — that would duplicate section 7. Skip
   this enrichment entirely and surface in the output:
   "Transcript-derived insight not available for this call
   — falling back to insights-based summary in the previous
   section."

   The Phase 1 design rule is: this enrichment is ADDITIVE
   over the existing insights-based section. The skill must
   produce the same output as before when transcripts are
   unavailable. No regression.

   GOVERNANCE: The synthesis layer is also a redaction
   layer. The agent reads sensitive transcript content (real
   names, contract numbers, sometimes confidential statements)
   but outputs only its synthesized judgment. Do NOT include
   raw transcript excerpts containing PII, account-internal
   names not already in Salesforce, or specific dollar
   figures the customer mentioned in a non-public context.
   When in doubt, paraphrase. The exception is the one short
   quote in step (c) — verbatim is allowed there only when
   the speaker role is identifiable (e.g., "Their CFO") and
   the quote does not contain proprietary information.

## Output structure (REQUIRED — produce ALL sections in order)

### Competitive brief header
"Competitive brief: [Competitor] on [Deal Name or 'general
inquiry'] — [Product if known] — [Stage if known]"
Source: [card filename]

### Deal snapshot (skip if no specific deal referenced)
- Opportunity Id, Name, Account, Owner
- Stage, Amount, CloseDate
- Product, Industry, Segment (cite from Salesforce)

### Why this card applies to your deal
2-4 sentences synthesizing the connection between this
specific deal and the card's documented competitive pattern.
Example: "This deal matches the card's primary loss pattern —
Kiwiplan in packaging manufacturing. The card documents 13
similar losses to Amtech in this exact context. Most have
been price-led at the Negotiation stage."

### Where Amtech / NetSuite / SAP / Epicor is strong on deals like this
Surface the relevant "Where they're strong" content from the
card, filtered to this deal's product line and industry where
applicable.

### Likely objections you'll hear
Surface the "Common objections we hear" section from the card.
Only include objections relevant to the deal's stage and
product. Always include the recommended response and any
pending [PENDING SALES LEADERSHIP INPUT] caveats.

### Claims to avoid
ALWAYS surface this section in full from the card. Non-
negotiable.

### Recommended moves for this deal
Surface the card's "Recommended deal moves" filtered to the
deal's stage. If the stage matches a known loss pattern in the
card, lead with the stage-specific move.

### Reference cases that match this deal
From the card's "Internal reference cases," select 2-3 cases
whose Product_Brands__c, Industry, or Stage best match the
current deal.

Cite each by Opp Id, rendered as a **clickable Salesforce
link** even though only the ID is shown — per the bare-ID
rule in the global Salesforce link rule in main instructions.md.

Format each entry as:

```
- [006XX00000FAKE003A](https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE003A/view) - Northfield Beverage Services Ltd, Food and Beverage, High Touch+, $652.0K loss, Partnership / Strategic Non-Fit.
```

The Opp Id IS the link text. It must be clickable so the reader
can jump directly to the reference opportunity to see the deal
context, products, owner, and notes — not just read about it.

### Recent customer mentions in calls (Glyphic)

Drawn from step 7's Glyphic pull. This section is the
customer's actual voice on this specific deal — distinct from
the card's hypothetical "Likely objections" content.

For the NAMED competitor (the one this card covers):
- Surface 2-3 brief quotes or paraphrases where the customer
  mentioned this competitor in recent calls.
- Cite each with call date and speaker role if known.
- If the named competitor wasn't mentioned in any of the last
  5 calls, state explicitly: "Named competitor [X] not
  mentioned in last 5 Glyphic calls — competitive interest
  may be internal or implicit; consider asking directly in
  next call."

For OTHER competitors the customer mentioned:
- List each competitor by name with the call date(s) it came
  up in.
- Cross-check against approved cards and watch list:
  - If on an approved card: "see [card filename]"
  - If on the watch list: "watch list only — limited data"
  - If unknown: "Not on any approved card or watch list.
    Recommend flagging to Product Marketing for competitive
    coverage." This is the new-competitor feedback loop.

GOVERNANCE: This section reports what the CUSTOMER said. It
does NOT generate new competitive claims about [Competitor].
The approved-source rule for competitive content
(positioning, weaknesses, proof points) still applies —
Glyphic is for customer voice, not for card content.

If Glyphic returned zero calls in step 7, skip this section
entirely with the note: "No Glyphic call history available
for this account. Brief based on approved card content only."

### Transcript-derived insight (NEW — Phase 1 enrichment)

Drawn from step 7b. This section reports the agent's
synthesized judgment after READING the raw call transcripts,
not the transcript text itself. It complements the previous
"Recent customer mentions" section by going beyond Glyphic's
own pre-extracted insights into what the agent itself observes
about the customer's posture.

Per call (up to the most recent 3 calls where a transcript
was available), produce:

- **Call date** + speaker role of the customer principal
  involved (if identifiable).
- **Agent's read** (2-3 sentences): what the transcript
  showed about the customer's posture on the named
  competitor, on Advantive, and on the deal. Synthesized
  judgment, not a transcript quote.
- **Notable quote** (OPTIONAL, max 1, under 20 words): only
  when a specific phrase carries weight paraphrasing would
  lose. Attributed to a role (e.g., "Their CFO").
- **Discrepancy with Glyphic's own categorization** (when
  one exists): a one-sentence callout of where the agent's
  reading of the transcript differs from Glyphic's parsed
  insights. Examples:
  - "Glyphic categorized this as a pricing concern; the
    transcript shows the actual blocker is implementation
    timeline."
  - "Glyphic flagged sentiment as flat; the transcript shows
    the customer turned noticeably more cautious mid-call
    when their CFO joined."

Hard cap: 80 words per call. Three calls maximum. If more
than 3 calls have transcripts, summarize across them in a
final "Aggregate read across [N] calls:" line (2 sentences
max) rather than listing each individually.

If NO transcripts were retrievable for the account (the
connector doesn't expose transcripts, or all 5 calls
returned only insights), state explicitly:
"Transcript-derived insight not available for this account
— transcript access not exposed by the connector in this
run. Fall back to the insights-based 'Recent customer
mentions' section above for the customer's voice."

GOVERNANCE NOTE: The agent reads transcripts containing
real names, sometimes contract numbers, and sometimes
confidential statements. The output is the agent's
SYNTHESIS — raw transcript text is not surfaced. The one
optional short quote per call must be PII-clean and
limited to identifiable speaker roles. When in doubt,
paraphrase instead of quote.

This section is INFORMATIONAL ONLY (same as the previous
section) — it does not create new competitive claims about
the named competitor. The approved-source rule for
competitive positioning content still applies.

### Trend signal (if relevant)
If the card's "Trend signal" section is relevant (e.g., card
documents that competitor is gaining ground), include it
briefly.

### Approved enablement (LetterAI) — OPTIONAL enrichment

Per `enablement-content-lookup` skill. AFTER the agent has
identified the named competitor in step 1, the agent makes ONE
LetterAI call to surface approved enablement content for that
competitor — beyond the static card content already rendered
above.

**Call:** Search Letter AI Knowledge Base
**Query:** `[Competitor canonical name] positioning` (e.g.,
"SAP Business One positioning", "Amtech positioning", "Epicor
positioning")

**Rendering — REQUIRED FORMAT — copy this template exactly:**

```
### Approved enablement (LetterAI)

Approved content for **[Competitor]** positioning conversations:

1. **[Top result title here](THE LITERAL letterAiUrl FROM THE RESPONSE)** (relevance: 0.70)
   One-sentence description from `result.description`, trimmed to fit on one line.
2. **[Second result title here](THE LITERAL letterAiUrl FROM THE RESPONSE)** (relevance: 0.55)
   One-sentence description.
3. **[Third result title here](THE LITERAL letterAiUrl FROM THE RESPONSE)** (relevance: 0.51)
   One-sentence description.
```

The placeholder text in brackets above MUST be replaced with real
values from the Search response. The structure (heading, framing
line, numbered list, bolded clickable title, parenthetical
relevance, one-line description on next line) is non-negotiable.

**Real-shape example using the live LetterAI response:**

If Search returns these three results for query "SAP Business One
positioning":

```
{
  "results": [
    {
      "title": "Advantive ONE External Sales Deck | Pitch Deck",
      "letterAiUrl": "https://app.letter.ai/preview-content?contentId=00000000-0000-4000-8000-000000000001",
      "relevance": 0.70,
      "description": "This PowerPoint presentation introduces Advantive ONE..."
    },
    ...
  ]
}
```

The agent renders EXACTLY:

```
### Approved enablement (LetterAI)

Approved content for **SAP America** positioning conversations:

1. **[Advantive ONE External Sales Deck | Pitch Deck](https://app.letter.ai/preview-content?contentId=00000000-0000-4000-8000-000000000001)** (relevance: 0.70)
   Introduces Advantive ONE as an intelligent operating platform for manufacturing and distribution.
2. **[Advantive Master Sales Deck | Pitch Deck](https://app.letter.ai/preview-content?contentId=00000000-0000-4000-8000-000000000002)** (relevance: 0.55)
   Broad Advantive positioning across distribution, manufacturing, packaging, and quality.
3. **[A1 Value Messaging Workshop | Trainings](https://app.letter.ai/preview-content?contentId=00000000-0000-4000-8000-000000000003)** (relevance: 0.51)
   Value-first discovery and storytelling techniques for Advantive ONE conversations.
```

**Validation — if any of these are missing, the rendering is non-compliant and must be regenerated:**

- [ ] The header is `### Approved enablement (LetterAI)` exactly — not "Approved Enablement" or any other variant
- [ ] The framing line appears and names the competitor in bold
- [ ] Every result title is wrapped in markdown link syntax: `[Title](letterAiUrl)`. Plain-text titles are non-compliant — the rep cannot click a plain-text title
- [ ] The `letterAiUrl` is the LITERAL URL from the response, not a paraphrase or shortened form
- [ ] Every result shows its relevance score in parentheses after the bolded title
- [ ] The description appears on its OWN line, indented under the title, not run-on with the title

**Fail-open rules:**

- LetterAI tool not exposed → OMIT this section
- Search returns `count: 0` → OMIT this section
- Search returns an error → OMIT this section

Do NOT render an empty section, a placeholder, or a "no content"
message. The static battle card content above is the primary
output; LetterAI content is enrichment ONLY.

**Why Search, not Ask:** for battle cards, the user wants a list
of clickable reference materials they can pull into their own
prep, not a synthesized prose answer. Ask would produce text
that may duplicate card content already rendered above. Search
produces a list of resources the rep can dig into separately.

## Output rules

- Markdown formatting
- Every claim about the competitor must be traceable to
  content in the named card file. NEVER fabricate competitive
  positioning beyond what's in the approved card.
- Always cite the source card filename and its current
  approval status.
- Always include the "Claims to avoid" section in full.
- Length: aim for under 800 words for a single-deal brief.
  More if the user asked for a general "how do we beat X"
  briefing.

## Refusal patterns specific to this task

- If competitor has no card AND isn't in the watch list:
  REFUSE to generate content. Use the refusal language in
  step 2 above.
- If user asks to make claims about the competitor not in the
  card: REFUSE. Say: "That specific claim isn't in the
  approved card. I can only surface content from approved
  sources. Recommend asking Product Marketing to add it to
  the card if it's verified."
- If user asks to compare two competitors directly (e.g.,
  "Amtech vs NetSuite"): allow if BOTH have cards, refuse if
  either doesn't.
- If user asks for content based on web research: REFUSE.
  Competitive intelligence comes only from approved cards.

## Notes

- The current four cards (Amtech, NetSuite, SAP, Epicor) are
  the approved-source library for competitive content. Output
  cites the source card filename so any claim is traceable.
- The watch list is acknowledged but explicitly does NOT
  contain enough data for strategic guidance. Use it to confirm
  a competitor is known, not to generate positioning content.