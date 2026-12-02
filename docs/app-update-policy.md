# Mobile app update policy

The CelebrityPersona app asks `GET /api/app/v1/update-policy` whether the
installed build should update. The answer comes from environment variables on
this website's deployment. There is no database or dashboard.

- Code: `app/api/app/v1/update-policy/route.ts`, `lib/app-update-policy.ts`
- App side: `mobile/src/update/`
- Tests: `tests/app-update-policy.test.mjs`

## What the app does with it

| Installed build                         | App behaviour                                                             |
| --------------------------------------- | ------------------------------------------------------------------------- |
| at or above `LATEST_BUILD`              | nothing                                                                   |
| below `LATEST_BUILD`, at/above `MINIMUM_BUILD` | optional prompt: **Update now** / **Later** (Later is remembered for that release) |
| below `MINIMUM_BUILD`                   | required-update screen: **Update now** / **Check again**                  |
| policy off, or for a different app ID   | nothing                                                                   |

The app checks at launch without delaying it, again when brought back after six
hours (or straight away while an update is required), and from
**Settings → Check for updates**. Offline, timeouts, server errors and invalid
answers never block the app, and nothing that blocks is stored on the phone, so
changing the policy back unblocks everyone on their next check.

## Variables

Set them in Vercel → Project → Settings → Environment Variables (Production),
or in `.env.local` for local testing. Unset or invalid means **off** for that
platform; an invalid value is logged as `[update-policy] switched off by invalid configuration: …`.

| Variable                             | Example                    | Meaning                                                      |
| ------------------------------------ | -------------------------- | ------------------------------------------------------------ |
| `APP_UPDATE_ANDROID_ENABLED`         | `true`                     | Anything else turns Android off                              |
| `APP_UPDATE_ANDROID_PACKAGE`         | `com.celebritypersona.app` | The app's `applicationId`; the store URL is built from it    |
| `APP_UPDATE_ANDROID_LATEST_BUILD`    | `2`                        | `versionCode` of the newest build live for everyone          |
| `APP_UPDATE_ANDROID_LATEST_VERSION`  | `1.1.0`                    | Its `versionName`, shown to users                            |
| `APP_UPDATE_ANDROID_MINIMUM_BUILD`   | `1`                        | Oldest `versionCode` still allowed; must be ≤ latest         |
| `APP_UPDATE_IOS_ENABLED`             | `true`                     | Anything else turns iOS off                                  |
| `APP_UPDATE_IOS_BUNDLE_ID`           | `com.celebritypersona.app` | The app's bundle identifier                                  |
| `APP_UPDATE_IOS_APP_STORE_ID`        | `6745123456`               | Numeric Apple ID (App Store Connect → App Information)        |
| `APP_UPDATE_IOS_LATEST_BUILD`        | `2` or `1.1.0`             | `CFBundleVersion` of the newest live build                   |
| `APP_UPDATE_IOS_LATEST_VERSION`      | `1.1.0`                    | Its `CFBundleShortVersionString`, shown to users             |
| `APP_UPDATE_IOS_MINIMUM_BUILD`       | `1`                        | Oldest `CFBundleVersion` still allowed; must be ≤ latest     |

Builds compare by each platform's rules: an Android `versionCode` is one
integer; an iOS `CFBundleVersion` is up to three dot-separated integers, compared
part by part. So `9` is older than `10`, and `1.9` older than `1.10`.

## Response

```json
{
  "android": {
    "enabled": true,
    "appId": "com.celebritypersona.app",
    "latestBuild": "2",
    "latestVersion": "1.1.0",
    "minimumBuild": "1",
    "storeUrl": "https://play.google.com/store/apps/details?id=com.celebritypersona.app"
  },
  "ios": { "enabled": false }
}
```

`Cache-Control: public, max-age=0, s-maxage=60`: the CDN may hold an answer for
up to a minute; phones do not cache it.

## Activate, change, switch off

Environment variables apply to **new deployments**, so every change is:
edit the variables in Vercel, then **Redeploy** the current production
deployment (Deployments → ⋯ → Redeploy). Within about a minute the new policy
is live.

- **Activate a platform:** set all of its variables and `…_ENABLED=true`, then redeploy.
- **Announce an update:** raise `…_LATEST_BUILD` and `…_LATEST_VERSION`, redeploy.
- **Require an update:** raise `…_MINIMUM_BUILD` (rarely; see below), redeploy.
- **Switch off / undo a mistake:** set `…_ENABLED=false` (or lower `…_MINIMUM_BUILD`)
  and redeploy. Phones unblock on their next check, without reinstalling.

## Release checklist

**Before the first store upload**
1. The permanent store IDs are set (they cannot change after publishing):
   Android `applicationId "com.celebritypersona.app"`
   (`mobile/android/app/build.gradle`; the Kotlin source namespace stays
   `com.mobile`) and iOS `PRODUCT_BUNDLE_IDENTIFIER` `com.celebritypersona.app`
   (`mobile/ios/mobile.xcodeproj`). Use the same value for
   `APP_UPDATE_ANDROID_PACKAGE` and `APP_UPDATE_IOS_BUNDLE_ID`.
2. Set the first build: Android `versionCode 1` / `versionName "1.0"`, iOS
   `CURRENT_PROJECT_VERSION 1` / `MARKETING_VERSION 1.0` (already the case).

**Day one (first public build)**
3. Once the app is live on a platform, set `LATEST_BUILD` and `MINIMUM_BUILD`
   both to the first build (e.g. `1`), `LATEST_VERSION` to `1.0`, the
   package/bundle ID, and for iOS the numeric `APP_STORE_ID` when Apple assigns
   it. Then `…_ENABLED=true` and redeploy. Every installed copy is current: no prompt.
   Until iOS has an App Store ID, leave `APP_UPDATE_IOS_ENABLED` unset.

**Each later release**
4. Raise `versionCode` / `CFBundleVersion` (always increase) and the display version.
5. Publish the build and wait until it is **fully rolled out and available to
   everyone** in the store (not a staged rollout, internal, closed or TestFlight track).
6. Check it installs from the public listing on a real device.
7. Only then raise `…_LATEST_BUILD` and `…_LATEST_VERSION` and redeploy.
   Leave `…_MINIMUM_BUILD` unchanged for routine updates.
8. Raise `…_MINIMUM_BUILD` only when old builds truly cannot work (a broken API
   contract, a security fix), and only to a build that has passed step 5.
   Never require a build that is still in a staged rollout or testing track.
