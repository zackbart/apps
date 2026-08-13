# Read the Bible for iOS

> Deprecated: this UIKit client is archived and is not under active development.

Native UIKit client for `readthebible.nyc`. The app targets iOS 17 and iPhone portrait only.

## Open and run

```sh
cd swift
xcodegen generate
open ReadTheBible.xcodeproj
```

The default API is production. `URLSession` keeps the existing `read_the_bible_reader` cookie. Universal profile links use `https://readthebible.nyc/r/<reader-id>`.

## Verify

```sh
xcodebuild -project ReadTheBible.xcodeproj -scheme ReadTheBible \
  -destination 'platform=iOS Simulator,name=iPhone 17' test
```

The visual reference is the 402-point iPhone 17 portrait viewport. UIKit owns every screen and control. The target contains no SwiftUI.
