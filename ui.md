# Eater iOS — UI Specification

Native SwiftUI app. Same backend (Firebase Auth, Firestore, Anthropic API via server functions). Three main tabs + login flow.

---

## Design System

### Typography
- **Font:** SF Pro (system default)
- **Large Title:** 34pt bold — screen headers
- **Title 2:** 22pt bold — card headers, section titles
- **Title 3:** 20pt semibold — meal names, activity names
- **Headline:** 17pt semibold — labels, tab items
- **Body:** 17pt regular — descriptions, notes
- **Callout:** 16pt regular — secondary info
- **Caption:** 12pt regular — timestamps, badges

### Colors
| Token | Light | Dark | Usage |
|-------|-------|------|-------|
| `brand` | #006B57 (deep teal) | #00A88A | Primary actions, calorie highlights |
| `burn` | #F59E0B (amber) | #FBBF24 | Burned calories, fire icons, Strava |
| `positive` | #16A34A (green) | #4ADE80 | Under budget, high confidence |
| `negative` | #DC2626 (red) | #F87171 | Over budget, low confidence, errors |
| `medium` | #CA8A04 (yellow) | #FACC15 | Medium confidence |
| `surface` | systemGroupedBackground | — | Screen backgrounds |
| `card` | white | secondarySystemGroupedBackground | Card fills |

### Spacing
- Screen padding: 16pt horizontal
- Card padding: 16pt all sides
- Section gap: 24pt
- Inter-card gap: 12pt
- Inline element gap: 8pt

### Components

**MacroGrid** — Reused on home, history detail, and meal result.
```
┌──────────┬──────────┐
│ 520 kcal │  42g     │
│ Calories │ Protein  │
├──────────┼──────────┤
│  65g     │  18g     │
│ Carbs    │ Fat      │
└──────────┴──────────┘
```
- 2x2 grid of rounded-rect cells
- Value: Title 2, bold
- Label: Caption, secondary color
- Calories cell uses `brand` tint

**ConfidenceBadge** — Capsule pill with icon + text.
- High: green, checkmark.circle.fill
- Medium: yellow, exclamationmark.circle.fill
- Low: red, xmark.circle.fill

**SourceBadge** — Small capsule for burn source.
- "Strava": orange background, white text
- "Steps": gray background
- "API": gray background

**BurnRow** — Horizontal row for activity display.
```
🔥 Morning Run        45 min     320 kcal
   Strava · 8:32 AM
```

**MealRow** — Expandable row with chevron.
```
Grilled Chicken Bowl          520 kcal
 ● High · 12:34 PM              ▾
```
Expands to show MacroGrid + portion notes.

---

## Screen 1: Login

Entry point for unauthenticated users.

### Layout
```
┌─────────────────────────────┐
│                             │
│                             │
│         🍽 (SF Symbol)      │
│                             │
│          Eater              │  ← Large Title
│   AI-powered macro tracker  │  ← Body, secondary
│                             │
│  ┌───────────────────────┐  │
│  │ 🔵 Sign in with Google│  │  ← Prominent button
│  └───────────────────────┘  │
│                             │
│     Continue with Apple     │  ← Secondary (future)
│                             │
│                             │
└─────────────────────────────┘
```

### Behavior
- Firebase Auth Google sign-in (native `GoogleSignIn` SDK)
- Show inline error below button if sign-in fails
- Activity indicator replaces button text while authenticating
- On success → navigate to Tab Bar (Home)

---

## Screen 2: Home (Tab 1 — "Today")

Primary screen. Today's summary + meal logging.

### Tab Bar Item
- Icon: `house.fill`
- Label: "Today"

### Layout
```
┌─────────────────────────────┐
│ Today                       │  ← Navigation large title
├─────────────────────────────┤
│                             │
│  ┌───────────────────────┐  │
│  │      1,284            │  │  ← Title: 48pt bold, colored
│  │  calories remaining   │  │  ← Body, secondary
│  │                       │  │
│  │  820 eaten of 2,104   │  │  ← Callout, secondary
│  │  budget               │  │
│  │                       │  │
│  │  ┌────────┬────────┐  │  │
│  │  │820 kcal│  52g   │  │  │  ← MacroGrid (today's totals)
│  │  │Calories│Protein │  │  │
│  │  ├────────┼────────┤  │  │
│  │  │  95g   │  28g   │  │  │
│  │  │ Carbs  │  Fat   │  │  │
│  │  └────────┴────────┘  │  │
│  └───────────────────────┘  │
│                             │
│  ┌───────────────────────┐  │
│  │ 📷 Tap to snap a meal │  │  ← Photo capture area
│  │     or add from       │  │     Dashed border
│  │     photo library     │  │
│  └───────────────────────┘  │
│                             │
│  ┌───────────────────────┐  │
│  │ Describe your meal... │  │  ← TextField, optional
│  └───────────────────────┘  │
│                             │
│  ┌───────────────────────┐  │
│  │    Analyze Meal        │  │  ← Primary button, full width
│  └───────────────────────┘  │
│                             │
│  ── Latest Meal ─────────── │  ← Section header
│                             │
│  ┌───────────────────────┐  │
│  │ Grilled Chicken Bowl  │  │  ← MealResultCard
│  │ 12:34 PM  ● High      │  │
│  │                       │  │
│  │ ┌────────┬────────┐   │  │
│  │ │520 kcal│  42g   │   │  │
│  │ │Calories│Protein │   │  │
│  │ ├────────┼────────┤   │  │
│  │ │  65g   │  18g   │   │  │
│  │ │ Carbs  │  Fat   │   │  │
│  │ └────────┴────────┘   │  │
│  │                       │  │
│  │ ┌─ Portion Notes ───┐ │  │
│  │ │ Estimated for a   │ │  │
│  │ │ standard serving  │ │  │
│  │ └───────────────────┘ │  │
│  └───────────────────────┘  │
│                             │
└─────────────────────────────┘
```

### States

**No burns tracked:**
- Replace calorie remaining number with prompt: "Set your daily steps to see your calorie budget"
- Link to Activity tab

**Over budget:**
- Number turns `negative` (red)
- Text: "calories over budget"

**Right on target (±10 kcal):**
- Number is secondary gray
- Text: "calories — right on target"

**Analyzing (loading):**
- Button shows progress spinner
- Photo area and text field disabled
- Pulsing shimmer placeholder where result card will appear

### Photo Capture
- Tap opens action sheet: "Take Photo" / "Choose from Library" / "Cancel"
- Camera uses `UIImagePickerController` (or PhotosUI `PHPickerViewController`)
- Selected image shows as preview with "×" dismiss button overlay
- Image compressed to JPEG, base64 encoded before sending

### Behavior
- Pull-to-refresh reloads today's data
- Auto-syncs Strava on appear if connection exists and last sync > 1 hour ago
- Days roll over at 4:00 AM (meals before 4 AM belong to previous day)

---

## Screen 3: History (Tab 2)

All meals and burns grouped by day.

### Tab Bar Item
- Icon: `clock.fill`
- Label: "History"

### Layout
```
┌─────────────────────────────┐
│ History                     │  ← Navigation large title
│ 24 meals · 12 burns        │  ← Subtitle, secondary
├─────────────────────────────┤
│                             │
│  ── Today ──────────────── │  ← Section header
│  820 kcal · -320 burned    │
│  Net: 500 · P52 · C95 · F28│  ← Day summary row
│                             │
│  ┌───────────────────────┐  │
│  │ Grilled Chicken Bowl  │  │
│  │ ● High · 12:34 PM     │  │  ← MealRow (expandable)
│  │              520 kcal ▾│  │
│  ├───────────────────────┤  │
│  │ 🔥 Morning Run        │  │
│  │ Strava · 45 min       │  │  ← BurnRow
│  │              320 kcal  │  │
│  ├───────────────────────┤  │
│  │ Oatmeal with Berries  │  │
│  │ ● Medium · 8:15 AM    │  │  ← MealRow
│  │              300 kcal ▾│  │
│  └───────────────────────┘  │
│                             │
│  ── Yesterday ──────────── │
│  ...                        │
│                             │
│  ── Monday, Mar 21 ─────── │
│  ...                        │
│                             │
└─────────────────────────────┘
```

### Expanded Meal Row
```
┌───────────────────────────┐
│ Grilled Chicken Bowl      │
│ ● High · 12:34 PM        │
│              520 kcal  ▴  │
│                           │
│ ┌────────┬────────┐       │
│ │520 kcal│  42g   │       │  ← MacroGrid
│ │Calories│Protein │       │
│ ├────────┼────────┤       │
│ │  65g   │  18g   │       │
│ │ Carbs  │  Fat   │       │
│ └────────┴────────┘       │
│                           │
│ ┌─ Portion Notes ───────┐ │
│ │ Estimated for a       │ │
│ │ standard serving...   │ │
│ └───────────────────────┘ │
└───────────────────────────┘
```

### Empty State
- Centered illustration (fork + knife SF Symbol)
- "No meals yet"
- "Log your first meal" button → navigates to Home tab

### Behavior
- Scroll is one continuous list, grouped by day
- Days sorted newest first
- Tap meal row to expand/collapse (animated)
- Burn rows are not expandable (static display)
- Pull-to-refresh reloads all data

---

## Screen 4: Activity (Tab 3)

Step tracking + Strava connection management.

### Tab Bar Item
- Icon: `flame.fill`
- Label: "Activity"

### Layout
```
┌─────────────────────────────┐
│ Activity                    │  ← Navigation large title
│ Track calorie burn from     │
│ steps or Strava.            │
├─────────────────────────────┤
│                             │
│  ┌───────────────────────┐  │
│  │ 🦶 Daily Steps        │  │  ← Card
│  │                       │  │
│  │ Estimates total daily  │  │
│  │ burn (BMR + activity)  │  │
│  │ Applies to all days.   │  │
│  │                       │  │
│  │ ┌──────────┬───────┐  │  │
│  │ │ 8,000    │ Save  │  │  │  ← Number field + button
│  │ └──────────┴───────┘  │  │
│  │                       │  │
│  │ Current: 8,000        │  │
│  │ steps/day → 2,104     │  │
│  │ kcal/day              │  │
│  └───────────────────────┘  │
│                             │
│  ┌───────────────────────┐  │
│  │ Ⓢ Strava    Connected │  │  ← Strava card + badge
│  │                       │  │
│  │ Sync activities and   │  │
│  │ calorie burns.        │  │
│  │                       │  │
│  │ ┌─────────┬──────────┐│  │
│  │ │ Sync Now│Disconnect││  │
│  │ └─────────┴──────────┘│  │
│  │                       │  │
│  │ Last synced 2h ago    │  │
│  └───────────────────────┘  │
│                             │
│  ┌───────────────────────┐  │
│  │ ❤️ Apple Health       │  │  ← NEW — HealthKit card
│  │                       │  │
│  │ Sync workouts and     │  │
│  │ active calories        │  │
│  │ directly from Health. │  │
│  │                       │  │
│  │ ┌───────────────────┐ │  │
│  │ │  Connect Health   │ │  │  ← Primary button
│  │ └───────────────────┘ │  │
│  └───────────────────────┘  │
│                             │
│  ── Recent Burns ────────── │  ← Section header
│                             │
│  ┌───────────────────────┐  │
│  │ 🔥 Morning Run        │  │
│  │ Strava · 45 min       │  │
│  │ Mar 23        320 kcal│  │
│  ├───────────────────────┤  │
│  │ 🔥 Afternoon Walk     │  │
│  │ Apple Health · 32 min │  │
│  │ Mar 23        180 kcal│  │
│  └───────────────────────┘  │
│                             │
└─────────────────────────────┘
```

### Strava States

**Not connected:**
```
┌───────────────────────────┐
│ Ⓢ Strava   Not connected │
│                           │
│ Sync activities and       │
│ calorie burns.            │
│                           │
│ ┌───────────────────────┐ │
│ │   Connect Strava      │ │
│ └───────────────────────┘ │
└───────────────────────────┘
```

### Apple Health States

**Connected:**
```
┌───────────────────────────┐
│ ❤️ Apple Health  Connected │
│                           │
│ Syncing workouts and      │
│ active calories.          │
│                           │
│ Last synced 30 min ago    │
│                           │
│ ┌──────────┬────────────┐ │
│ │ Sync Now │ Disconnect │ │
│ └──────────┴────────────┘ │
└───────────────────────────┘
```

**Permission denied:**
```
┌───────────────────────────┐
│ ❤️ Apple Health            │
│                           │
│ Health access was denied. │
│ Enable in Settings →      │
│ Privacy → Health → Eater  │
│                           │
│ ┌───────────────────────┐ │
│ │   Open Settings       │ │
│ └───────────────────────┘ │
└───────────────────────────┘
```

### Behavior
- "Connect Health" triggers HealthKit authorization request
- Requested types: activeEnergyBurned, appleExerciseTime, workouts
- On approval, immediately sync last 7 days of workouts
- Background delivery enabled for real-time workout sync
- Strava OAuth opens SFSafariViewController (ASWebAuthenticationSession)

---

## Screen 5: Profile / Settings (Sheet)

Accessed via avatar tap in tab bar or navigation bar.

### Presentation
- Bottom sheet (`.sheet` modifier), medium detent

### Layout
```
┌─────────────────────────────┐
│ ─── (drag indicator) ───── │
│                             │
│  ┌─────┐                   │
│  │ 👤  │  Zack Bart        │  ← Avatar + name
│  └─────┘  zack@email.com   │  ← Email, secondary
│                             │
│  ─────────────────────────  │
│                             │
│  Daily Steps     8,000     →│  ← Navigates to edit
│  Timezone     America/NY   →│  ← Display only
│                             │
│  ─────────────────────────  │
│                             │
│  API Tokens                →│  ← Navigates to token list
│                             │
│  ─────────────────────────  │
│                             │
│  ┌───────────────────────┐  │
│  │      Sign Out         │  │  ← Destructive style
│  └───────────────────────┘  │
│                             │
└─────────────────────────────┘
```

---

## Tab Bar

Standard UITabBarController / SwiftUI `TabView`.

```
┌──────────┬──────────┬──────────┐
│  🏠      │  🕐      │  🔥      │
│  Today   │ History  │ Activity │
└──────────┴──────────┴──────────┘
```

- Active tint: `brand` (deep teal)
- Inactive tint: secondary label
- Standard iOS translucent background with material

---

## Navigation Structure

```
TabView
├── Tab 1: Today (NavigationStack)
│   └── Home screen
│       └── (no sub-navigation)
│
├── Tab 2: History (NavigationStack)
│   └── History list
│       └── (expand/collapse inline, no drill-down)
│
├── Tab 3: Activity (NavigationStack)
│   └── Activity screen
│       └── Strava OAuth callback (handled via ASWebAuthenticationSession)
│
└── Profile sheet (presented from any tab via avatar)
    └── API Tokens list (push navigation inside sheet)
```

---

## iOS-Native Enhancements

These patterns should feel at home on iOS but weren't in the web version:

| Pattern | Implementation |
|---------|---------------|
| **Haptics** | Light impact on meal analysis complete, success notification on save |
| **Pull-to-refresh** | All three tabs |
| **Swipe actions** | Swipe-to-delete on meal rows in History |
| **Camera integration** | Native camera sheet with live preview |
| **Share sheet** | Long-press meal → share macro summary as text |
| **Widget** | Small widget showing remaining calories for today |
| **Live Activity** | During meal analysis, show progress on lock screen |
| **App icon badge** | None (no push notifications in v1) |
| **Dark mode** | Full support via semantic colors above |
| **Dynamic Type** | All text scales with accessibility settings |
| **HealthKit background delivery** | Auto-sync new workouts without opening app |

---

## Error States

| Scenario | Display |
|----------|---------|
| Network offline | Banner at top: "No connection. Changes will sync when online." |
| Meal analysis fails | Inline alert below Analyze button with retry |
| Strava sync fails | Alert banner on Activity screen |
| HealthKit denied | Card state change with "Open Settings" CTA |
| Session expired | Redirect to Login screen |
| Empty history | Illustration + "Log your first meal" CTA |
| No burns configured | Prompt on Home: "Set steps to see your budget" |
