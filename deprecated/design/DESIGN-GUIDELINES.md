# Eater Design Guidelines

Shared design system for the Eater web and iOS apps. This is the single source of truth for visual design decisions. Both platforms should follow these guidelines to maintain a consistent experience.

## Personality

**Playful and friendly.** The app should feel like a companion, not a clinical tool. Warm, approachable, premium but cozy. Think Opal/Headspace meets Bear/Things 3.

**What to avoid:** Clinical or sterile aesthetics. Harsh primary colors. Dense data tables. Generic "SaaS dashboard" feel. Small touch targets. Flat lifeless UI with no depth.

## Color Palette

All colors are defined in OKLch for perceptual uniformity. Hex approximations provided for reference.

### Core Palette

| Token | OKLch | Hex (approx) | Usage |
|---|---|---|---|
| **Primary** | `oklch(0.45 0.12 148)` | `#2d6b3f` | Brand, CTAs, active states, calorie highlights |
| **Background** | `oklch(0.97 0.008 80)` | `#f5f0e8` | Warm cream page background |
| **Card** | `oklch(0.995 0.003 80)` | `#fffdf9` | Card/surface fill |
| **Foreground** | `oklch(0.18 0.02 75)` | `#2c2720` | Primary text |
| **Muted** | `oklch(0.94 0.012 80)` | `#ece5d8` | Muted backgrounds, input fills |
| **Muted foreground** | `oklch(0.45 0.02 75)` | `#706a5e` | Secondary text, labels |
| **Border** | `oklch(0.90 0.015 80)` | `#ddd5c8` | Card borders, dividers |
| **Destructive** | `oklch(0.58 0.16 30)` | `#c75a3a` | Errors, over-budget, muted coral |
| **Success** | `oklch(0.55 0.14 152)` | `#3a8a5c` | Positive states, on-target |
| **Warning** | `oklch(0.72 0.14 70)` | `#c49a3a` | Burns, caution, amber |

### Macro Nutrient Colors

Each macronutrient has a distinct earthy color used for pills, badges, and cell backgrounds.

| Macro | OKLch | Hex (approx) | Character |
|---|---|---|---|
| **Protein** | `oklch(0.6 0.14 35)` | `#c07048` | Terracotta / warm clay |
| **Carbs** | `oklch(0.58 0.1 155)` | `#4a8a6a` | Sage / muted green |
| **Fat** | `oklch(0.7 0.14 75)` | `#b89840` | Amber / golden warm |
| **Calories** | Same as Primary | `#2d6b3f` | Forest green (uses primary) |

### Background Treatment

Body/screen background uses a soft warm gradient, not a flat color:
- **Web:** `linear-gradient(145deg, oklch(0.96 0.01 80), oklch(0.93 0.02 145))` — cream to sage, fixed
- **iOS:** Match with a similar warm gradient or use the system background with warm tinting

Cards and surfaces are solid (not transparent) to create clear elevation over the gradient.

## Typography

**Font family:** Nunito — rounded, friendly letterforms. Warm and approachable.

**Weights:**
- 400: Body text, descriptions
- 500: Labels, secondary elements
- 600: Section headers, button text
- 700: Card titles, emphasis
- 800: Hero numbers (calorie counts, big stats)

**Numbers:** Use tabular (monospaced) figures for alignment. On web: `font-variant-numeric: tabular-nums`. On iOS: `.monospacedDigit()` modifier.

**Hierarchy:**
- Page title: 20px/bold
- Section header: 14px/semibold
- Body: 14px/regular
- Caption/label: 12px/medium
- Micro label: 10-11px/semibold

## Spacing

Consistent spacing scale used across both platforms:

| Token | Value | Usage |
|---|---|---|
| xs | 4px | Tight gaps (icon-to-text) |
| sm | 8px | Small padding, list gaps |
| md | 16px | Standard padding, card content |
| lg | 24px | Section spacing |
| xl | 32px | Page-level margins |

## Corner Radius

Friendlier, rounder corners throughout:

| Token | Web | iOS | Usage |
|---|---|---|---|
| sm | 8px | 8pt | Small elements, badges |
| md | 10px | 12pt | Inputs, buttons |
| lg | 14px | 20pt | Cards, sheets |
| xl | 16px | 20pt | Large cards, modals |

## Components

### Cards
- Rounded corners (lg radius)
- Solid white/cream surface on gradient background
- Subtle warm shadow for elevation: `0 2px 16px rgba(0,0,0,0.06)`
- Thin border in warm border color

### Buttons
- Rounded corners (xl radius on web, continuous corners on iOS)
- Touch targets minimum 44px height
- Subtle press feedback (scale to 97% on web, highlight on iOS)
- Primary: forest green fill, white text
- Outline: white fill, border, hover to accent

### Badges / Pills
- Fully rounded (pill shape)
- Macro-colored background at 12% opacity with macro-colored text
- Used for confidence levels, source labels, macro values

### Bottom Tab Bar (Web) / Tab Bar (iOS)
- 3 tabs: Today, History, Settings
- Frosted glass effect (backdrop blur)
- Semi-transparent background
- Active tab: primary color
- Inactive: muted foreground

### Calorie Budget Display
- Stacked horizontal bar with 2 segments: eaten (primary) and remaining (primary at 15% opacity)
- Over-budget state: full bar in destructive/coral color
- Animated fill on load (700ms ease-out)
- Hero number above with count-up animation
- Labels below: "X eaten · Y budget"

### Macro Cells
- Grid layout (2-col on mobile, 4-col when space allows)
- Each cell colored by macro type (10% opacity background + matching text)
- Rounded corners (xl)
- Bold number with small unit suffix
- Label below in matching color at reduced opacity

## Animation

**Level: Lively.** Every animation should feel purposeful and add quality.

| Element | Animation | Duration | Easing |
|---|---|---|---|
| Calorie bar segments | Width transition on mount | 700ms | ease-out (cubic) |
| Hero calorie number | Count-up from 0 | 700ms | ease-out cubic |
| Button press | Scale to 97% | 200ms | ease-out |
| Tab transitions | Smooth color change | 200ms | ease-out |
| Card entrance | Fade + slight slide up | 300ms | ease-out |
| Expandable rows | Height + opacity | 200ms | spring (snappy on iOS) |

## Platform-Specific Notes

### Web
- Mobile-only layout: max-width 430px centered, even on desktop
- Tailwind CSS 4.1 with `@theme inline` tokens in `styles.css`
- Shadcn-style CVA component library in `components/ui/`
- Nunito loaded via Google Fonts CDN

### iOS
- SwiftUI with `@Observable` services
- Colors defined in `Utilities/Colors.swift` — **must be updated to match this guideline**
- Spacing/radius in `Utilities/DesignTokens.swift` — already aligned
- Glass card modifier uses `.glassEffect()` for frosted surfaces
- System dynamic type support via `@ScaledMetric`

## iOS Color Migration

The iOS app's `Colors.swift` currently uses the old palette and needs updating to match:

| Current iOS | New value | Notes |
|---|---|---|
| `.brand` `#006B57` | `#2d6b3f` (primary) | Shift from teal to forest green |
| `.burn` `#F59E0B` | `#c49a3a` (warning) | Slightly earthier amber |
| `.success` `.green` | `#3a8a5c` (success) | Warmer green |
| `.error` `.red` | `#c75a3a` (destructive) | Muted coral instead of pure red |
| *(new)* `.protein` | `#c07048` | Terracotta |
| *(new)* `.carbs` | `#4a8a6a` | Sage |
| *(new)* `.fat` | `#b89840` | Amber |
