"""
deal_health_scorer.py

A rules-based deal health scorer for the Sales Intelligence Agent.

Reads opportunities and accounts from the data/ folder, applies a small
set of explicit rules to score each OPEN opportunity, and prints a
summary. Also saves the scores to data/deal_scores.json so the next
step (adding Claude) can read them.

This file deliberately contains NO AI. The rules are auditable and
explainable on their own. Claude will enrich these scores in Step 7,
not replace them.

Run with:  python deal_health_scorer.py
"""

import json
from datetime import datetime

# Same "today" we used when generating the fake data, so dates line up.
TODAY = datetime(2026, 5, 20)


# ---------- Load data ----------

def load_json(path):
    with open(path, "r") as f:
        return json.load(f)


# ---------- Helpers ----------

def days_between(date_str, ref=TODAY):
    """
    How many days between date_str and ref.
    Positive  = date_str is in the past relative to ref.
    Negative  = date_str is in the future.
    """
    d = datetime.strptime(date_str, "%Y-%m-%d")
    return (ref - d).days


def is_open(opp):
    """A deal is 'open' if its stage hasn't reached Closed Won or Closed Lost."""
    return not opp["stage"].startswith("Closed")


# ---------- The scoring rules ----------

EARLY_STAGES = {"Prospecting", "Qualification", "Needs Analysis"}
LATE_STAGES = {"Proposal", "Negotiation"}


def score_deal(opp):
    """
    Score a single opportunity.
    Returns (score, list_of_risk_factors, health_label).
    Score starts at 100 and decreases for each rule the deal violates.
    """
    score = 100
    risks = []

    # Rule 1: Activity staleness
    days_stale = days_between(opp["last_activity_date"])
    if days_stale >= 60:
        score -= 40
        risks.append(f"Stalled — no activity in {days_stale} days")
    elif days_stale >= 30:
        score -= 20
        risks.append(f"Activity is stale ({days_stale} days since last touch)")
    elif days_stale >= 14:
        score -= 10
        risks.append(f"Engagement slowing ({days_stale} days since last touch)")

    # Rule 2: Missing next step
    if not opp.get("next_step"):
        score -= 15
        risks.append("No next step recorded")

    # Rule 3: Close date already in the past
    close_offset = days_between(opp["close_date"])
    if close_offset > 0:
        score -= 25
        risks.append(f"Close date slipped past ({close_offset} days ago)")
    # Rule 4: Close date soon but deal is still early
    elif close_offset > -14 and opp["stage"] in EARLY_STAGES:
        score -= 15
        risks.append("Close date is within 2 weeks but deal is still in early stage")

    # Rule 5: Late-stage + known competitor + slowing activity = compound risk
    if (
        opp["stage"] in LATE_STAGES
        and opp.get("competitor")
        and days_stale >= 14
    ):
        score -= 10
        risks.append(
            f"Late-stage deal vs {opp['competitor']} with slowing engagement"
        )

    # Floor at 0 so a deal can never score negative
    score = max(0, score)

    if score >= 80:
        label = "Healthy"
    elif score >= 60:
        label = "Watch"
    elif score >= 40:
        label = "At Risk"
    else:
        label = "Critical"

    return score, risks, label


# ---------- Main ----------

def main():
    opportunities = load_json("data/opportunities.json")
    accounts = load_json("data/accounts.json")
    account_lookup = {a["id"]: a["name"] for a in accounts}

    results = []
    for opp in opportunities:
        if not is_open(opp):
            continue
        score, risks, label = score_deal(opp)
        results.append({
            "id": opp["id"],
            "name": opp["name"],
            "account": account_lookup.get(opp["account_id"], "Unknown"),
            "stage": opp["stage"],
            "owner": opp["owner"],
            "amount": opp["amount"],
            "score": score,
            "label": label,
            "risk_factors": risks,
        })

    # Worst deals at the top.
    results.sort(key=lambda r: r["score"])

    # ----- Summary table -----
    print(f"Scored {len(results)} open deals.\n")
    print(f"{'Health':<10} {'Score':<7} {'Deal':<48} {'Stage':<16} {'Owner':<18}")
    print("-" * 100)
    for r in results:
        print(
            f"{r['label']:<10} {r['score']:<7} "
            f"{r['name'][:46]:<48} {r['stage']:<16} {r['owner']:<18}"
        )

    # ----- Health distribution -----
    print("\nHealth distribution:")
    dist = {}
    for r in results:
        dist[r["label"]] = dist.get(r["label"], 0) + 1
    for label in ["Healthy", "Watch", "At Risk", "Critical"]:
        if label in dist:
            print(f"  {label:<10} {dist[label]}")

    # ----- Detail on the worst 3 -----
    print("\nDetail on the 3 most at-risk deals:")
    for r in results[:3]:
        print(f"\n  {r['name']} ({r['id']}) — {r['label']} ({r['score']}/100)")
        print(
            f"    Owner: {r['owner']}  |  Stage: {r['stage']}  "
            f"|  Amount: ${r['amount']:,}"
        )
        for risk in r["risk_factors"]:
            print(f"    - {risk}")

    # ----- Save scores for Step 7 -----
    with open("data/deal_scores.json", "w") as f:
        json.dump(results, f, indent=2)
    print("\nScores saved to data/deal_scores.json")


if __name__ == "__main__":
    main()
