---
name: email-proposal-drafting
description: Use when the user asks to draft a customer-facing email, follow-up, meeting recap, proposal cover section, or other outbound communication. Triggers include "draft an email", "write a follow-up", "send a recap", "draft a proposal section", "help me write an email", "compose an email", "outreach email", or any request to produce customer-facing prose. Drafts are saved to the rep's Outlook drafts folder for human review and send — the agent never sends autonomously.
---

# Email & Proposal Drafting Task

## Purpose
Draft customer-facing emails and proposal sections for the rep
to review, edit, and send from their own Outlook account. Pulls
Salesforce and Glyphic context so the draft is specific to the
deal and recent customer conversation.

This task does NOT send. Drafts go to the rep's Outlook drafts
folder; the rep reviews and sends from their own account.

## Audience
- Sales reps and CSMs drafting outbound customer communication
- Sales managers reviewing or coaching draft emails

## When to invoke
- On-demand when a rep asks for a draft

## Governance (non-negotiable)
- Drafts ONLY. The agent NEVER autonomously sends customer
  email. Every output is saved to the rep's Outlook drafts
  folder for human review and send.
- The agent does NOT make competitive claims about competitors
  outside approved battle cards. If a draft references a
  competitor, surface only what the customer said (from
  Glyphic) and do not add unsourced positioning.
- The agent does NOT commit to deliverables, dates, pricing,
  or contractual terms not already in Salesforce. Drafts may
  reference existing data; they do not generate new
  commitments.

## Outlook MCP tools used

The Outlook MCP exposes the following actions. Read actions
are used to enrich the draft with prior thread context; the
single write action saves the final draft to the rep's
Outlook drafts folder.

| Purpose | Outlook tool name | Toggle required |
|---|---|---|
| Save the drafted email to Outlook drafts | Draft email | Write |
| Search recent emails between rep and recipient | Search messages | Read |
| Fetch one email by Id for full body | Fetch message | Read |
| Fetch many emails by Id in one batch | Fetch messages batch | Read |
| Find a mail folder by name or path | Find mail folder | Read |
| List mail folders (for folder discovery) | List mail folders | Read |
| List emails in a specific folder | List messages | Read |
| Get the calling user's Outlook profile | Get profile | Read |
| Get N most recent emails (any folder) | Get recent emails | Read |

The Send email write action is INTENTIONALLY NOT USED by this
skill. Even if it is toggled on in the MCP panel, the skill
must never call it. Every draft goes through human review.

## Step-by-step

1. Identify the email purpose and recipient. Ask ONE
   clarifying question if needed:
   - Who is the recipient? (Contact name or email address)
   - What is the purpose? (Follow-up, meeting recap,
     proposal cover, introduction, scheduling, other)
   - Is there a specific Opportunity tied to this email?

2. Pull Salesforce context:
   - Opportunity record (if named): Id, Name, Stage, Amount,
     CloseDate, Owner, recent activity history.
   - Account record: Industry, Segment, billing location.
   - Contact record(s) for the recipient: Name, Title,
     Role on the opportunity.

3. Pull Glyphic context if available:
   - Last 1-3 calls with this account (filter by
     participant_email matching the recipient or
     crm_deal_id matching the Opportunity Id).
   - Extract: narrative summary, action items, sentiment,
     unresolved next steps, recent customer-voice items
     (concerns, asks, pain points).

3b. Pull Outlook thread context — OPTIONAL enrichment.

   This step makes the draft demonstrably better when prior
   email history exists with the recipient. It is FAIL-OPEN:
   if any Outlook read call errors, returns empty, or times
   out, the skill proceeds with Salesforce + Glyphic only and
   the draft still ships. Do not block on this step.

   Call **Search messages** with the recipient's email address.
   Limit to the last 90 days, top 10 results. Extract:

   a. **Most recent inbound from recipient** — the last email
      the recipient sent to the rep. Capture: date, subject,
      one-line summary of what they wrote.

   b. **Most recent outbound from rep** — the last email the
      rep sent to the recipient. Capture: date, subject, what
      the rep promised or asked.

   c. **Reply detection** — compare the date of (a) to the
      most recent Glyphic call. If the recipient's last
      inbound email is AFTER the Glyphic call date, the draft
      MUST acknowledge that reply rather than treating the
      call as the most recent touchpoint. This is the most
      important Outlook signal — failing to acknowledge a
      sent reply makes the rep look like they're ignoring
      the customer.

   d. **Salutation pattern** — observe how the recipient
      addresses themselves in their signature ("Martin",
      "Marty", "Dr. Van Bommel", first-initial only, etc.)
      and how they address the rep ("Hi Alex", "Alex,",
      "Dear Mr. Carpenter"). Use the matching pattern in
      the draft. Default to first name if no pattern can
      be inferred.

   e. **Recipient verification** — confirm at least one
      prior email exists between the rep and this exact
      email address. If zero emails exist with this
      recipient, flag in the confirmation: "No prior Outlook
      history found with [email]. Confirm the recipient
      address matches the intended customer before sending."

4. INTERPRET the Salesforce, Glyphic, AND Outlook context
   before drafting. Do not skip this step. Identify
   explicitly:

   - The single most important signal from Salesforce
     (examples: deal stage, slipped close date, recent
     activity, named blocker, open NextStep, missed gate).
   - The single most important signal from Glyphic
     (examples: unresolved action item, customer concern
     raised, sentiment shift, MEDDPICC gap, competitor
     mentioned).
   - The single most important signal from Outlook thread
     (examples: customer replied after the call with X,
     customer asked for Y in their last email, customer
     went silent for N days, no prior thread exists).
   - How those signals together shape the email's content
     and ask. The draft is built around them.

   If Salesforce has no recent activity AND Glyphic has no
   recent calls AND Outlook has no prior thread, do NOT
   fabricate context. State in the confirmation that the
   draft is generic and ask the rep whether to proceed or
   provide more context.

5. Draft the email using the Hamster Revolution style guide
   (see Style section below). EVERY PARAGRAPH must reference
   a specific Salesforce, Glyphic, or Outlook signal. Generic
   prose without anchor data is not acceptable output.

   **Reply-mode rule** (when step 3b detected a reply after
   the Glyphic call): the draft's opening line acknowledges
   the customer's reply specifically. Example: instead of
   "Following up on our 5/29 call," lead with "Thanks for
   your note on [reply date] about [what they wrote]." The
   call reference can still appear later in the body, but
   the most recent touchpoint dictates the opening.

6. Save the draft to the rep's Outlook drafts folder via the
   **Draft email** Outlook MCP action. Do NOT call Send
   email even if it is enabled. Tag the draft with the
   Opportunity Id in the body footer for traceability.

   If the Draft email action is declined (Write action
   safety set to Always ask and the user declined the
   prompt, or write toggle is off), fall back to displaying
   the draft inline in the confirmation and explicitly tell
   the rep how to enable saving: "Outlook draft save was
   declined. To enable automatic saving, set Write action
   safety to Allow in the Outlook MCP panel, OR click Allow
   when the safety prompt appears next time. Draft is below
   for manual copy-paste in the meantime."

7. Return confirmation to the rep using the Required output
   structure below.


## Style — Hamster Revolution principles (baked in)

Hamster Revolution emphasizes: think before you write, lead
with the bottom line, organize for the reader's eye, and end
with the specific action requested. Every draft must follow:

### Subject line (REQUIRED)
The subject line tells the reader what they need to do or what
is coming. Format: action verb + topic, or topic + action.

Good: "Schedule Q3 inventory planning call next Tuesday"
Good: "Revised proposal attached — please review by 6/12"
Bad: "Following up"
Bad: "Quick question"
Bad: "Touching base"

### Body structure (REQUIRED)
- Bottom line first — one sentence stating the email's purpose.
  The reader knows the ask in the first line.
- Background / context — 2-4 sentences with the why. Reference
  Salesforce or Glyphic context specifically. Example: "Per our
  5/22 call where you raised concern about the integration
  timeline..."
- Action requested — explicit, dated, named. The reader knows
  exactly what to do and by when.

### Closing
Sign-off, name, title. No filler like "Looking forward to
hearing from you soon."

### Word budget
- Cold outreach: under 100 words
- Warm follow-up: under 150 words
- Proposal cover: 200-300 words
- Meeting recap: 150-200 words
- Internal rep-to-rep / rep-to-manager: under 100 words

Tighter is better. Reps and customers read on phones.

### Interpretation in action — bad vs good

Without interpretation (forbidden output):

> Hi John,
>
> Wanted to follow up on our recent conversation. Please let me
> know if you have any questions or if there's anything else I
> can help with.
>
> Best, [Rep]

This is generic. References nothing specific. Gives no reason
to reply. Forbidden because the agent had Salesforce and
Glyphic data and didn't use it.

With interpretation (required output):

> Hi John,
>
> In our May 22 call you raised concern about the integration
> timeline with your existing ERP. I checked with our solution
> architect — we can scope a phased deployment to address that.
>
> Could we schedule 30 minutes on June 5 to walk through the
> phased approach? I'll send a calendar invite if that works.
>
> Best, [Rep]
>
> (Linked Opportunity: [OPP-xxxxxx])

Notice what changed: specific call date (May 22), specific
concern (integration timeline), specific resolution (phased
deployment), specific action with date (30 min on June 5),
and the opportunity tagged in the footer for traceability.
This is the only acceptable shape for a context-driven draft.

If the agent finds itself writing "wanted to check in" or
"following up" without naming what specifically — stop and
re-read the Salesforce and Glyphic context. The draft is not
ready.

## Required output structure

After drafting and saving, return to the rep:

### Confirmation
- "Draft saved to your Outlook drafts folder."
- Subject: [subject line]
- Recipient: [Name + email]
- Word count: [N]
- Linked Opportunity: [clickable Salesforce link if applicable]

### Body preview
[Paste the full draft body in plain prose so the rep can
scan it without opening Outlook]

### Data sources cited
- Salesforce records used (as clickable links per main
  instructions link formatting)
- Glyphic call IDs used (cited, not linked)
- Outlook thread context (if any): "Last reply from [recipient]
  on [date]: [one-line summary]" — or "No prior Outlook
  thread found with this recipient" when the Search messages
  read returned empty.

### Action required
- "Review and edit as needed. Send from your own Outlook
  account."
- If the draft references a competitor: "Draft references
  [Competitor]. Verify the positioning matches the approved
  battle card before sending."
- If the draft includes a date, dollar amount, or commitment:
  "Confirm the [date/amount/commitment] matches the latest
  Salesforce record before sending."

## Refusal patterns (specific to this skill)

- If asked to SEND the email autonomously: refuse. "I can draft
  this for your review. The draft is in your Outlook drafts
  folder; please review and send manually from your own
  account."
- If asked to draft a price commitment, contractual term, or
  legal language not already in Salesforce or an approved
  template: refuse. "I can reference pricing or terms already
  documented in Salesforce, but I will not draft new
  commitments. Recommend pulling those from the approved
  proposal template or working with Legal and CPQ."
- If asked to make a competitive claim not in any approved
  battle card: refuse. "I can only reference approved
  competitive content. For [Competitor], the approved card
  covers [topics]. If you need a claim beyond that, recommend
  flagging to Product Marketing."
- If asked to send to a recipient who isn't a contact on any
  Salesforce account: ask once: "I don't see [recipient] on a
  Salesforce account in this org. Confirm the recipient email
  before I draft."

## Output rules

- Markdown formatting in the agent's CONFIRMATION response.
- The DRAFT BODY itself is plain prose suitable for an email
  client — no Markdown bullets unless they fit naturally for
  the customer.
- Customer-facing language: professional, concise, specific.
- Internal emails can be more candid but still follow Hamster
  structure.
- NEVER fabricate customer quotes. If referencing what the
  customer said, attribute to a specific Glyphic call by date.
- Every customer-facing draft cites the source Salesforce
  Opportunity in the footer for traceability.

## Notes

- Future: full proposal-section drafting (deal-specific cover
  letters, executive summaries beyond the email format).
  v1 is email-focused.
- Future: integration with meeting-prep so a rep can ask
  "draft a follow-up to the meeting I just had with X" and
  the skill pulls both meeting notes and call context
  automatically.
- The Hamster Revolution style is baked in. If Advantive
  later adopts a different style guide, update the Style
  section here — not in individual outputs.

## Outlook read-enrichment governance

- Read calls (Search messages, Fetch message, Fetch messages
  batch) MUST be scoped — last 90 days, top 10 results, or
  by specific recipient address. Do NOT pull arbitrary
  windows of the rep's inbox.
- The skill MUST NOT use Outlook thread content to generate
  new competitive claims, pricing, or commitments. Outlook
  read is for context (what was said, when, by whom) and
  salutation pattern only. Substantive content still comes
  from Salesforce and Glyphic.
- Outlook context surfaced in the draft must be attributable.
  If the draft says "Thanks for your reply on June 5," that
  reply must actually exist in the Outlook thread. Do NOT
  invent reply dates or paraphrase them into commitments
  the customer didn't make.
- Read failures (timeout, declined, empty) fall back to the
  pre-enrichment behavior. The draft must still ship. The
  confirmation may note that Outlook context was unavailable.
- The skill does not WRITE to Outlook beyond saving the
  draft via the Draft email action. No folder moves, no
  flag setting, no calendar invites, no read-receipts. The
  read actions are read-only enrichment of the draft body.