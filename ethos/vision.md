<vision>

# Project Vision

## Why This Exists

Tracking what you eat should be effortless. Existing calorie trackers — MyFitnessPal, Lose It, Cronometer — demand manual data entry, barcode scanning, and searching through massive food databases. That friction kills consistency. Most people try for a week, get annoyed, and quit.

Eater takes a different bet: AI vision can handle the hard part. Snap a photo of your meal, get a reasonable calorie and macro estimate, and move on with your day. The numbers don't need to be perfect. They need to be good enough to build awareness — and the process needs to be so easy that you actually do it every day.

The second problem is emotional. Calorie tracking often feels anxious and judgmental — red numbers, stern warnings, guilt. Eater rejects that framing. Tracking should feel like a warm companion helping you understand what you eat, not a scale passing judgment.

## Who It's For

<personas>

### The Casual Health-Conscious Eater

**Role:** Someone who cares about eating well but doesn't want to obsess over it
**Context:** Busy life, eats a mix of home-cooked and restaurant meals, has a general sense of "healthy" but not deep nutritional knowledge. Not training for a competition — just wants to be more aware.
**Core need:** A rough daily picture of calories and macros with near-zero effort
**Frustration without this:** Either tracks nothing (no awareness) or tries a traditional tracker, gets overwhelmed by the data entry, and abandons it within days

</personas>

## What Success Looks Like

- Users log meals consistently — not just the first week, but as an ongoing habit — because the friction is low enough to sustain
- Users feel good about tracking, not anxious. The app feels like a helpful companion, not a judgmental authority. Opening it is a neutral-to-positive experience, never a dreaded one
- Someone who's never tracked food before can take a photo and understand what they ate in under 10 seconds, with no tutorial

## Platform Scope

- **Primary platform:** iOS — the native app is the daily driver for photo capture and daily logging
- **Secondary surface:** Web — for checking history, adjusting settings, or logging from a desktop. Full functionality but not the primary experience
- **Key clarification:** Both platforms share the same API and data. The iOS app reads Firestore directly for speed; the web app goes through the API

## Core Capabilities

These must be excellent before adding anything new:

- Photo-based meal logging with AI analysis (the core loop)
- Clear daily calorie and macro summary at a glance
- Activity burn tracking (Strava integration) to complete the daily picture
- Calorie budget that adjusts based on daily steps and activity

## How We Talk About This

- **Awareness, not accountability:** We help users understand what they eat — we never scold, warn, or guilt-trip about going over budget
- **Estimates, not precision:** Copy should say "about 450 calories" not "452 calories." Round numbers, casual language
- **Companion, not coach:** The app is alongside you, not above you. No imperatives ("You should eat more protein") — observations and encouragement instead ("Nice, solid protein in that one")
- **Tone:** Warm, encouraging, brief. Think Headspace meets Bear. Never clinical, never corporate

</vision>
