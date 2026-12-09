# Friends testing guide

This is a private, unreleased build of TachiReel. Please don't publish the APK or
share it outside the test group.

## What you are testing

TachiReel is a photo and short-video social app. **Reelyx** is the full-screen
short-video feed. A connected build talks to a hosted Neon database (accounts,
posts, comments, follows) and Neon Object Storage (media); the seeded demo content is
generated placeholder media, not real people. Check the operator's message for
whether the file you were given is a **connected** build or a **Preview-mode**
build (see below).

## Before you install

| Field | Value |
| --- | --- |
| File | `TachiReel-1.0.0-friends.apk` |
| Size | 63,457,040 bytes (60.5 MiB) |
| Version | 1.0.0 (versionCode 1) |
| Package | `com.tachireel.app` |
| Minimum Android | 7.0 (API 24) |
| Architectures | `arm64-v8a`, `armeabi-v7a` (most phones from 2016+) |
| Signature | `CN=TachiReel Release` (SHA-256 of the certificate: `b7eefe27b5a9f8bf196b46147e215ff16dc19e82ad2df0e7f056d3eb9e9284d2`) |
| APK SHA-256 | `876bbe20333c3eed376e184a54bc8f48b784fe25be34573e06bc15ed94339ecd` |

The app is signed with a dedicated release key, not the Android debug key.
Because the signature differs from any earlier build, **uninstall an older
TachiReel build first**, otherwise Android refuses the install with
`INSTALL_FAILED_UPDATE_INCOMPATIBLE`.

## Install

1. Copy `TachiReel-1.0.0-friends.apk` to the phone (USB, cloud drive, or a
   private link).
2. Open it with the phone's file manager.
3. Allow "Install unknown apps" for that file manager when prompted.
4. Install, then open TachiReel.

With a computer and USB debugging:

```bash
adb install -r TachiReel-1.0.0-friends.apk
```

## Check the build status before testing

The build is installable, but it only reaches the hosted backend when it was
compiled with the four public URLs. Check the operator's message or the table in
[docs/ANDROID.md](./ANDROID.md) ("Build status") for the specific file you were
given.

- **Connected build** — sign in or create your own account. You should see the
  demo creators and posts immediately.
- **Preview build** — the app opens in Preview mode with an in-memory account and
  no real data. It is useful for UI review only; uploads, chats and admin screens
  do not reach the backend. If you were sent this file by mistake, tell the
  operator.

Never ask for, or accept, a shared admin/super-admin account. Test with your own
account only.

## 15-minute test checklist

Please try as many of these as you can and note which ones fail:

1. **Install and launch** — the app opens without a crash; the TachiReel splash
   and warm theme appear.
2. **Sign up / sign in** — create an account with your own e-mail, a username and
   your date of birth. Sign out and back in; the session should survive an app
   restart.
3. **Home feed** — demo creators and posts load; scrolling is smooth; photos show
   at a sensible size.
4. **Reelyx** — open the video tab; videos play one at a time, pause when you
   navigate away or background the app, and resume correctly.
5. **Profile** — open a demo profile, follow/unfollow, and check the follower
   counts change. Try the private demo creator (`demo_creator_wander`) and
   confirm the follow becomes a *request*.
6. **Post detail** — like a post, add a comment, reply to a comment, and save the
   post.
7. **Create** — take or pick a photo; try the quality presets (Original / 1080p /
   720p / 480p). Publish and check the progress indicator. Try cancelling a
   publish and retrying.
8. **Video upload** — record or pick a short video in Create. There is no video
   transcoder, so it uploads as recorded; confirm the composer says so.
9. **Messages** — open the inbox, start a thread with a demo profile, send a
   message, and check it appears after reopening the app.
10. **Search and Discover** — search for a demo handle and a hashtag such as
    `#demofeed`.
11. **Settings** — change playback preferences, toggle privacy, and confirm they
    persist after an app restart.
12. **Support** — open the support assistant or a support ticket screen. If the
    assistant says it is not configured, that is expected unless the operator
    deployed it.
13. **Share links** — use Share on a post; the link should use the deployed app
    origin, never `localhost`.
14. **Admin lockout** — if you can reach `/admin`, you have too much access. Tell
    the operator immediately. A normal tester account must never see admin data.
15. **Android back button** — close a comment sheet or dialog with Back; the app
    should not exit unexpectedly.

## Things that are expected, not bugs

- **New posts are hidden until reviewed.** Every new post starts in moderation.
  If your post does not appear in the feed right away, it is waiting for the
  operator to approve it, not lost.
- **Demo content is labelled.** Handles start with `demo_` and display names end
  in `(Demo)`. Those accounts cannot sign in; they exist so the app has content.
- **Placeholder media.** Demo photos and videos are generated abstract gradients,
  not photographs.
- **Private accounts require a request.** Following `demo_creator_wander`
  creates a pending request; you will not see their posts until it is accepted.
- **Minor safety.** Signup requires a date of birth. Accounts under 18 get
  guardian-consent and visibility rules by design. Test with your real age; don't
  try to bypass the flow.

## Please don't

- Upload personal or sensitive photos/videos; the test backend is not a backup
  service.
- Harass, spam, or mass-follow other testers.
- Share the APK, invite links, or screenshots of other testers' data publicly.
- Try to access `/admin`, the database, or object storage directly.
- Reuse a password you use elsewhere. This is a test deployment.

## Reporting a problem

Send the operator:

1. What you did (the shortest set of steps that reproduces it).
2. What you expected and what happened.
3. The exact screen name, plus a screenshot if it is visual.
4. Phone model, Android version, and whether you installed over an older build.
5. The time it happened (with time zone), so server logs can be matched.

For crashes, `adb logcat -d > tachireel-log.txt` right after the crash helps.

## Updating and removing

- **Update:** install a newer APK with the same package name. It must be signed
  with the same release key; if Android refuses, uninstall the old build first
  and tell the operator.
- **Remove:** uninstall TachiReel like any other app. If the operator asks you to
  stop testing, also ask them to delete your account from the test database.
