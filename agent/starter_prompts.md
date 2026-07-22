# Conversation Starter Prompts (canonical source)

These are the four conversation-starter prompts shown on the agent's
main screen. They are configured in the **ChatGPT Workspace Agent UI**
(Configure → Conversation starters), not loaded from this repo — so
this file is the version-controlled source of truth. When you change a
starter here, paste the updated text into the ChatGPT UI to make it live.

## Why the prompts carry an execution mandate

Observed behavior (June 2026): the agent reliably runs a skill's
canonical formatter and renders clickable links only when the
instruction sits in the *user turn* (the last, most salient thing it
reads before generating). The same instruction buried in a skill file
gets dropped late in long tasks. The `BEFORE YOU SEND` gate in
`instructions.md` is the global safety net; embedding the mandate in
the starter prompts is the belt-and-suspenders that fires the reliable
path by default.

Keep the mandate phrasing verbatim — it is deliberately worded to match
the function names and the link/inline rules.

---

## Starter 1 — Role Playbook

**Label:** Show me the role playbook

**Prompt:**
> Show me the role playbook for my role. Detect my role from Salesforce
> and give me the role-relevant use cases plus 3–5 example prompts I can
> run right now.

## Starter 2 — Pipeline & Operations View

**Label:** Pipeline & operations view

**Prompt:**
> Run the weekly pipeline review for my scope. You MUST execute the
> canonical scoring function (`score_deal`) and the `render_record_table`
> formatter in the code interpreter and use their returned strings
> verbatim — do not assemble any deal list, score, or table by hand.
> Render every deal, account, and owner as a clickable Salesforce
> lightning link. Render the required charts as PNGs. Keep the full
> report inline in chat; never attach a file.

## Starter 3 — Team Coaching & Renewals

**Label:** Team coaching & renewals

**Prompt:**
> Show my team's renewal pipeline across Past Due / T-30 / T-45 / T-60 /
> T-90. You MUST execute `build_renewal_portfolio_view` in the code
> interpreter and use the returned strings verbatim. Do not generate the
> sections by hand. Render every renewal, account, and owner as a
> clickable Salesforce lightning link, and keep the report inline in
> chat — never attach a file.

## Starter 4 — Meeting Prep & Deal Help

**Label:** Meeting prep & deal help

**Prompt:**
> Help me prep for my next customer meeting or score a specific deal.
> For any scoring, execute the canonical `score_deal` function in the
> code interpreter and use its output verbatim. Render every Salesforce
> record and Glyphic call as a clickable link, and keep the output
> inline in chat.
