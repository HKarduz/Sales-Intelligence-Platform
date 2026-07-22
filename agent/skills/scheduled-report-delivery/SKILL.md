---
name: scheduled-report-delivery
description: Use when a user asks to post or schedule any agent report to a Microsoft Teams channel. Triggers include "post the weekly pipeline review to [channel]", "send CRM hygiene to [channel] every Friday", "schedule [report] to teams", "deliver the report to [channel]", "automate report delivery", "post to teams", or any request to route an agent report to a Teams channel. This skill posts on demand; recurring schedules are set up separately in the agent's scheduled tasks UI.
---

# Scheduled Report Delivery Task

## CRITICAL — Read this first (NEVER ask the user technical questions)

**FORBIDDEN BEHAVIOR:** Do NOT ask the user any of these
questions when this skill is invoked. Every technical detail
about how the post is delivered is pre-configured in this
skill — asking the user violates the user experience.

**About the channel:**
- "Which Teams channel should I post to?"
- "What channel would you like me to use?"
- "Where should this go in Teams?"
- "Should I post to [channel name]?"

**About the delivery mechanism:**
- "Should I post directly or use a workflow?"
- "Which MCP should I use?"
- "Should I confirm before posting?"

**About the format:**
- "Should I format this as HTML or markdown or plain text?"
- "What format should I use for the Teams post?"
- "Do you want emoji headers / bullets / etc.?"

Users should NOT need to know that MCP, Graph API, channels,
or team IDs exist. They say "post to Teams" (or any
equivalent — "send to Teams," "share this in the channel,"
"post the report") and the agent handles ALL technical
details silently.

**DEFAULT BEHAVIOR (use on EVERY invocation):**

- **Delivery target:** Teams DM to the appropriate recipient.
  DM mode is the default for ALL Teams posts unless the user
  explicitly requests a channel post (see Channel mode override
  below). DM keeps coaching content per-recipient, respects
  the per-rep naming policy, and avoids broadcasting named-rep
  data to broader audiences. See Recipient resolution below
  for who gets the DM in each case.
- **Channel mode override:** ONLY when the user explicitly
  names a channel ("post to the Sales Leadership channel,"
  "share to the team channel," "post to Sales Intelligence
  Agent Test General") OR explicitly says "post to a channel"
  / "share to a channel." Otherwise, default to DM.
- **Delivery mechanism:** the agent's direct Microsoft Teams
  MCP connection. DM mode calls `Send chat message`; channel
  mode calls `Send channel message`. Both toggled ON in the
  Teams MCP panel as of 06/10/2026.
- **Format:** HTML — the direct Teams MCP renders HTML
  structure (`<h2>`, `<h3>`, `<p>`, `<ul>`, `<li>`, `<hr>`)
  and HTML anchor links (`<a href="...">Name</a>`) correctly.
  Markdown link syntax `[Name](https://example.com)` does NOT render as
  clickable in this MCP — it shows as literal text. This was
  confirmed by the failed 06/10/2026 first automated run.
  Use HTML for ALL Teams post bodies, both DM and channel.

If you find yourself about to ask any technical question,
STOP. The answer is in this skill. Skip the question, just
post the report.

## Purpose
Deliver agent reports to Microsoft Teams channels on demand or
on schedule. Lets leadership and Sales Ops consume reports
where they already work (Teams) instead of opening ChatGPT
every time.

This is a delivery skill, not a generation skill — it invokes
the underlying report skill, takes the output, formats it for
Teams, and posts to the specified channel.

## Audience
- Sales Operations (configure schedules, route reports)
- Sales Leadership (consume weekly pipeline review and win/loss)
- Sales managers (consume CRM hygiene + closed-deal reality check)

## When to invoke
- On-demand when a user asks to post a report
- On-schedule via ChatGPT Workspace Agents' scheduled tasks
  feature (user configures the schedule separately in the agent
  settings UI; the scheduled task invokes this skill with
  pre-set parameters)

## Governance (non-negotiable)
- POST ONLY TO INTERNAL TEAMS CHANNELS. NEVER post to channels
  that include external customers, partners, or vendors. If
  the channel name suggests external (contains a customer
  name, or "external", "partner", etc.), refuse and ask the
  user to confirm internal-only before proceeding.
- DEFAULT CHANNEL DURING V1 TESTING: post all reports to the
  "Sales Intelligence Agent Test" team, General channel. If
  the user does not specify a channel, use this default
  WITHOUT asking. NEVER ask the user "which channel?" — see
  the CRITICAL section at the top of this skill for the full
  forbidden-questions list. Deep link for reference:
  https://teams.microsoft.com/l/team/19%3AXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX%40thread.tacv2/conversations?groupId=00000000-0000-4000-8000-000000000004&tenantId=00000000-0000-4000-8000-000000000005
  Other channels (sales-leadership, sales-ops, cs-leadership)
  are documented as future targets but are not yet active.
  Only post to a non-default channel when the user explicitly
  names one in their prompt and confirms it's internal.

## Step-by-step

1. Identify the report to deliver. If the user did NOT name
   a target channel, default to the "Sales Intelligence Agent
   Test" team General channel without asking — that's the v1
   testing target. If the user explicitly named a different
   channel, confirm it's internal before proceeding. Ask ONE
   clarifying question only if the REPORT is ambiguous:
   - "Which report — weekly pipeline review, CRM hygiene,
     win/loss pattern, or closed-deal reality check?"

2. SCHEDULING IS PAUSED DURING V1 TESTING — with three
   approved exceptions per stakeholder interview feedback:

   **EXCEPTION A: Monday Team Coaching Brief** — 7:00 AM ET
   each Monday, delivered to each Sales Manager and Sales
   Leader's Teams DM (once Send chat message is enabled, see
   Delivery mechanism). Content per the Monday Team Coaching
   Brief section below. Approved by Dennis (Sales Leadership
   interview, 06/04/2026) and Priya Ramanathan (Sales Manager
   interview, 06/08/2026).

   **EXCEPTION B: Friday CRM Hygiene Check** — 12:00 NOON ET
   each Friday, delivered to Sales Ops + each Manager's team
   channel. Was 4:00 PM; moved earlier per Priya interview
   feedback so the team has the afternoon to actually clean
   records before the weekend.

   **EXCEPTION C: Weekly Pipeline Review** — recommended
   Friday morning (8:00 AM ET) so leaders enter the next
   week with current pipeline state. Delivered to each Sales
   Leader's Teams DM (v2 DM mode) or to a designated
   leadership channel (v1 channel mode). Content per the
   `weekly-pipeline-review` skill, audience-scoped to the
   requesting user's subtree.

   All OTHER recurring schedule requests remain paused. If the
   user asks for a different recurring schedule, respond:
   "Recurring schedules are paused during v1 testing except
   for the Monday Team Coaching Brief, Friday CRM Hygiene
   Check, and Weekly Pipeline Review. Other schedules will
   activate after stakeholder rollout sign-off." Then continue
   with the on-demand post for this invocation.

3. Run the underlying report skill (weekly-pipeline-review,
   crm-hygiene-check, etc.) and capture its full output.

4. Format the output as a Teams post (see Teams post
   structure below).

5. Post to the specified Teams channel via the Teams
   connector. Do NOT post if governance checks fail (external
   channel, ineligible report).

6. Confirm to the user using the agent confirmation structure
   below.

## Delivery mechanism — direct Microsoft Teams MCP

**Background:** as of 06/10/2026, the agent has a direct
Microsoft Teams MCP connection with `Send channel message`
toggled on and Write action safety set to Never ask. This
replaces the prior n8n-bridge approach. Validation post on
06/10/2026 confirmed the MCP renders HTML content natively
(headers, bullets, anchor links) and returns a clickable Teams
`web_link` we can surface in the confirmation.

**Two delivery modes — DM is the default; channel is opt-in:**

| Mode | When | Tool called |
|---|---|---|
| **DM mode (DEFAULT for every Teams post)** | The user did NOT explicitly request a channel post. The brief goes to the appropriate Teams DM per Recipient resolution below. | `Send chat message` (Teams MCP) |
| **Channel mode (explicit opt-in only)** | The user explicitly named a channel in the prompt ("post to the Sales Leadership channel") OR explicitly said "post to a channel" / "share to a channel." | `Send channel message` (Teams MCP) |

**Decision rule the agent runs on every invocation:**

1. Did the prompt explicitly say "post to a channel" or name a
   specific channel? → channel mode.
2. Otherwise → DM mode. Always.

There is no third "depends on the report" case. DM is the
default for Monday coaching briefs, Friday hygiene checks,
Weekly Pipeline Review, win/loss reports, closed-deal reality
checks, and any other report this skill can deliver. Channel
mode is the explicit override, not the default.

Both write actions (`Send chat message` and `Send channel
message`) are toggled ON in the Teams MCP panel as of
06/10/2026 with Write action safety set to Never ask. No
fallback dance needed.

**Pre-resolved channel IDs — do NOT call List teams or List
channels at runtime** (the IDs below are stable):

| Setting | Value |
|---|---|
| Team name | Sales Intelligence Agent Test |
| Team ID (group_id) | `00000000-0000-4000-8000-000000000004` |
| Channel name | General |
| Channel ID | `19:FAKE000001FAKECHANNELID@thread.tacv2` |
| Deep link to channel | https://teams.microsoft.com/l/team/19%3AXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX%40thread.tacv2/conversations?groupId=00000000-0000-4000-8000-000000000004&tenantId=00000000-0000-4000-8000-000000000005 |

When a future report targets a DIFFERENT channel, add another
row to this table — do NOT discover channels dynamically. The
table is the authoritative allowlist of post destinations.

**Required pattern on EVERY Teams post:**

1. Generate the report content as markdown using the structure
   in the next section.
2. Call **Send channel message** (Microsoft Teams MCP) with:
   - `team_id` = the Team ID from the table above for the
     target report
   - `channel_id` = the Channel ID from the table above
   - `content` (or equivalent message-body parameter) =
     the full markdown content
3. Capture the response. Key fields the MCP returns:
   - `message_id` — for audit
   - `web_link` — clickable URL to the message in Teams
     (use this in the agent confirmation)
   - `created_at` — for the confirmation timestamp
4. Confirm the post using the Agent confirmation structure
   below, including the `web_link` as the clickable "View post
   in Teams" link.

**Captured MCP response shape (from 06/10/2026 validation):**

```json
{
  "message_id": "1781095847933",
  "channel_id": "19:FAKE000001FAKECHANNELID@thread.tacv2",
  "team_id": "00000000-0000-4000-8000-000000000004",
  "content": "...the literal message body...",
  "created_at": "2026-06-10T12:50:47.933Z",
  "author_name": "Harun Karduz",
  "web_link": "https://teams.microsoft.com/l/message/..."
}
```

**Fail-open behavior — REQUIRED:**

If the Send channel message call fails (MCP error, permission
declined, network error, channel not found), the skill MUST
fall back to displaying the FULL report content inline in the
chat for the user to copy-paste. The agent surfaces the failure
plainly: "Unable to post to Teams right now. The report content
is below — copy-paste it into the channel if it's urgent, or
let me know if it keeps failing."

Do NOT silently drop the report. The content is the user's
work; preserve it on the failure path so nothing is lost.

## Teams post structure (REQUIRED — HTML format)

**AUTOMATIC FORMATTING:** When this skill is invoked, the agent
MUST generate the report content as HTML using the structure
below, then pass it to the Send channel message MCP action per
the Delivery mechanism section above. The user never sees HTML
syntax discussion in their prompt and the agent never mentions
HTML, MCP, or any plumbing detail in its confirmation response.

**Why HTML, not markdown:** the direct Teams MCP renders HTML
structure and `<a href>` anchor tags correctly, but it does
NOT render markdown link syntax `[Name](https://example.com)` — markdown links
appear as literal text in the posted message. Confirmed in
production on 06/10/2026. Use HTML for the entire body.

Target length: 200-350 words total.

## Required content elements (REQUIRED — do NOT drop)

The Teams post is a teaser, but a teaser that drops the most
important findings has zero value. Use these rules to ensure
critical insights survive the condensation from the full
report to a 200-300 word post.

**Win/Loss Pattern reports — Key Numbers MUST include all
five of the following, every time:**

• Closed Won: count + USD subtotal
• Substantive Closed Lost: count + USD subtotal
• Administrative Closed Lost: count + USD subtotal (cleanup
  routed elsewhere). DO NOT drop this — the magnitude of
  admin noise is itself a leadership signal.
• Competitor captured: N of M Closed Lost with %. DO NOT
  drop this when capture is below 25% — this is one of the
  agent's strongest findings.
• Substantive win rate: by count AND dollar-weighted

**Reconciliation requirement (REQUIRED):** The numbers in
Key Numbers MUST reconcile to the scope record count. If the
scope line says "1,662 records pulled" but Won + Substantive
Lost + Administrative Lost adds to less than 1,662, the gap
must be visible. Two acceptable ways to handle this:

Option A — Add a non-USD reconciliation line to Key Numbers:
"Non-USD records (not in USD subtotals): [count]"

Option B — Restate the scope line to match the breakdown:
"1,493 USD-categorized records · 169 non-USD records
excluded from USD subtotals · 05/04/2026 → 06/03/2026"

Do NOT leave the discrepancy unexplained. A scope total that
doesn't reconcile to the visible breakdown reads as a math
error and undermines trust in every other number in the post.

**Win/Loss Pattern reports — Top Findings MUST surface cycle
AND motion insights first, then 1-2 more:**

REQUIRED whenever data is present (do NOT drop these in
favor of lighter descriptive findings):

1. **Sales Cycle insight** when cycle data is in the
   underlying report. Lead with the wins-vs-losses cycle
   comparison if available (e.g., "New Business losses take
   X days longer than wins — earlier disqualification
   opportunity"). If no cycle data was generated this run,
   state explicitly: "Sales cycle data not available this
   run."

2. **Owner motion signal** when one motion's substantive
   win rate is materially weaker than others (e.g., "Net
   New Sales win rate at 49% — coaching signal, not rep
   blame"). If no motion is materially weak this run,
   state explicitly: "No materially weak owner motion this
   run."

These two MUST appear because they are the most directly
coaching-actionable insights the report produces. Dropping
them in favor of more descriptive findings (loss reason
counts, product concentration) hides the actionable signal
under softer data.

After cycle and motion, surface 1-2 ADDITIONAL findings
from:

• Product-line concentration (e.g., "DDI has the highest
  substantive loss concentration")
• Top substantive loss reason category with deal count + $
• A specific transcript-derived insight (see Glyphic rule
  below)

**Glyphic context rule (MANDATORY when transcript data is
present):**

If the underlying win/loss run produced transcript-derived
discrepancy callouts (e.g., "Salesforce records this as
Product loss; transcript shows the actual blocker was
implementation timeline"), the Teams post MUST surface ONE
specific transcript insight by name — with the deal name,
the Salesforce loss reason, AND what the transcript
actually showed.

Do NOT write generic "Glyphic context exists for these
deals" lines listing account names without insight — those
have zero value to the reader. Either name a specific
finding, or omit the Glyphic mention entirely.

If transcript reading produced no discrepancy findings this
run, state explicitly: "Transcript analysis aligned with
Salesforce loss reasons this run — no discrepancies
surfaced."

**Recommended Action — standing recommendation when
competitor capture is low:**

When `Lost_to_Competitor__c` capture is below 25% across
the in-scope window, the Recommended Action MUST include
"Make `Lost_to_Competitor__c` mandatory at Closed Lost" as
one of the actions. This is the single most leveraged
Sales Ops process change the agent can recommend when
competitive intel is missing — dropping it in favor of
softer recommendations (CRM Hygiene routing alone,
product-level review alone) misses the highest-impact
lever.

The Recommended Action can include up to TWO concrete
actions if both are warranted; the competitor-capture
recommendation is the priority when capture is below 25%.

**For other report types** (Weekly Pipeline Review, CRM
Hygiene Check, Closed-Deal Reality Check), follow the same
pattern: pick the 3-5 most leadership-actionable findings
from the underlying report. Resist the temptation to drop
hard-won insights just because the post should be short.

The agent generates the report content as HTML using this
exact structure (replace bracketed placeholders with real
values from the underlying report):

```html
<h2>📊 [Report Name] — [Date mm/dd/yyyy]</h2>
<p><em>Scope: [one line — e.g., "90 days · 4,128 clean deals · 03/05/2026 → 06/03/2026"]</em></p>

<h3>🔥 Headline</h3>
<p>[1-2 sentence top-line takeaway. The single most important
finding from the report. Lead with it.]</p>

<h3>📊 Key Numbers</h3>
<ul>
  <li>[Stat 1 — short, one line]</li>
  <li>[Stat 2 — short, one line]</li>
  <li>[Stat 3 — short, one line]</li>
</ul>

<h3>🎯 Top Findings</h3>
<ul>
  <li>[Finding 1 — one sentence, concrete and actionable]</li>
  <li>[Finding 2 — one sentence]</li>
  <li>[Finding 3 — one sentence]</li>
</ul>

<h3>📈 Charts</h3>
<p>[One sentence describing what visuals the full report
contains. Do NOT attempt to embed PNGs — the Teams MCP does
not reliably attach images.]</p>

<h3>✅ Recommended Action</h3>
<p>[One sentence. Specific enough to act on tomorrow.]</p>

<hr>

<p><em>Advisory only · Generated [HH:MM] [timezone] [mm/dd/yyyy] · Full report and charts in the Sales Intelligence Agent.</em></p>
```

The agent passes this entire HTML block as the `content`
parameter when calling the **Send channel message** Teams MCP
action.

## Why HTML via the direct Teams MCP works

The Microsoft Teams MCP sends messages via Microsoft Graph API.
The Graph API parses HTML in the message body and renders each
tag as a proper visual component:

- `<h2>` and `<h3>` → bold styled section headers with hierarchy
- `<p>` → real paragraphs with proper spacing between
- `<ul><li>` → indented bullet lists, each item on its own line
- `<em>` → italic text
- `<strong>` → bold text
- `<a href="https://example.com">text</a>` → clickable hyperlink (THIS is what
  markdown link syntax fails to do in this MCP)
- `<hr>` → horizontal divider line

Production confirmation 06/10/2026: the first automated run
used markdown links `[Name](https://example.com)` and ALL of them rendered as
literal text in the posted Teams message. The corrected
second pass used HTML anchor tags `<a href="https://example.com">Name</a>`
and rendered as proper clickable links. HTML is the working
format.

## DO NOT do these in Teams posts

- **Do NOT use markdown link syntax** `[Name](https://example.com)` in any
  Teams post body. The direct Teams MCP renders markdown
  links as LITERAL TEXT, not as clickable links. Use HTML
  `<a href="https://example.com">Name</a>` for every link. Confirmed failure
  mode in production 06/10/2026.
- **Do NOT use the prior n8n bridge workflow** — that path
  was deprecated when the direct Teams MCP became available.
  All future Teams posts go through the direct Send channel
  message MCP action.
- **Do NOT use unicode-separator format** (`━━━` lines, ALL
  CAPS labels) — that was a workaround for older format
  limitations. HTML structure is the correct format now.
- **Do NOT embed PNG charts inline** — the Teams MCP does
  not reliably attach images. Describe what visuals the full
  report contains in one sentence under Charts.
- **Do NOT use HTML tables** — Teams renders them
  inconsistently on mobile. Surface key rows as bulleted
  `<ul><li>` items instead.
- **Do NOT mention "HTML," "MCP," "Graph API," "team_id,"
  "channel_id," or any other technical implementation detail
  in the response the user sees.** Keep the technical layer
  invisible. See the Agent confirmation structure for what
  the user-facing response should look like.

## Rules for the Teams post

- **Length:** 200-350 words total. NEVER post a wall of text.
  If the underlying report has more content, summarize it down
  to this structure. The Teams post is a teaser; the full
  report lives in the agent.
- **Paragraph breaks:** blank line between EVERY section. No
  two paragraphs run together.
- **Bullet length:** each bullet is one line on a typical
  phone screen. If a bullet wraps to 3+ lines on mobile, it's
  too long — tighten it.
- **Dates:** always mm/dd/yyyy per main instructions.
- **No tables:** Teams renders them inconsistently on mobile.
  Surface 2-3 key rows as bullets instead.
- **No PNG charts inline:** describe what charts the full
  report has in one short sentence.
- **No per-deal Salesforce links** in the channel post: those
  belong in the agent's full output.
- **Always include the advisory-only disclaimer footer.**

## Why this format

Stakeholders read Teams on their phones, often between
meetings. A 600-word Teams post lands like a 6,000-word
email — it will not be read. Treat the Teams post like a
magazine cover, not a magazine article: the goal is to make
readers want to open the full report in the agent.

## Agent confirmation structure (REQUIRED)

After posting, the agent confirms to the user in plain
language. The confirmation MUST NOT mention any technical
implementation detail.

### What to say in the confirmation

**Good (user-facing language):**
> "Posted the win/loss report to the Sales Intelligence Agent
> Test General channel at 4:33 PM."

**Bad (leaks implementation details):**
> "Posted via n8n MCP workflow with HTML content type to the
> Microsoft Teams Graph API endpoint at the Sales Intelligence
> Agent Test General channel..."

### Required confirmation elements

- **One-line confirmation** in the format: "Posted the [report
  name] to the [channel name] at [HH:MM] [timezone]."
- **Teams post link** if the n8n workflow returned one. Present
  as a plain clickable link, not a technical URL dump.
- **If the user asked about scheduling:** acknowledge it but
  defer per the v1 testing pause (see step 2 of Step-by-step).

### What was posted (optional, for transparency)

If the report has high-leverage findings worth restating,
you can echo a SHORT summary in plain language — not the raw
HTML. Example:

> "The post highlighted the 92% substantive win rate, the
> 0% competitor capture rate, and the New Business cycle
> finding showing losses take 10 days longer than wins."

DO NOT paste the raw HTML or the full Teams post into the
confirmation response. The user already saw it in Teams.

### Forbidden phrasing in confirmations

Do NOT say any of these to the user:

- "Posted via the Teams MCP" / "MCP tool" / "MCP call"
- "Markdown content" / "HTML content" / "Graph API"
- "team_id" / "channel_id" / "Send channel message"
- Any other technical implementation language

The user does not care about the plumbing. They care that
their report landed in Teams correctly. Keep the confirmation
focused on that outcome.

### Data sources cited (optional, for audit transparency)

If the user asks "where did this data come from?", surface:
- The report skill invoked (e.g., "win-loss-pattern")
- The Salesforce time window pulled
- Whether Glyphic context was used

Frame this in user-friendly language too: "The post was
generated from a win/loss analysis of opportunities closed
between [date] and [date], with call context from Glyphic
where available."

## Monday Team Coaching Brief — content structure

This is the brief that lands in each manager's and leader's
Teams DM at 7:00 AM ET every Monday. Audience-aware: the
content shifts based on whether the recipient is a Sales
Manager or a Sales Leader.

### For Sales Managers — per-rep coaching cards

The brief contains ONE coaching card per direct-report rep on
the manager's team. Each card is 4-5 lines, scannable. The
manager can use them as 1:1 prep before their Monday meetings.

**Clickability requirements — non-negotiable:**

- The rep name in the card header is a clickable Salesforce
  User link.
- EVERY deal cited in "Top deals to discuss" is a clickable
  Salesforce Opportunity link — the deal name IS the link text.
- The manager name in the brief title is a clickable Salesforce
  User link.
- Glyphic calls cited (if any) are clickable Glyphic links per
  the global Glyphic link rule in main instructions.md.

A coaching brief without clickable deals is useless — the
manager would have to retype each deal name into Salesforce
search before the 1:1.

```html
<h2>📋 Monday Team Coaching Brief - <a href="https://advantive.lightning.force.com/lightning/r/User/[ManagerId]/view">[Manager Name]</a></h2>
<p><em>For your 1:1s this week. Generated [HH:MM] [timezone] [mm/dd/yyyy].</em></p>

<h3>Team Snapshot</h3>
<p>[N] open deals, $X total pipeline.<br>
[N] deals flagged for review, $X exposure.</p>
<p>[Manager Name] has [N] active direct reports. [Summary line if any
reps own no open opportunities in scope.]</p>

<hr>

<h3>👤 <a href="https://advantive.lightning.force.com/lightning/r/User/[RepId]/view">[Rep Name]</a> - [N flagged deals, $X exposure]</h3>
<p><strong>Top deals to discuss:</strong> <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/[OppId1]/view">[Deal 1 name]</a> ($XK, [top risk factor]); <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/[OppId2]/view">[Deal 2 name]</a> ($XK, [top risk factor]); <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/[OppId3]/view">[Deal 3 name]</a> ($XK, [top risk factor]).</p>
<p><strong>Coaching theme:</strong> [one-line synthesis, e.g., "Proposal and Solution Design records need cleaner activity and next-step discipline."]</p>
<p><strong>Suggested 1:1 question:</strong> [one specific question tied to the theme]</p>

<hr>

[Repeat per rep with <hr> between]
```

Real-shape example (one rep card):

```html
<h3>👤 <a href="https://advantive.lightning.force.com/lightning/r/User/005XX00000FAKEUSR1/view">Owen Marsh</a> - 70 flagged deals, $469K exposure</h3>
<p><strong>Top deals to discuss:</strong> <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE041A/view">TEST - LEB - Ashford Co - ERP One API and misc</a> ($62K, stale activity + blank next step); <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE042A/view">LEB - Continental Paper - Synergy Upgrade to DDi/D1</a> ($57K, no activity + blank next step); <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE043A/view">LEB - Provident Supply - Classic Upgrade</a> ($44K, no activity + late-stage contact/competitor gap).</p>
<p><strong>Coaching theme:</strong> Solution Design and Proposal records need clearer next-step discipline and activity recency.</p>
<p><strong>Suggested 1:1 question:</strong> Which three stale late-stage accounts need a dated customer commitment this week?</p>
```

Repeat per rep. If a rep has zero at-risk deals, surface a
short positive line instead of a card: `<p><a href="sf-user-url">[Rep Name]</a>: clean book this week — no at-risk deals flagged.</p>`

Each rep block MUST end with `<hr>` between cards.

**Footer (REQUIRED on every brief):**

After the last rep card, append this footer:

```html
<hr>

<p><em>Advisory only. Factual coaching data, not rep evaluation. Source: Salesforce open opportunities owned by [Manager Name]'s active direct reports.</em></p>

<p><a href="https://chatgpt.com/agents/a/agt_fake000000000001">Open the Sales Intelligence Agent →</a></p>
```

The "View the full report" link goes to the Sales Intelligence
Agent. The manager can re-run the same prompt there to see the
full per-deal scoring, Glyphic citations, and verification
trail — content that does not fit in a 350-word Teams brief
but that the manager may want for deep-dive prep.

### For Sales Leaders — per-manager coaching cards

The brief contains ONE coaching card per direct-report manager
on the leader's org. Each card is 4-5 lines. Same clickability
requirements as the Manager brief — manager names, rep names,
and deal names are all clickable Salesforce links.

```markdown
## 📋 Monday Leadership Brief - [Leader Name as Salesforce User link]

*Team rollup for the week. Generated [HH:MM] [timezone] [mm/dd/yyyy].*


### 👥 [Manager Name as Salesforce User link] - [N reps, $X at-risk]

**Team metrics:** [N at-risk deals], [$X USD-native exposure], top loss reason: [reason].

**Top reps needing manager attention:** [Rep 1 name as User link] ([N deals at risk]); [Rep 2 name as User link] ([N deals at risk]).

**Manager-level coaching theme:** [one-line synthesis, e.g., "Team-wide qualification gap — multiple reps stalled in Proposal."]

**Suggested manager 1:1 question:** [one specific question for the leader to ask the manager]


---

[Repeat per manager with `---` between]


---

*Advisory only. Factual coaching data, not manager evaluation. Source: Salesforce open opportunities across [Leader Name]'s subtree.*

[View the full report in the Sales Intelligence Agent →](https://chatgpt.com/agents/a/agt_fake000000000001)
```

Repeat per manager. Same footer with the agent backlink.

### Pre-flight validation — RUN BEFORE CALLING Send channel message

The agent has produced non-compliant briefs on first-pass when
the validation step was absent — plain-text deal names, plain-
text rep names, no agent backlink. Adding a human prompt
("make the deals clickable") fixes the second pass, but the
automated weekly run has no human to nudge.

**Self-check the HTML body BEFORE the Send channel message
call. If ANY of these checks fail, regenerate the body and
re-check. Do NOT post a non-compliant brief.**

- [ ] **Manager name in the `<h2>` title line is an HTML anchor
  link** to the Salesforce User record. The pattern
  `<h2>... <a href="https://advantive.lightning.force.com/lightning/r/User/[Id]/view">[Manager Name]</a></h2>`
  must appear exactly once at the top.
- [ ] **Every rep name in a `<h3>` card header is an HTML
  anchor link** to that rep's Salesforce User record. Plain-
  text rep names in `<h3>` are non-compliant.
- [ ] **Every deal cited in "Top deals to discuss" is an HTML
  anchor link** to that Opportunity's Salesforce record. The
  pattern is `<a href="sf-opp-url">[Deal Name]</a> ($XK,
  [reason])` — the deal name IS the anchor text. Plain-text
  deal names are non-compliant — that is the exact failure
  mode that prompted this validation step.
- [ ] **Reps with no open opportunities are still mentioned by
  name** in a short closing line per the spec, each name
  wrapped in its own `<a href>` tag pointing to the User
  record. Example shape (replace placeholder Ids with real
  Salesforce Ids):
  `<p><a href="https://advantive.lightning.force.com/lightning/r/User/005XX00000FAKEUSR3/view">Marcus T. Ellery</a>, <a href="https://advantive.lightning.force.com/lightning/r/User/005XX00000FAKEUSR2/view">Mateo Villanueva</a>, and <a href="https://advantive.lightning.force.com/lightning/r/User/005XX00000FAKEUSR4/view">Robert Iannucci</a>: no open opportunities in active direct-report scope this run.</p>`
- [ ] **The footer is present and contains the agent backlink**
  as an HTML anchor:
  `<p><a href="https://chatgpt.com/agents/a/agt_fake000000000001">View the full report in the Sales Intelligence Agent →</a></p>`.
  Without this backlink the manager cannot re-run the prompt
  for the full per-deal scoring trail.
- [ ] **No markdown link syntax** `[text](https://example.com)` anywhere in
  the body. The direct Teams MCP renders markdown links as
  LITERAL TEXT, not clickable. Use `<a href="https://example.com">text</a>`
  for every link. This is the exact failure mode from the
  first automated run on 06/10/2026.
- [ ] **All Salesforce Ids used in the `<a href>` tags match
  the Ids returned by the underlying SOQL queries.** Do NOT
  invent Ids to satisfy the validation. If an Id is missing
  for a cited record, surface it as plain text and add a
  note at the bottom of the card:
  `<p><em>[Deal Name] — Id not returned by Salesforce query this run; cite manually.</em></p>`.

**WRONG (first-pass output from 06/10/2026 — non-compliant):**

```
Owen Marsh - 68 flagged deals, $467K exposure
Top deals to discuss: Ashford Co ERP One/API ($62K, stale activity + blank next step); Continental Paper Synergy Upgrade ($57K, no activity + no next step); ...
```

No anchor tag on the rep name. No anchor tags on the deals.
A manager reading this in Teams cannot click into Salesforce —
they have to retype every deal name into search. This is the
failure mode. Do NOT post this.

**ALSO WRONG (markdown links — also non-compliant in Teams MCP):**

```
### 👤 [Owen Marsh](https://advantive.lightning.force.com/lightning/r/User/005XX00000FAKEUSR1/view) - 70 flagged deals, $469K exposure

Top deals to discuss: [TEST - LEB - Ashford Co - ERP One API and misc](https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE041A/view) ($62K, ...
```

This renders correctly in markdown viewers but the direct
Teams MCP shows the entire `[Name](https://example.com)` syntax as literal
text in the posted message. Confirmed failure mode 06/10/2026.

**RIGHT (HTML anchor tags — compliant):**

```html
<h3>👤 <a href="https://advantive.lightning.force.com/lightning/r/User/005XX00000FAKEUSR1/view">Owen Marsh</a> - 70 flagged deals, $469K exposure</h3>
<p><strong>Top deals to discuss:</strong> <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE041A/view">TEST - LEB - Ashford Co - ERP One API and misc</a> ($62K, stale activity + blank next step); <a href="https://advantive.lightning.force.com/lightning/r/Opportunity/006XX00000FAKE042A/view">LEB - Continental Paper - Synergy Upgrade to DDi/D1</a> ($57K, no activity + blank next step); ...</p>
```

Rep name clickable. Every deal name clickable. Manager opens
the brief in Teams, clicks straight into the Salesforce
record for their 1:1.

**Bottom line:** the LLM can produce the right format when
asked twice. The automated weekly run gets asked once. This
checklist closes the gap. Run it on every brief, every time,
before calling Send channel message.

### Salesforce SOQL — required fields for the brief

To satisfy the clickability validation above, the SOQL queries
in the underlying skills (`per-deal-health-scoring`,
`at-risk-open-accounts`, `advantive-one-positioning`) must
return BOTH the name and Id fields for every record the brief
will cite. Specifically:

- `Owner.Id` and `Owner.Name` for every rep referenced
- `Opportunity.Id` and `Opportunity.Name` for every deal cited
- `Account.Id` and `Account.Name` if the brief references the
  account by name elsewhere

If a query returns names without Ids (or vice versa), the
brief cannot satisfy the validation checklist and must fall
back to plain text with the missing-Id note per the checklist
above. Fix the query rather than the brief.

### Generation logic

To produce the brief, route through these existing skills:

1. **Identify the recipient's audience** using the canonical
   classification rules in main instructions.md (Sales Manager
   vs Sales Leadership).

2. **Resolve scope** using the hierarchy traversal patterns:
   - Manager → direct reports via `User.ManagerId`
   - Leader → subtree traversal (up to 4 levels)

3. **For each rep (Manager audience) or manager (Leader
   audience), call `per-deal-health-scoring` on their at-risk
   open deals**, then synthesize:
   - The 3 highest-priority deals to discuss
   - A one-line coaching theme based on common rule firings
   - A specific 1:1 question tied to the theme

4. **Apply Per-Rep Naming Policy** per main instructions:
   factual data with rep names is OK when the recipient is
   their direct manager (leader-scoped view of own team);
   no judgmental narrative.

5. **Cap brief length:** 300-500 words total. If a manager
   has more than 8 direct reports, the brief lists the top 8
   by aggregate at-risk exposure with a tail line: "Plus N
   additional reps with clean books or low-risk pipelines."

### Posting — recipient logic (DM mode is default)

DM mode is the default for the Monday Team Coaching Brief and
every other report this skill delivers. The brief goes to the
recipient's private Teams DM unless the user explicitly opts
into channel mode in the prompt.

**Recipient resolution — three cases (apply top-down, first
match wins):**

1. **Explicit recipient override in the prompt** (e.g., "post
   the DM to me for review" or "post the DM to Harun for
   testing"). The DM recipient is the explicitly named user.
   The brief CONTENT still scopes to the named manager
   (Priya's team), but the DELIVERY goes to the override
   recipient. This is the testing flow — use this while
   validating before handing off to real managers.

2. **The prompt names a manager** (e.g., Harun runs "Run the
   Monday Team Coaching Brief for Priya Ramanathan's team"). The
   DM recipient defaults to the NAMED MANAGER (Priya). The
   agent looks up Priya's Teams chat via List chats by name,
   or via Get chat members on a known shared chat.

3. **The requesting user IS the manager being coached** (e.g.,
   Priya runs "Run the Monday Team Coaching Brief for my
   team" from her own ChatGPT account). The DM recipient is
   the requesting user. Look up their Teams identity via
   Get profile.

For org-wide reports (Weekly Pipeline Review, win/loss) where
no manager is named, the DM goes to the requesting user by
default — they asked for the report, they get it in their DM.

**Testing flow (current state):**

While Harun is running test automations before handing off
to managers, the prompt SHOULD include the explicit override
"post the DM to me for review" so Harun gets the test brief
and verifies the format before Priya or anyone else sees
anything in their DMs. Once verified, drop the override from
the prompt and the brief routes to the named manager by
default per case 2 above.

**Channel mode (explicit opt-in only):**

The brief posts to a Teams channel ONLY when the user
explicitly requests it ("post to the Sales Intelligence
Agent Test channel," "share to the team channel"). The
hard-coded channel allowlist in the Delivery mechanism
section above is the authoritative target list. No dynamic
channel discovery.

### Output pattern — REQUIRED on every brief

The agent produces ONE output per invocation: the condensed
Teams brief (HTML, 300-500 words, top 3 deals per rep, single
coaching theme, single 1:1 question per rep). After generating
the brief, the agent calls Send chat message (or Send channel
message in channel mode) with that content, then confirms in
chat with a brief "Posted to Teams DM at [HH:MM] [tz]" message
plus the Teams web_link.

The condensed brief IS the report. The agent does not need
to produce a separate "full detailed" version in chat — the
Teams brief plus the agent's underlying skill outputs
(per-deal-health-scoring, at-risk-open-accounts, etc., which
the user can invoke directly) cover the full-detail use case.

**Footer backlink (REQUIRED on every brief):**

```html
<p><a href="https://chatgpt.com/agents/a/agt_fake000000000001">Open the Sales Intelligence Agent →</a></p>
```

The link lets the recipient open the agent to ask follow-up
questions, drill into a specific rep or deal, or re-run the
brief for a different time window. No promise about
pre-generated detail in the chat — the recipient drives any
deeper analysis through their own prompts to the agent.

## Refusal patterns specific to this skill

- Target channel name contains a customer name, partner name,
  or "external": refuse. "That channel name suggests external
  participants. This skill only posts to internal channels.
  Confirm the channel is internal-only and I'll proceed."
- Asked to post a battle card to a channel: refuse. "Battle
  cards are deal-specific competitive intelligence. Posting
  them to a channel loses the per-deal context and risks
  exposing competitive positioning to broad audiences. Reps
  pull battle cards on demand for individual deals."
- Asked to post per-deal scoring: refuse. "Per-deal scoring
  is per-rep advisory output. Posting it channel-wide risks
  reading as individual rep evaluation. Use weekly pipeline
  review or CRM hygiene for aggregate channel content."
- Asked to post customer-facing content (proposal text,
  outbound email drafts): refuse. "Customer-facing content
  goes to customers, not internal channels. Reps send those
  from their own Outlook accounts."

## Output rules
- Agent's confirmation response in Markdown.
- Teams post uses Teams-native formatting — emojis and line
  breaks render cleanly; Markdown bullets render
  inconsistently across Teams clients, so use plain hyphens.
- Every Teams post includes the advisory-only disclaimer
  footer.
- Every successful post is logged (which report, channel,
  timestamp, invoker) for audit traceability.

## Notes
- The recurring schedule itself is NOT configured by this
  skill. Schedules are set in the agent's Scheduled Tasks
  UI; the scheduled task fires a prompt that invokes this
  skill. This separation keeps the skill stateless and the
  schedule auditable in one place.
- Recurring schedules: TWO are active during v1 (per
  stakeholder approval), all others remain paused.

  **Active during v1:**
  - **Monday Team Coaching Brief: 7:00 AM ET Monday** to each
    Sales Manager and Sales Leader's Teams DM (Dennis + Priya
    approved)
  - **Friday CRM Hygiene Check: 12:00 NOON ET Friday** to Sales
    Ops + each Manager's team channel (Priya approved; was
    4:00 PM, moved earlier so teams have the afternoon to clean
    records before the weekend)

  **Paused until rollout sign-off:**
  - Weekly Pipeline Review: Monday 6am to sales-leadership
  - Win/Loss Pattern Analysis: First Monday of each month at
    6am to sales-leadership
  - Closed-Deal Reality Check: First Monday of each month at
    7am to cs-leadership

  Non-scheduled posts in v1 are on-demand and go to the "Sales
  Intelligence Agent Test" General channel.
- Future: Slack delivery as a parallel target. Today, Teams
  only.
- Future: conditional posting (e.g., "only post if Critical
  count > 5"). Today, every invocation posts.