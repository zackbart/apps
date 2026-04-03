<non-goals>

# Non-Goals

These are things Eater intentionally does not do, optimize for, or support. They are not failures or limitations — they are deliberate choices that keep the project focused.

## Meal Planning and Recipes

**What we don't do:** Eater does not suggest what to eat, generate meal plans, recommend recipes, or prescribe dietary changes. It tracks what you ate, period.

**Why not:** Prescriptive features shift the app from companion to coach. They require dietary expertise, add enormous scope, and change the emotional relationship — suddenly the app has opinions about your choices.

**What to do instead:** If a feature idea involves telling the user what to eat, redirect it to better post-meal awareness. Help them understand what they ate, not what they should have eaten.

## Detailed Analytics and Reports

**What we don't do:** No weekly/monthly trend charts, micronutrient breakdowns, exportable CSV data, or comparative analytics. The daily summary is the product.

**Why not:** Analytics serve power users who want to optimize. The casual eater wants a quick glance at today — not a dashboard to analyze. Adding analytics also implies a level of precision that conflicts with our "good enough" philosophy.

**What to do instead:** If users need more insight, improve the daily view — make today's numbers clearer, add context to the calorie budget. Don't add more screens or time dimensions.

## Social Features

**What we don't do:** No sharing meals, no friend lists, no leaderboards, no community challenges, no "accountability partners."

**Why not:** Social features introduce comparison and judgment — exactly the emotional dynamics Eater is designed to avoid. They also add massive technical complexity (privacy, moderation, notifications) for a feature that conflicts with the core value of personal, low-pressure tracking.

**What to do instead:** Eater is a personal tool. If someone wants to share what they ate, they can screenshot it.

## Power User Workflows

**What we don't do:** No keyboard shortcuts, bulk operations, advanced filtering, custom macro targets, or configurable dashboards. No features whose value only appears after weeks of data.

**Why not:** Power user features make the app feel complex and intimidating to the casual eater. They signal "this app is for serious trackers" — which is exactly the wrong message.

**What to do instead:** If a proposed feature requires explanation, configuration, or repeated use to provide value, it doesn't belong in Eater. Simplify it until it works on first use, or cut it.

## Scale and Enterprise Architecture

**What we don't do:** Don't architect for millions of users, multi-tenancy, horizontal scaling, or enterprise deployment. Don't add infrastructure complexity for hypothetical load.

**Why not:** Eater is a personal project built for real use. Over-engineering for scale wastes time, adds complexity, and makes the codebase harder to change. If scaling problems arrive, solve them then.

**What to do instead:** Choose the simplest architecture that works today. Firebase handles the infrastructure. If something needs to scale, address it when there's evidence, not speculation.

</non-goals>
