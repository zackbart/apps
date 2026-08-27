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
