# Apps

A collection of focused apps built to solve problems I have.

## Apps

| App | Platform | Description |
| --- | --- | --- |
| [Barr](barr/) | macOS | A second home for menu bar apps. |
| [Windo](windo/) | macOS | A floating, always-on-top web window. |
| [Loadout](loadout/) | macOS and iOS | Inspect AI-agent skills and MCP servers configured on a machine. |
| [Livewall](livewall/) | macOS | Native live wallpapers for macOS. |
| [MrMouse](mrmouse/) | macOS | A lightweight Logitech MX Master 3S driver. |
| [Herdr iOS](herdr-ios/) | iOS | A SwiftUI client for Herdr. |
| [Deadbolt iOS](deadbolt-ios/) | iOS | An iPhone client for Deadbolt v2 vaults that pairs and syncs directly with the desktop. |
| [JellyTV](jellytv/) | tvOS | A Live-TV-first Jellyfin client for Apple TV. |
| [Micro Gains](micro-gains/) | iOS and Cloudflare Worker | Tiny bodyweight sets pinged to you through the day. |
| [Eater](eater/) | PWA and Cloudflare Worker | A food and macro tracker that reads meal photos and text. |
| [Read the Bible](read-the-bible/) | PWA, iOS, and Cloudflare Worker | A daily Bible reading plan with email and Kindle delivery. |
| [LotR Reader](lotr-reader/) | PWA and Cloudflare Worker | A one-book EPUB reader for The Fellowship of the Ring, at https://lotr.triiq.xyz. |

Church History Map moved to Seraphim's research store on 2026-11-17: its code
is the `church-history` research project's repo, and the site stays at
https://research.seraphim.studio/church-history/.

Read the Bible moved here from `zackbart/read-the-bible` on 2026-12-07. Its
licensed Bible texts are not in this repository or its history; see
[read-the-bible/AGENTS.md](read-the-bible/AGENTS.md) for how they are fetched.

LotR Reader moved here on 2026-12-07 with its history. Its book and the
Albertina typeface are local files under `lotr-reader/book/` and
`lotr-reader/fonts/`, never in the repository: the build bundles whatever EPUB
sits in `book/`, so an empty checkout builds the reader with no book.

Each app owns its project files, documentation, and license. Run development
commands from the app directory unless its README says otherwise.

## Releases

Barr, Windo, and Loadout are built, signed, notarized, published to GitHub
Releases, and submitted to the Homebrew tap by the shared release workflow.
Release tags are app-scoped to keep versions independent:

```text
barr-v0.0.10
windo-v0.1.7
loadout-v0.1.3
```

The workflow requires these repository Actions secrets:

- `BUILD_CERTIFICATE_BASE64`
- `P12_PASSWORD`
- `APPLE_TEAM_ID`
- `AC_API_KEY_BASE64`
- `AC_API_KEY_ID`
- `AC_API_ISSUER_ID`
- `HOMEBREW_TAP_TOKEN`

Historical releases and assets are preserved here under `legacy-<app>-v*`
tags. See [LEGACY.md](LEGACY.md) for the migration map.
