# Eater Web Design Brief

This document captures the design direction for the Eater web UI redesign. It serves as the source of truth for visual design decisions and will be used to guide implementation.

## Overall Aesthetic

**Vibe:** Playful and friendly — approachable, not intimidating. The app should feel like a companion, not a clinical tool.

**Inspiration apps:** Opal / Headspace (soft, warm, calming wellness with organic shapes) crossed with Bear / Things 3 (thoughtful minimal design with warm touches and great typography). Not gamified like Duolingo, not data-heavy like MyFitnessPal — somewhere in between that feels premium but cozy.

## Color Palette

**Direction:** Earthy greens and warm neutrals — forest, sage, cream, terracotta. Natural and grounded.

**Macro nutrient colors (earthy, distinct):**
- **Protein** — terracotta / warm clay
- **Carbs** — sage / muted green
- **Fat** — amber / golden warm
- **Calories** — primary brand color (deep forest/sage green)

**Semantic colors:**
- Success: warm green
- Warning: soft amber
- Error: muted coral/terracotta (not harsh red)
- Budget remaining: positive earthy green
- Over budget: soft coral

**Background:** Soft warm gradient (cream to sage), not flat. Creates depth without being distracting.

**Card surfaces:** White or near-white cards elevated on the gradient background. Clean and readable.

## Typography

**Family:** Rounded friendly — Nunito, Quicksand, or similar. Softer letterforms that feel warm and approachable rather than cold and technical.

**Hierarchy:**
- Page titles: bold, slightly larger
- Section headers: medium weight
- Body text / labels: regular weight
- Numbers: tabular (monospaced digits for alignment), bold for emphasis

## Layout & Information Design

**Data presentation:** Glanceable dashboards — big hero numbers, visual progress indicators, at-a-glance summaries. Users should understand their day in 2 seconds.

**Calorie budget (hero element):** Stacked bar segments showing eaten vs burned vs remaining as colored segments in one horizontal bar. Visual and immediately understandable.

**Meal entries:** Medium cards — each meal gets its own card with name, macros as colored pills/badges, and timestamp visible. Not too dense, not too heavy. Tappable for more detail.

## Surfaces & Depth

**Background:** Soft warm gradient (cream to sage) behind cards
**Cards:** White with subtle shadow or elevation — like paper on a warm surface
**Bottom nav:** Frosted glass bar — translucent blur effect, content scrolls behind it, like iOS native tab bar
**Overall feel:** Layered — background, cards, and nav bar create clear visual depth

## Animation & Micro-interactions

**Level:** Lively — make the app feel alive.
- Animated progress bars (stacked segments fill in on load)
- Number count-up animations for calorie totals
- Smooth spring transitions on navigation
- Card entrance animations (subtle slide/fade)
- Tap feedback on interactive elements
- Expanding/collapsing with smooth springs

Not flashy or distracting — every animation should feel purposeful and add to the sense of quality.

## Component Patterns

**Buttons:** Rounded corners (matching the friendly vibe), adequate touch targets (44px+)
**Badges/pills:** Rounded, colored by macro type, small but readable
**Cards:** Rounded corners (lg radius), subtle shadow, white surface
**Inputs:** Rounded, soft border, warm focus state (not harsh blue ring)
**Icons:** Lucide icon set (already in use), consistent sizing

## What to Avoid

- Clinical / sterile / cold aesthetics
- Harsh primary colors (electric blue, pure red)
- Dense data tables or spreadsheet-like layouts
- Small touch targets
- Flat, lifeless UI with no depth or character
- Generic "SaaS dashboard" feel
