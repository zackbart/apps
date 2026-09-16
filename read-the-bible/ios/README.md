# Read the Bible for iOS

Native UIKit client for `readthebible.nyc`. The app targets iOS 17 and iPhone portrait only.

## Open and run

```sh
cd ios
xcodegen generate
open ReadTheBible.xcodeproj
```

The default API is production. `URLSession` keeps the existing `read_the_bible_reader` cookie. Universal profile links use `https://readthebible.nyc/r/<reader-id>`.

## Verify

```sh
xcodebuild -project ReadTheBible.xcodeproj -scheme ReadTheBible \
  -destination 'platform=iOS Simulator,name=iPhone 17' test
```

Product analytics go through PostHog (`Services/Analytics.swift`), reached only via the Worker's `/ph` proxy. The server hands the app a derived analytics id and the project key on `/api/bootstrap`; without a key the SDK never starts. The derived value remains the distinct id, while the saved profile address is attached as the `email` person property. Event names match the web client's.

The visual reference is the 402-point iPhone 17 portrait viewport. UIKit owns every screen and control. The target contains no SwiftUI.

## TestFlight releases

Use the repo wrapper for every ASC command:

```sh
npm run ios:release:check
npm run ios:asc -- builds next-build-number --app 6800169427 --version 0.0.1 --platform IOS
```

`ios/asc.json` records the app and the working Cursor Kittens team key. The
private key stays at `~/Desktop/desk/AuthKey_54XQ4Z6P6R.p8`. On another Mac,
restore that file or set `READ_THE_BIBLE_ASC_KEY_PATH` to its location. The
wrapper ignores inherited ASC credentials and profiles, bypasses Keychain,
and supplies the same key directly to Xcode. No Mac password is required.

After setting the new build number in `ios/project.yml` and regenerating the
project with XcodeGen, archive, export, and upload from the repo root:

```sh
npm run ios:asc -- xcode archive --project ios/ReadTheBible.xcodeproj \
  --scheme ReadTheBible --configuration Release \
  --archive-path .asc/artifacts/ReadTheBible.xcarchive
npm run ios:asc -- xcode export \
  --archive-path .asc/artifacts/ReadTheBible.xcarchive \
  --ipa-path .asc/artifacts/ReadTheBible.ipa
npm run ios:asc -- builds upload --app 6800169427 \
  --ipa .asc/artifacts/ReadTheBible.ipa --wait
npm run ios:asc -- builds build-beta-detail view --app 6800169427 --latest
npm run ios:asc -- builds groups list --app 6800169427 --latest
```

Use fresh artifact paths for each release. A completed release has processing
state `VALID` and internal state `IN_BETA_TESTING`. The internal `Bible` group
has access to all builds automatically; do not manually add it. External
`Friends` distribution needs a separate beta review submission. For public
releases, use the exact build ID returned by the upload:

```sh
npm run ios:asc -- builds add-groups --build-id BUILD_ID \
  --group 4f9c9e9b-0074-402b-9275-9349cb3bf1c0 --submit --confirm
npm run ios:asc -- builds build-beta-detail view --build-id BUILD_ID
npm run ios:asc -- builds groups list --build-id BUILD_ID
```

Do not call a public release available until `externalBuildState` is
`IN_BETA_TESTING` and `Friends` appears in its groups. Apple may require review.
The public install link is https://testflight.apple.com/join/3ykz4EJJ.

The Loadout key `4UQF8JF8M8` can list this app but cannot export its distribution
build. Successful authentication alone does not prove signing access. The
pinned key exported build 8 and reached internal TestFlight on 2026-09-16.
If signing fails, check the pinned key and Xcode flags before requesting a new
certificate or permission. Do not revoke working certificates as a repair step.

When rotating the key, update `ios/asc.json`, run the check, and verify an actual
archive export. Keep `.p8`, `.p12`, and `.asc/` files out of Git. Test wrapper
credential isolation with `node --test scripts/asc.test.mjs`.
