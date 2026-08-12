# Eater UIKit

This is the independent UIKit rebuild of the Eater iOS app. The SwiftUI app in `ios/` remains unchanged.

## Setup

1. Copy the existing Firebase config to `EaterUIKit/Resources/GoogleService-Info.plist`.
2. Run `xcodegen generate` from this directory after changing `project.yml`.
3. Open `EaterUIKit.xcodeproj` and select the `EaterUIKit` scheme.

The app uses the production Cloudflare Worker by default. It sends Firebase ID tokens and the device timezone with every request.
