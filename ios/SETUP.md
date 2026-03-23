# Eater iOS — Setup Guide

## Prerequisites

1. Xcode 26.3+
2. Firebase project with iOS app registered (bundle ID: `com.cursorkittens.eater`)
3. `GoogleService-Info.plist` in `eater/eater/` (download from Firebase Console)

## SPM Dependencies

In Xcode: File → Add Package Dependencies

| Package | URL | Products |
|---------|-----|----------|
| Firebase iOS SDK | `https://github.com/firebase/firebase-ios-sdk` | FirebaseAuth, FirebaseFirestore |
| Google Sign-In | `https://github.com/google/GoogleSignIn-iOS` | GoogleSignIn, GoogleSignInSwift |

## Xcode Capabilities

Add these in the target's Signing & Capabilities tab:

### 1. HealthKit
- Add "HealthKit" capability
- This creates `eater.entitlements` with the HealthKit entitlement

### 2. Sign in with Apple
- Add "Sign in with Apple" capability

### 3. Associated Domains (optional, for universal links)
- Not needed for v1

## Info.plist Keys

Add these via target → Build Settings → search "Info.plist":

```
NSCameraUsageDescription = "Eater needs camera access to photograph your meals for macro analysis."
NSPhotoLibraryUsageDescription = "Eater needs photo library access to select meal photos for analysis."
NSHealthShareUsageDescription = "Eater reads your workout data to track calorie burn."
```

Or add them in Info tab of the target settings.

## URL Schemes

For Strava OAuth and Google Sign-In callbacks:

1. In target → Info → URL Types, add:
   - **Strava**: Scheme = `eater` (for `eater://strava-callback`)
   - **Google Sign-In**: Scheme = your `REVERSED_CLIENT_ID` from `GoogleService-Info.plist`

## Firebase Console Setup

1. Enable **Google** sign-in provider in Authentication → Sign-in method
2. Enable **Apple** sign-in provider in Authentication → Sign-in method
3. Deploy Firestore Security Rules from `firestore.rules` in the project root

## Strava Developer Portal

Register `eater://strava-callback` as an authorized redirect URI in your Strava API application settings.

## Environment

The iOS app reads Firestore directly — no env vars needed on the device.

For the `analyzeMeal` API endpoint, the app hits the web backend which requires:
- `ANTHROPIC_API_KEY`
- `FIREBASE_SERVICE_ACCOUNT_KEY` (for ID token verification)

## Backend Changes

The web backend (`server.mjs`) has a new `/api/analyze-meal` POST endpoint that:
- Accepts Firebase ID tokens via `Authorization: Bearer` header
- Verifies the token server-side
- Calls the Anthropic API and saves results to Firestore
