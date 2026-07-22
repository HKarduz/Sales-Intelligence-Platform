"""
generate_fake_data.py

Creates realistic fake Salesforce-style data for the Sales Intelligence Agent.

Outputs four JSON files into a new `data/` folder:
  - accounts.json       (companies)
  - contacts.json       (people at those companies)
  - opportunities.json  (deals - the main object the agent will score)
  - activities.json     (calls / emails / meetings tied to deals)

Run with:  python generate_fake_data.py
"""

import json
import os
import random
from datetime import datetime, timedelta

# A seed makes random choices the same every run, so testing is predictable.
random.seed(42)

# Pretend "today" so our relative dates stay stable while we develop.
TODAY = datetime(2026, 5, 20)


# ---------- Source lists we will mix and match ----------

ACCOUNTS_SEED = [
    {"name": "Acme Manufacturing", "industry": "Manufacturing", "segment": "Enterprise", "region": "NA"},
    {"name": "Globex Industries", "industry": "Distribution", "segment": "Enterprise", "region": "NA"},
    {"name": "Initech Solutions", "industry": "Software", "segment": "Mid-Market", "region": "NA"},
    {"name": "Umbrella Group", "industry": "Manufacturing", "segment": "Enterprise", "region": "EMEA"},
    {"name": "Hooli Tech", "industry": "Software", "segment": "Enterprise", "region": "NA"},
    {"name": "Pied Piper", "industry": "Software", "segment": "Mid-Market", "region": "NA"},
    {"name": "Stark Industries", "industry": "Manufacturing", "segment": "Enterprise", "region": "NA"},
    {"name": "Wayne Enterprises", "industry": "Distribution", "segment": "Enterprise", "region": "NA"},
    {"name": "Wonka Corp", "industry": "Food & Beverage", "segment": "Mid-Market", "region": "NA"},
    {"name": "Cyberdyne Systems", "industry": "Manufacturing", "segment": "Mid-Market", "region": "APAC"},
    {"name": "Tyrell Corp", "industry": "Software", "segment": "SMB", "region": "NA"},
    {"name": "Massive Dynamic", "industry": "Distribution", "segment": "Enterprise", "region": "EMEA"},
    {"name": "Aperture Science", "industry": "Manufacturing", "segment": "Mid-Market", "region": "NA"},
    {"name": "InGen Bio", "industry": "Healthcare", "segment": "Mid-Market", "region": "NA"},
    {"name": "Soylent Foods", "industry": "Food & Beverage", "segment": "SMB", "region": "NA"},
]

REPS = ["Sarah Chen", "Mike Rodriguez", "Jamie Patel", "Alex Kim", "Taylor Brown"]

COMPETITORS = ["Epicor", "NetSuite", "SAP", "Acumatica", "Microsoft Dynamics"]

STAGE_PROBABILITY = {
    "Prospecting": 10,
    "Qualification": 25,
    "Needs Analysis": 40,
    "Proposal": 60,
    "Negotiation": 80,
    "Closed Won": 100,
    "Closed Lost": 0,
}

LOSS_REASONS = ["Price", "Lost to competitor", "No decision", "Timing", "Wrong fit"]

CONTACT_ROLES = ["Decision Maker", "Champion", "Influencer", "Evaluator", "Blocker"]

CONTACT_TITLES = [
    "VP Operations", "Director IT", "CFO", "Operations Manager",
    "CIO", "CEO", "Procurement Manager", "VP Finance",
]

FIRST_NAMES = ["John", "Jane", "Robert", "Emily", "Michael", "Sarah",
               "David", "Lisa", "Chris", "Amanda", "Brian", "Jessica"]
LAST_NAMES = ["Smith", "Johnson", "Williams", "Brown", "Jones",
              "Garcia", "Miller", "Davis", "Wilson", "Anderson"]

DEAL_NAME_SUFFIXES = [
    "ERP Upgrade", "Distribution Platform", "New Implementation",
    "Module Expansion", "License Renewal", "Cloud Migration",
]


# ---------- Helpers ----------

def days_ago(n):
    """Date string for n days before TODAY."""
    return (TODAY - timedelta(days=n)).strftime("%Y-%m-%d")

def days_ahead(n):
    """Date string for n days after TODAY."""
    return (TODAY + timedelta(days=n)).strftime("%Y-%m-%d")


# ---------- Builders ----------

def build_accounts():
    accounts = []
    for i, a in enumerate(ACCOUNTS_SEED, start=1):
        accounts.append({
            "id": f"ACC-{i:03d}",
            "name": a["name"],
            "industry": a["industry"],
            "segment": a["segment"],
            "region": a["region"],
        })
    return accounts


def build_contacts(accounts):
    contacts = []
    counter = 1
    for account in accounts:
        for _ in range(random.randint(2, 4)):
            first = random.choice(FIRST_NAMES)
            last = random.choice(LAST_NAMES)
            domain = account["name"].lower().replace(" ", "")
            contacts.append({
                "id": f"CON-{counter:03d}",
                "account_id": account["id"],
                "name": f"{first} {last}",
                "title": random.choice(CONTACT_TITLES),
                "email": f"{first.lower()}.{last.lower()}@{domain}.com",
                "role": random.choice(CONTACT_ROLES),
            })
            counter += 1
    return contacts


def build_opportunities(accounts):
    """
    Hand-picked mix of deal types so the agent has real variety to score.
    Each template tuple is:
      (stage, created_days_ago, last_activity_days_ago,
       has_next_step, has_competitor, close_days_from_today)
    """
    templates = [
        # Healthy late-stage deals
        ("Negotiation",     120,  3, True,  True,  14),
        ("Proposal",         85,  5, True,  True,  21),
        ("Negotiation",     110,  2, True,  False,  7),
        ("Proposal",         70,  4, True,  True,  30),
        # Healthy early-mid stage
        ("Needs Analysis",   45,  6, True,  False, 60),
        ("Qualification",    25,  7, True,  False, 75),
        # At-risk: stale activity, missing fields, slipping close dates
        ("Proposal",         95, 35, False, True,  -5),   # close date in the past
        ("Negotiation",     130, 28, False, True,  10),
        ("Needs Analysis",   80, 45, False, False, 30),
        # Stalled (60+ days no activity)
        ("Qualification",   150, 75, False, False, 45),
        ("Proposal",        200, 90, False, True,   0),
        # Recently closed won (for win-pattern analysis)
        ("Closed Won",       95,  5, True,  True,  -5),
        ("Closed Won",      140, 10, True,  False, -10),
        ("Closed Won",       80,  2, True,  True,  -2),
        # Recently closed lost (for loss-pattern analysis)
        ("Closed Lost",     110, 15, True,  True, -15),
        ("Closed Lost",     130, 20, True,  True, -20),
        # Early prospecting
        ("Prospecting",      10,  8, True,  False, 120),
        ("Prospecting",      15, 12, False, False, 100),
    ]

    opportunities = []
    for i, t in enumerate(templates, start=1):
        stage, created_ago, last_activity_ago, has_next_step, has_competitor, close_offset = t
        account = random.choice(accounts)
        amount = random.choice([25_000, 50_000, 75_000, 100_000, 150_000, 250_000, 500_000])

        opp = {
            "id": f"OPP-{i:03d}",
            "name": f"{account['name']} - {random.choice(DEAL_NAME_SUFFIXES)}",
            "account_id": account["id"],
            "amount": amount,
            "stage": stage,
            "probability": STAGE_PROBABILITY[stage],
            "owner": random.choice(REPS),
            "created_date": days_ago(created_ago),
            "close_date": days_ahead(close_offset),
            "last_activity_date": days_ago(last_activity_ago),
            "next_step": "Send revised proposal next Tuesday" if has_next_step else "",
            "competitor": random.choice(COMPETITORS) if has_competitor else None,
            "forecast_category": (
                "Commit" if stage == "Negotiation"
                else "Best Case" if stage == "Proposal"
                else "Closed" if stage.startswith("Closed")
                else "Pipeline"
            ),
            "loss_reason": random.choice(LOSS_REASONS) if stage == "Closed Lost" else None,
            "description": (
                f"{stage} stage deal with {account['name']}. "
                + ("Active discussions ongoing." if has_next_step else "No clear next step recorded.")
            ),
        }
        opportunities.append(opp)
    return opportunities


def build_activities(opportunities):
    activities = []
    counter = 1
    for opp in opportunities:
        last_activity_ago = (TODAY - datetime.strptime(opp["last_activity_date"], "%Y-%m-%d")).days

        # Active deals have more activities; stale ones have fewer.
        if last_activity_ago < 14:
            n = random.randint(4, 8)
        elif last_activity_ago < 45:
            n = random.randint(2, 4)
        else:
            n = random.randint(0, 2)

        for _ in range(n):
            activity_type = random.choice(["Call", "Email", "Meeting"])
            days_back = random.randint(last_activity_ago, last_activity_ago + 30)
            activities.append({
                "id": f"ACT-{counter:04d}",
                "opportunity_id": opp["id"],
                "type": activity_type,
                "date": days_ago(days_back),
                "subject": f"{activity_type} re: {opp['name'][:40]}",
                "outcome": random.choice([
                    "Customer engaged, asked for follow-up",
                    "Discussed pricing concerns",
                    "Demo went well",
                    "Need to bring in technical team",
                    "Awaiting response",
                    "Discussed competitor comparison",
                ]),
            })
            counter += 1
    return activities


# ---------- Save + summary ----------

def main():
    os.makedirs("data", exist_ok=True)

    accounts = build_accounts()
    contacts = build_contacts(accounts)
    opportunities = build_opportunities(accounts)
    activities = build_activities(opportunities)

    with open("data/accounts.json", "w") as f:
        json.dump(accounts, f, indent=2)
    with open("data/contacts.json", "w") as f:
        json.dump(contacts, f, indent=2)
    with open("data/opportunities.json", "w") as f:
        json.dump(opportunities, f, indent=2)
    with open("data/activities.json", "w") as f:
        json.dump(activities, f, indent=2)

    print("Fake Salesforce data generated.")
    print(f"  Accounts:       {len(accounts)}")
    print(f"  Contacts:       {len(contacts)}")
    print(f"  Opportunities:  {len(opportunities)}")
    print(f"  Activities:     {len(activities)}")
    print()
    print("Stage breakdown:")
    stages = {}
    for opp in opportunities:
        stages[opp["stage"]] = stages.get(opp["stage"], 0) + 1
    for stage, count in sorted(stages.items()):
        print(f"  {stage:<16} {count}")
    print()
    print("Files written to the data/ folder.")


if __name__ == "__main__":
    main()
