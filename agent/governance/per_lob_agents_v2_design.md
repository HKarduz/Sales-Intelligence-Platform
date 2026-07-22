# Per-Line-of-Business Agent Design (V2)

## Purpose
Marcus's meeting feedback: *"Let's get this agent working pretty well... and then we can separate it out to like each individual team. Because they're going to have their own [different metrics]."*

This document captures the architecture and per-LoB
customizations for spinning up business-unit-specific agents
after the core (unified) agent is validated and shipped.

## Lines of Business

| LoB | Primary Products | Primary Competitors | Deal Cycle | Stalled Threshold |
|---|---|---|---|---|
| Packaging | Kiwiplan, Amtech, Comsense | Amtech, others on watch list | Months to years | 30-45 days |
| Manufacturing | Proficient, ParityFactory, InfinityQS | SAP, NetSuite | Weeks to months | 14-21 days |
| Distribution | DDI, eCommerce, Pepperi | NetSuite, Epicor | Weeks to months | 14 days |
| Quality | InfinityQS, ProFicient | SAP, custom solutions | Weeks to months | 14-21 days |

## Architecture options

**Option A — One agent, LoB scope parameter (recommended).** The current agent supports all four LoBs. Users specify which LoB they care about via prompt scoping (already supported via P0-E time/account scope inference). Per-LoB thresholds and competitive focus are stored as configuration values the agent loads when the LoB is specified.

Pros: One codebase, one maintenance burden, consistent governance, easy to add a new LoB.
Cons: Requires explicit LoB scoping per request; default behavior is org-wide.

**Option B — One agent per LoB.** Each LoB has its own ChatGPT Agent instance with its own configuration and skills. Sales reps in each LoB use their own agent.

Pros: Customization can go deep; no LoB confusion at the prompt level.
Cons: Quadruples maintenance burden; every skill change needs to land in four places; governance enforcement is split.

**Recommendation:** Option A. Add an "LoB scope" parameter to the prompt-handling layer, surface LoB in scope disclosure, and load per-LoB config when specified.

## Per-LoB customizations (V2 ship targets)

### Stalled thresholds
Different LoBs have different normal-cadence call frequencies. The current 14-day stalled threshold is right for Distribution and Quality. Packaging needs 30-45 days; Manufacturing 14-21 days.

Implementation: a per-LoB stalled threshold lookup in the rubric. Default to 14 days; override per LoB when specified.

### Competitive landscape
Each LoB faces different competitors. Battle card pulls should default to the LoB-relevant set.

| LoB | Auto-loaded battle cards |
|---|---|
| Packaging | amtech, _watch_list (Aptean, NorthScope, etc.) |
| Distribution | netsuite, epicor, _watch_list |
| Manufacturing | sap, _watch_list (Plex, IQMS) |
| Quality | sap, infinityqs-internal |

### Product line focus for concentration patterns
Product concentration patterns should use LoB-relevant product brands. Currently the agent runs the full Product_Brands__c distribution — for LoB-scoped runs, filter to that LoB's brands first.

### Owner classification
Owner classification rules are stable across LoBs (Net New Sales, Strategic Account Management, Account Management, etc.). No change needed.

### Reporting cadence
- Packaging: monthly pipeline review (longer cycles)
- Distribution / Manufacturing / Quality: weekly (current default)

## Implementation plan when V2 ships

1. Add LoB scope to prompt-handling: agent asks "Which line of business?" if a request would benefit AND none is specified. Default: org-wide when none provided.

2. Configuration file `agent/config/lob_config.yaml` (new): per-LoB stalled threshold, battle card defaults, product brand filter list, reporting cadence.

3. Skills load LoB config at runtime via the agent's standard data-loading pathway.

4. Scope disclosure in all reports: "Scoped to [LoB name] line of business" when LoB filter is applied.

5. Validation: spin up four sample runs (one per LoB) and confirm the output reflects LoB-appropriate competitors, thresholds, and product patterns.

## What's NOT changing in V2
- Governance posture (advisory only, no individual rep evaluation, approved-source-only competitive content)
- The core skill structure (Weekly Pipeline Review, CRM Hygiene, Per-Deal Scoring, etc.)
- The unified agent UI — users interact with one agent, LoB is a scope parameter

## Open questions for stakeholder before LoB rollout
1. Is the LoB list above (Packaging, Manufacturing, Distribution, Quality) the right cut, or are there sub-LoBs we should also segment (e.g., Packaging-Corrugated vs Packaging-Folding)?
2. Are the stalled thresholds above (30-45 / 14-21 / 14 / 14-21) right per LoB? Marcus mentioned Packaging deals can go a month between calls without being unhealthy.
3. Should the LoB agent ask for LoB once per session, or expect users to scope explicitly each time?
4. Is there an LoB-specific stakeholder for each (GM-level) we should validate the customization with?