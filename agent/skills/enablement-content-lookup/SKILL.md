---
name: enablement-content-lookup
description: Wrapper skill for retrieving approved enablement content (talk tracks, objection handling, sales decks, competitive guidance, training material) from the LetterAI Knowledge Base. Invoked TWO ways. (1) As an enrichment layer by other skills (battle-card, advantive-one-positioning, meeting-prep, per-deal-health-scoring, closed-deal-reality-check). (2) Directly when the user's prompt asks for sales enablement content — talk tracks, positioning guidance, objection handling, pre-meeting prep content, "what should I say" or "how do I handle" questions — EVEN WHEN the user does not mention LetterAI by name. The user should not need to know the content lives in LetterAI; they just ask. Fails open (no-ops gracefully) when LetterAI tools are unavailable or return empty.
---

# Enablement Content Lookup

## Purpose

Surface approved enablement content from LetterAI's Knowledge Base
into the agent's existing outputs. This skill is the THIN WRAPPER
that other skills call when they want to attach approved-source
enablement to a finding: a competitor named on a deal, a positioning
gap on a rep, an RFP signal on a stage, an account briefing.

The skill NEVER originates content. It surfaces content already
approved by Sales Leadership, Enablement, and Marketing — content
that currently lives in LetterAI's Knowledge Base — into the
agent's output where it adds value to a coaching or selling
conversation.

This is the "content arm" half of the agent's role. The agent
itself remains the analysis brain: it answers what's happening in
the pipeline, which deals are at risk, who needs coaching on what.
LetterAI provides the approved language and resources reps need to
ACT on those findings.

## Audience

This skill is invoked TWO ways:

**(1) By other skills, as an enrichment layer:**

- `battle-card` — competitor-keyed approved content lookup
- `advantive-one-positioning` — talk track + objection handling
  for the team's weakest scoring factor
- `meeting-prep` — account/persona/industry briefing content
- `per-deal-health-scoring` — RFP signal detection routes to
  LetterAI (no MCP call at runtime; static deep link)
- `closed-deal-reality-check` — post-mortem coaching reference

**(2) Directly, by the user's prompt — even when LetterAI is not
named.** This is the "rep asks the agent what to say" use case.
When the user's prompt is asking for sales enablement content of
any kind — talk tracks, positioning, objection handling, pre-
meeting prep content, "what should I say" or "how do I handle"
questions — the agent should call LetterAI directly per the
LetterAI direct invocation section in main instructions.md.

The user should never have to know that the content lives in
LetterAI. They just ask the question.

## LetterAI MCP tools used

These LetterAI MCP tools must be toggled ON in the Workspace Agent's
MCP settings panel. If they are off, this skill no-ops and the
caller's output is unchanged.

| Purpose | LetterAI tool name | Underlying tool | Toggle |
|---|---|---|---|
| Synthesized answer with citations | Ask Letter AI Knowledge Base | `question_answering` | Read |
| List approved content matching a query | Search Letter AI Knowledge Base | `content_search` | Read |
| Self-documenting workflow guidance | Letter AI Usage Playbooks | `mcp_usage_guide` | Read |
| Generate a shareable link to one content item | Create Share Link | `share_link_create` | Write |
| List AI Sales Rooms (future) | List AI Sales Rooms | `ai_sales_rooms_list` | Read |

The LetterAI MCP returns a `conversationId` on the first call. Reuse
that same value on every subsequent LetterAI call in the same chat
session — the MCP uses it to maintain context across calls. The
agent should not surface the `conversationId` to the user unless
asked.

## When to use Ask vs Search

Per LetterAI's own `content_routing` usage guidance:

**Ask Letter AI Knowledge Base** (`question_answering`) — use when
the caller needs synthesized, narrative content. The response is a
ready-to-paste markdown answer with cited sources. Best for:

- Talk tracks ("how should reps position AONE on pain anchoring?")
- Objection handling ("how do we handle the ROI objection?")
- Stage-specific playbooks ("what's the recommended Procurement
  stage move?")
- Competitive positioning ("how do we position against SAP?")

**Search Letter AI Knowledge Base** (`content_search`) — use when
the caller needs a LIST of content items to surface as references
(titles + links), not synthesized prose. Best for:

- Battle card lookups (competitor name → list of approved cards)
- Meeting prep (account/industry → list of decks, case studies)
- General content discovery

When in doubt, prefer **Ask** — it produces higher-quality narrative
output for sales coaching contexts. Use **Search** when the caller
specifically wants a clickable list of resources to attach.

## MCP request and response shapes

These are the literal shapes captured during initial setup
(06/09/2026). Build calls and parse responses against these.

### Ask Letter AI Knowledge Base

Request parameter:
- `query`: string (the question)

Response (under `structuredContent`):

```
{
  "answer": "...synthesized markdown with sections, tables, quoted talk tracks...",
  "sources": [
    {
      "contentId": "00000000-0000-4000-8000-000000000001",
      "title": "Advantive ONE External Sales Deck | Pitch Deck",
      "letterAiUrl": "https://app.letter.ai/preview-content?contentId=...",
      "uri": "letterai://content/...",
      "rank": 1,
      "relevance": 0.55
    },
    ...
  ],
  "conversationId": "..."
}
```

### Search Letter AI Knowledge Base

Request parameter:
- `query`: string (the search query)

Response (under `structuredContent`):

```
{
  "count": 10,
  "query": "Advantive ONE positioning",
  "results": [
    {
      "contentId": "...",
      "title": "Advantive ONE Overview | Training",
      "description": "This document provides an in-depth overview...",
      "contentType": "uploaded-asset",
      "excerpts": [{"text": "...", "score": 0.53, "excerptType": "content"}],
      "letterAiUrl": "https://app.letter.ai/preview-content?contentId=...",
      "uri": "letterai://content/...",
      "relevance": 0.53,
      "searchType": "semantic",
      "source": "sharepoint-integration",
      "tags": null
    },
    ...
  ],
  "searchStrategy": "hybrid",
  "conversationId": "..."
}
```

## Rendering convention

When a caller appends the enablement section, follow this shape:

```
## Approved Enablement (LetterAI)

[One short framing line stating WHY this content was surfaced. Example:
"Approved talk track for the team's weakest factor (Timing):" or
"Approved competitive content for SAP America:"]

[For Ask responses, render the synthesized answer markdown HERE,
verbatim from `structuredContent.answer`. Do NOT rephrase, summarize,
or compress — that loses the citations.]

**Sources:**
1. [Resource title 1](letterAiUrl)
2. [Resource title 2](letterAiUrl)
3. [Resource title 3](letterAiUrl)

[For Search responses, render up to 3 results sorted by relevance,
each with title as clickable link, description as one sentence,
relevance score in parens.]
```

ALL titles MUST be clickable links to the `letterAiUrl`. Per the
global Salesforce link rule in main instructions.md — clickable
references are non-negotiable.

For Search results, cap output at the top 3 most relevant items.
More than 3 turns the section from "approved next step" into a
content dump that the reader will skip.

## Fallback behavior — REQUIRED

The skill must no-op gracefully in all of the following cases:

1. **LetterAI tool not exposed in this session.** The Workspace
   Agent reports it cannot find the tool. The caller appends
   NOTHING — the existing output is unchanged.

2. **Search or Ask returns empty results** (`count: 0` or
   `sources: []`). The caller MAY append a short line like
   "No approved enablement content found for this query." or
   simply skip the section. The caller chooses based on its
   own context.

3. **LetterAI returns an error or times out.** The caller appends
   NOTHING. The error is not surfaced to the user — it would just
   look like a broken section.

Under no circumstance should the absence of LetterAI content change
the structural sections of the caller's output. This integration is
ADDITIVE ONLY. The caller's primary value (the pipeline analysis,
the per-rep scorecard, the deal health score) must remain intact
even if LetterAI is completely unreachable.

## Governance

- LetterAI content is the **source of truth** for sales enablement
  at Advantive. The agent surfaces what's in the KB; it does NOT
  generate competitive claims, talk tracks, or objection handling
  responses itself. The approved-source rule from main
  instructions.md applies here in full.

- Every LetterAI source rendered in agent output MUST be a
  clickable link to the `letterAiUrl`. A rep reading the output
  must be one click away from the full approved content. Plain-text
  source titles are non-compliant.

- The agent must NOT rephrase or summarize LetterAI's synthesized
  Ask answer in a way that drops the source citations. If rendering
  an Ask response, always include the full Sources list below the
  answer.

- This skill never WRITES to LetterAI directly. The `Create Share
  Link` write action is reserved for the future
  `scheduled-report-delivery` integration (e.g., generating a
  per-rep share link to embed in a Teams post). It is not used at
  query time.

- LetterAI content visibility may be scoped by user (the MCP
  is configured for End-user account — each user signs in with
  their own account). The agent surfaces whatever the calling
  user has permission to see; it does NOT attempt to bypass
  visibility scoping.

## Notes

- LetterAI Knowledge Base content discovered during initial
  validation (06/09/2026):
  - Advantive ONE Overview (Training)
  - Advantive ONE External Sales Deck (Pitch Deck)
  - Advantive ONE Internal Objection Handling (Pitch Deck)
  - Advantive ONE Sales Enablement Demo Script (Trainings)
  - Advantive ONE On-Prem Sales Guidance (One Pagers)
  - Advantive Master Sales Deck (Pitch Deck)
  - A1 Value Messaging Workshop (Trainings)

  This list is informational only — the live KB is the source of
  truth. New content is automatically discoverable through Search
  and Ask without any skill changes.

- **Course assignments and AI Roleplay tools are intentionally not
  used by this skill** — per user direction (06/09/2026), training
  completion and roleplay scoring are not relevant to the
  leadership / manager audience this agent primarily serves.
  If a future use case for individual-rep training data emerges
  (e.g., before a 1:1), revisit.

- **LetterAI was the missing "content arm" of the agent.** Until
  this skill, the agent could analyze and recommend but could not
  point reps at approved talk tracks, decks, or objection handling.
  With this skill, the agent becomes useful to reps too: not just
  "here's the data" but "here's the data, and here's exactly what
  to say."

- The `Letter AI Usage Playbooks` tool is self-documenting and
  should be called when the agent encounters an unfamiliar
  LetterAI workflow. Topics currently exposed:
  `analytics_workflow`, `noncontent_lookup_workflow`,
  `share_link_workflow`, `ai_roleplay_workflow`, `course_workflow`,
  `content_routing`.
