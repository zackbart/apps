# Eater iOS — Setup Guide

## Prerequisites

1. Xcode 26.3+
2. Firebase project with iOS app registered (bundle ID: `com.cursorkittens.eater`)
3. `GoogleService-Info.plist` in `eater/eater/` (download from Firebase Console)

## SPM Dependencies

In Xcode: File → Add Package Dependencies

| Package | URL | Products |
|---------|-----|----------|
| Firebase iOS SDK | `https://github.com/firebase/firebase-ios-sdk` | FirebaseAuth |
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

For Google Sign-In callbacks:

1. In target → Info → URL Types, add:
   - **Google Sign-In**: Scheme = your `REVERSED_CLIENT_ID` from `GoogleService-Info.plist`

## Firebase Console Setup

1. Enable **Google** sign-in provider in Authentication → Sign-in method
2. Enable **Apple** sign-in provider in Authentication → Sign-in method
3. Confirm the Cloudflare Worker accepts Firebase ID tokens for this project

## Environment

The iOS app keeps Firebase Authentication and sends its ID token to the Cloudflare Worker.

The backend URL defaults to `https://eater.onemany.workers.dev` in the tracked `Debug.xcconfig` and `Release.xcconfig` files. To override it locally, copy `Config.xcconfig.example` to `Config.xcconfig`; both build configurations include that ignored file when it exists.

The Worker verifies Firebase ID tokens, stores app data in D1, and sends meal analysis through Cloudflare AI Gateway.
