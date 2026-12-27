# Sondergraph on mobile

The Android app is a locally installable development build. The iOS source is ready for a first Xcode build and device review. Neither app is published in a store.

## Android

Use Android 9 or newer and an up-to-date Android System WebView. Transfer `mobile/dist/Sondergraph-debug.apk` to your own phone and open it from Files. Approve installation from that source if Android asks. Alternatively, with your own USB debugging device selected, run the following from the repo root.

```sh
adb install -r mobile/dist/Sondergraph-debug.apk
```

The debug signature is local to the build machine. Before switching to a differently signed package, **export your local workspace**. Uninstalling the app removes private storage. Never distribute the debug key.

### Build from source

Install Node with npm, JDK 17 or newer, Android platform 36 and build tools 36.1.0. Set `ANDROID_HOME`. The Gradle wrapper uses 9.8.1. Rebuild the web assets before every mobile build. The Android app embeds `src/Sondergraph.Api/wwwroot`.

```sh
npm --prefix web ci
npm --prefix web run check
npm --prefix web run build
cd mobile/android
./gradlew :app:assembleDebug
```

On Windows use `.\gradlew.bat :app:assembleDebug`. The output is `app/build/outputs/apk/debug/app-debug.apk`. For a release bundle use `:app:bundleRelease` and a separately managed upload key. Do not store keys in this repository.

### Connect or work locally

- Enter an HTTPS site, a full `/community/<slug>/` or `/workspace/<slug>/` link, or use the Vasaikers shortcut. The default server text is `sondergraph.lenerva.com`. You need a running deployment. Android remembers addresses. Long-press a saved address to forget it. Use **Sign out** to end the server session. **Sites** returns to the launcher.
- Remote workspaces load the deployed app and enforce its membership settings. A site never receives access to your offline document. Hosted mode needs a connection. Prefer WhatsApp verification in the Android client. Third-party OAuth redirects and browser downloads require device testing.
- **Open local workspace** uses app-private storage. **Export local copy** saves a separate portable copy. Choose **New external workspace** or **Open workspace file** to select a writable JSON document on a phone, SD card or supported storage provider. Android uses the [Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files) and remembers the most recent document grant. If a file moves, choose it again.
- Keep the file under 16 MiB. Mobile JSON files contain readable private details. Limit who can access the chosen provider. Use one writer at a time. External providers can fail partway through a write. **Export previous external copy** saves the previous version from the most recent nonempty external file edited by this app. Keep your own [encrypted backups](../deploy/preservation.md).
- The offline adapter supports basic vCard imports, contacts, notes, network, map, family links and guest lists. Import full social archives, review possible links, host a community, manage approvals and send referrals through a server. Mobile JSON and the desktop Markdown directory are separate formats. There is no automatic two-way sync.

The offline family document also stores [encrypted ancestor notes](../deploy/community.md#encrypted-ancestor-notes)
and the owner’s passphrase-protected notes key. Other contacts and profile fields
remain readable in the document. Back up the full document and save your notes
passphrase separately. Hosted communities manage keys independently.

## iOS

On a Mac with Xcode and XcodeGen, build the same web assets first. Generate the project from [project.yml](ios/project.yml).

```sh
npm --prefix web ci
npm --prefix web run build
cd mobile/ios
xcodegen generate
xcodebuild -project Sondergraph.xcodeproj -scheme Sondergraph \
  -destination 'generic/platform=iOS Simulator' build
```

Select the signing team in Xcode for device installation. The initial target is iOS 17+. The SwiftUI launcher uses Safari for hosted sites and a separate WKWebView for the bundled editor. It uses a document picker and [security-scoped file access](https://developer.apple.com/documentation/uikit/providing-access-to-directories) for Files. Test loading modules from the custom scheme, saving and reopening a document, private browsing restrictions, file coordination, offline permissions, the keyboard and dynamic type on a Mac and physical iPhone. Add a release icon set and complete signing before TestFlight.

## Verification and release

Run `node web/tests/mobile.mjs` from the repository root after the web build. It uses a mock document bridge and the real bundled UI at a mobile viewport. It cannot validate WebView behavior, Android permissions or iOS native code. On devices verify form entry, file imports, external storage failures, export/recovery, relaunch, rotation, system themes, OTP and deep links. Confirm an untrusted host cannot access the local file.

Before distribution review [Android app signing](https://developer.android.com/studio/publish/app-signing), [Apple review guidelines](https://developer.apple.com/app-store/review/guidelines/) and the [distribution checklist](../tasks/0007-distribution.md). Prepare a privacy policy, data disclosures, consent, account deletion and recovery, support contacts, store artwork and accessible review credentials. Confirm user-generated content moderation and sign-in requirements for each store. Test the release builds through Play internal testing and TestFlight.
