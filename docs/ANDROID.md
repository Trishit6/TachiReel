# Android build (APK / AAB)

TachiReel is an Expo SDK 58 / React Native 0.88 app with Continuous Native
Generation (CNG). `ios/` and `android/` are generated and gitignored — never edit
them by hand. Configure Android through `app.json` and config plugins.

Application identity is set in `app.json`:

- `android.package`: `com.tachireel.app`
- `android.versionCode`: `1` (bump for every Play upload)
- `version`: `1.0.0`
- `scheme`: `looply` (deep links)

`eas.json` defines four profiles: `development` (dev client, APK, internal),
`preview` (APK, internal), `production-apk` (APK), `production-aab` (AAB).

Native-only configuration that ships in every build:

- `expo-splash-screen` uses `assets/splash-icon.png` on the warm `#F5F1E9`
  background (light and dark).
- The image picker requests camera permission only when "Take photo" /
  "Record video" is pressed; a denied permission falls back to the library
  picker with an explanatory message.
- `RECORD_AUDIO` is blocked for the app. In-app playback does not need it, and
  the system camera handles its own microphone permission when recording video
  through the picker.
- Reelyx pauses the active clip when the route loses focus or the app is
  backgrounded, and Android hardware back closes comments/unfollow dialogs
  before returning to Home instead of exiting the app.

## Required environment

Every `EXPO_PUBLIC_*` value is public and embedded in the APK. Never put a
secret in one, and never ship `localhost`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `EXPO_PUBLIC_NEON_URL` | yes | Neon Data API + Auth base URL (HTTPS, no credentials) |
| `EXPO_PUBLIC_MEDIA_SIGN_URL` | yes | Deployed media signer Worker URL |
| `EXPO_PUBLIC_SUPPORT_CHAT_URL` | yes | Deployed support assistant function URL |
| `EXPO_PUBLIC_APP_URL` | yes | Canonical HTTPS origin for share/deep links (not localhost) |

Server-only secrets (`DATABASE_URL`, `S3_*`, `BETTER_AUTH_SECRET`,
`SUPPORT_AI_API_KEY`, `SUPER_ADMIN_PASSWORD`) belong to the API/Worker/function,
never to the app. Without `EXPO_PUBLIC_NEON_URL` the app runs in Preview mode and
cannot reach real data.

Provide values through EAS environment variables (the recommended path) or a
local untracked `.env` for local builds. Do not commit them.

Validate them before building (fails on missing values, `http://`, localhost or
placeholder hosts, then probes each endpoint):

```bash
npm run check:env              # format + live reachability
npm run check:env -- --no-probe  # offline format-only check
```

A build made without these variables boots in Preview mode, so treat a failing
`check:env` as a hard stop.

## Build the APK with EAS (no local Android SDK needed)

```bash
npx eas-cli login
npx eas-cli build --platform android --profile production-apk
# production AAB for Play Store:
npx eas-cli build --platform android --profile production-aab
```

EAS links the project on the first build (adds `extra.eas.projectId`). Download
the resulting `.apk` / `.aab` from the build page. The `development` profile
requires `npx expo install expo-dev-client` first; the others do not.

## Build locally (requires a full toolchain)

Once the four public URLs are in `.env`, the whole build is one command:

```bash
npm run build:android -- --dry-run   # print the plan without building
npm run build:android                # check env, build, sign → builds/TachiReel-<version>-connected.apk
```

With no deployed backend, build the Preview-mode APK explicitly instead:

```bash
npm run build:android:preview        # → builds/TachiReel-<version>-preview.apk
```

`--preview` skips the URL check, refuses to run if any of the four variables is
set (so a preview build can never masquerade as connected), and prints the
Preview-mode warning. The connected command refuses to build without the URLs,
adds `android.cmakeVersion=3.31.6` after a fresh prebuild, builds only
`arm64-v8a` + `armeabi-v7a`, and refuses to overwrite an existing APK. The
manual steps below are what it runs. (`--skip-check` is a deprecated alias for
`--preview`.)

A root `.env` with the four empty keys is committed to the working tree (it is
gitignored) so there is exactly one place to paste the values.

Two guards exist because Expo's Gradle plugin does **not** treat `.env` as an
input of `createBundleReleaseJsAndAssets`: Gradle reports that task UP-TO-DATE
after you edit `.env` and repackages the previous JS bundle. Before building,
the script deletes the task's bundle outputs to force a real rebundle; after
Gradle finishes it reads the regenerated bundle and fails unless every
configured host is embedded in it. So a stale or Preview-mode bundle can no
longer be signed and labelled connected. `--no-probe` runs the full connected
build while skipping the network reachability probes (offline builds only).

The toolchain used for the verified build in this workspace on Windows:

- JDK 17 (Temurin 17.0.21)
- Android SDK command-line tools, `platform-tools`, `platforms;android-37.0`,
  `build-tools;37.0.0`, `ndk;27.1.12297006`
- CMake 3.31.6 (Ninja 1.12.1) — **required on Windows**

```bash
npx expo prebuild --platform android --clean
cd android
./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
# APK at android/app/build/outputs/apk/release/app-release.apk
```

### Windows long-path fix (required)

New Architecture builds generate deeply nested C++ paths. The Android SDK's
default CMake 3.22.1 bundles Ninja 1.10.2, which fails with
`Filename longer than 260 characters`. Fix it once per machine:

1. Enable long paths (admin PowerShell, then reboot) if not already enabled:

   ```powershell
   New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" `
     -Name "LongPathsEnabled" -Value 1 -PropertyType DWORD -Force
   ```

2. Install CMake 3.31.6 (ships Ninja 1.12.1):

   ```bash
   sdkmanager "cmake;3.31.6"
   ```

3. Point Gradle at it in `android/gradle.properties`:

   ```properties
   android.cmakeVersion=3.31.6
   ```

4. Delete `android/app/.cxx` and `android/app/build`, then rebuild.

A local `assembleRelease` on a fresh checkout signs with the debug keystore by
default (`android/app/build.gradle`), which is installable but not a release
artifact. For sideload testing, this workspace uses a dedicated release key
stored outside the repo:

```bash
# builds/signing/ holds the keystore + credentials.json (gitignored)
npm run apk:sign
# equivalent:
node scripts/sign-apk.mjs \
  --in builds/TachiReel-1.0.0-release.apk \
  --out builds/TachiReel-1.0.0-friends.apk
```

`scripts/sign-apk.mjs` zipaligns the APK, signs with v2/v3 schemes, and prints
the certificate and file SHA-256. It reads `builds/signing/credentials.json` or
`ANDROID_KEYSTORE`, `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`,
`ANDROID_KEY_PASSWORD`.

**Back up `builds/signing/`.** Android only accepts updates signed by the same
key; losing it forces every tester to uninstall and reinstall. Never commit the
keystore or its password. For Play, use EAS-managed signing or the same key
through `eas.json` instead of re-signing.

## Install and smoke-test

```bash
adb install -r builds/TachiReel-1.0.0-friends.apk
```

See [FRIENDS-TESTING.md](./FRIENDS-TESTING.md) for the tester-facing install and
checklist instructions. Uninstall an older debug-signed build first: the package
id is the same but the signing certificate differs.

The distribution APK contains only `arm64-v8a` and `armeabi-v7a` native
libraries (real phones). An x86_64 Android emulator installs it but crashes at
startup with `couldn't find DSO to load: libreactnative.so`; that is an ABI
mismatch, not an app bug. To smoke-test on an x86_64 emulator, build a separate
test APK with `-PreactNativeArchitectures=x86_64` (do not distribute it).

Verify: launch, register/login, session survives restart, feed/Discover load,
Reelyx plays one clip with audio at a time, photo/Reelyx upload completes, admin
is permission-gated and unreachable from Preview mode, and logout works.

The x86_64 test APK was installed and launched on an Android 15 emulator: it
starts, renders the first screen, and stays alive with no native or JS
exception. The arm APKs cannot run on that emulator, and none of the hosted
backend flows (sign-in, feeds, uploads) can be exercised until the four public
URLs exist — those remain unverified.

## Notes

- New posts start in moderation and only appear once marked safe, so uploads
  may not show in feeds immediately.
- Native uploads must use an ArrayBuffer (handled by `src/lib/media.ts`), not
  `File`/`Blob`/`FormData`.
- Uploads report real progress and can be cancelled; a failed upload keeps the
  selected media so Publish retries it.
- Photo upload quality presets (Original / 1080p / 720p / 480p) resize the image
  on device before upload. This build does **not** ship a video transcoder, so
  videos upload at the resolution the camera/library recorded. The composer
  states this instead of offering a quality choice it cannot honour.
- Do not add web-only APIs to shared code without a `Platform.OS === 'web'`
  guard; existing browser code in `reelyx.tsx`, `theme.tsx`, `ui.tsx`,
  `HeroScene.tsx`, `share.ts`, and `+html.tsx` is already guarded.

## Build status in this workspace

A release-signed APK was built locally on 2026-12-09 from the current source
(`builds/` is gitignored). The two 2026-12-08 APKs are archived under
`builds/archive/`: they embed an older JS bundle that crashed at launch because
Hermes has no global `crypto` (see the Gotchas entry in `AGENTS.md`).

| Field | Value |
| --- | --- |
| Package | `com.tachireel.app` |
| Version | `1.0.0` (versionCode `1`) |
| Build type | Release (minified, Hermes, New Architecture) |
| minSdk / targetSdk | 24 (Android 7.0) / 36 (Android 16) |
| Native ABIs | `arm64-v8a`, `armeabi-v7a` |
| Compile SDK / build tools | 37 / 37.0.0 |

| Artifact | Signing | Size | SHA-256 |
| --- | --- | --- | --- |
| `builds/TachiReel-1.0.0-friends.apk` | Release key (`CN=TachiReel Release`) | 63,457,040 bytes | `876BBE20333C3EED376E184A54BC8F48B784FE25BE34573E06BC15ED94339ECD` |
| `builds/TachiReel-1.0.0-x86_64-test.apk` | Release key | 46,288,133 bytes | `6BDA51857C6F169C5F00B4C3A05938E3DCCFAA65142561553B5E153C1104040C` |

`TachiReel-1.0.0-friends.apk` and the artifact produced by
`npm run build:android:preview` embed the same JS bundle; re-signing changes the
file hash, so only the friends build above is pinned. (A duplicate preview copy
is kept in `builds/archive/`.)

The friends build verifies with APK Signature Scheme v2 and v3, 4096-bit RSA,
certificate SHA-256
`b7eefe27b5a9f8bf196b46147e215ff16dc19e82ad2df0e7f056d3eb9e9284d2`. v1 (JAR)
signing is off, which is fine for minSdk 24.

The x86_64 test APK is created only to run the release JS/native stack on an
emulator; never distribute it. It was installed and launched on an Android 15
emulator: the app started, rendered its first screen, and stayed alive with no
crash. The arm build contains the same JS bundle but cannot run on an x86_64
emulator, so installation on a real phone is the one remaining build-level
check.

Permissions in the built manifest: `CAMERA`, `INTERNET`,
`ACCESS_NETWORK_STATE`, `VIBRATE`, `MODIFY_AUDIO_SETTINGS`,
`FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, and
`READ`/`WRITE_EXTERNAL_STORAGE` capped at API 32. `RECORD_AUDIO` and
`SYSTEM_ALERT_WINDOW` are removed.

**Important:** the APKs were built without `.env`, so no
`EXPO_PUBLIC_NEON_URL` / `EXPO_PUBLIC_MEDIA_SIGN_URL` /
`EXPO_PUBLIC_SUPPORT_CHAT_URL` / `EXPO_PUBLIC_APP_URL` values are embedded. They
boot in Preview mode (in-memory demo session) and do not reach the real Neon
backend. Rebuild with the four public URLs, then re-sign, to produce the
production-connected APK:

```bash
npm run check:env
npm run build:android
```

EAS was not used because `npx eas-cli whoami` reports `Not logged in`; no Expo
account or signing credentials are configured in this workspace. The local
release keystore was generated here and lives only in `builds/signing/`.
