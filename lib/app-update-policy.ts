import type { AppPlatformUpdatePolicy, AppUpdatePolicyResponse } from "@/lib/app-catalog-types";

/**
 * The mobile app's update policy, read from the deployment's environment
 * (Vercel → Settings → Environment Variables, or .env.local). No database.
 * To activate, change or switch off a platform: edit these variables, then
 * redeploy (Vercel applies environment changes to new deployments only).
 *
 *   APP_UPDATE_ANDROID_ENABLED         "true" to turn the Android policy on
 *   APP_UPDATE_ANDROID_PACKAGE         applicationId, e.g. com.celebritypersona.app
 *   APP_UPDATE_ANDROID_LATEST_BUILD    versionCode of the newest live build, e.g. 12
 *   APP_UPDATE_ANDROID_LATEST_VERSION  its versionName, e.g. 1.4.0
 *   APP_UPDATE_ANDROID_MINIMUM_BUILD   oldest versionCode still allowed to run
 *
 *   APP_UPDATE_IOS_ENABLED             "true" to turn the iOS policy on
 *   APP_UPDATE_IOS_BUNDLE_ID           bundle identifier
 *   APP_UPDATE_IOS_APP_STORE_ID        numeric Apple ID of the listing, e.g. 6745123456
 *   APP_UPDATE_IOS_LATEST_BUILD        CFBundleVersion of the newest live build, e.g. 12 or 1.4.2
 *   APP_UPDATE_IOS_LATEST_VERSION      its CFBundleShortVersionString, e.g. 1.4.0
 *   APP_UPDATE_IOS_MINIMUM_BUILD       oldest CFBundleVersion still allowed to run
 *
 * Anything missing or invalid switches that platform off (and logs why), so a
 * typo can never lock people out of the app; it can only stop prompts.
 */

export type Platform = "android" | "ios";
type Env = Record<string, string | undefined>;

const OFF: AppPlatformUpdatePolicy = { enabled: false };

/** Android versionCode: a positive integer (Play's ceiling is 2100000000). */
const ANDROID_BUILD = /^[1-9]\d{0,9}$/;
/** iOS CFBundleVersion: one to three period-separated non-negative integers. */
const IOS_BUILD = /^\d{1,9}(\.\d{1,9}){0,2}$/;
const ANDROID_PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const IOS_BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const APP_STORE_ID = /^\d{6,12}$/;
/** A display version: digits, dots and short suffixes such as "1.4.0" or "2.0 (beta)". */
const DISPLAY_VERSION = /^[0-9A-Za-z][0-9A-Za-z .()+-]{0,31}$/;

/**
 * Orders two builds by the platform's rules: Android compares one integer;
 * iOS compares each dot-separated part as a number, missing parts as 0
 * ("1.10" > "1.9", "2" = "2.0.0"). Returns <0, 0 or >0. Both must be valid.
 */
export function compareBuilds(platform: Platform, a: string, b: string): number {
  if (platform === "android") return Number(a) - Number(b);
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export const isValidBuild = (platform: Platform, build: string) =>
  (platform === "android" ? ANDROID_BUILD : IOS_BUILD).test(build) &&
  (platform === "ios" || Number(build) <= 2_100_000_000);

type Parsed = { policy: AppPlatformUpdatePolicy; problems: string[] };

function parsePlatform(platform: Platform, env: Env): Parsed {
  const prefix = platform === "android" ? "APP_UPDATE_ANDROID_" : "APP_UPDATE_IOS_";
  const read = (name: string) => env[prefix + name]?.trim() ?? "";
  if (read("ENABLED").toLowerCase() !== "true") return { policy: OFF, problems: [] };

  const problems: string[] = [];
  const latestBuild = read("LATEST_BUILD");
  const minimumBuild = read("MINIMUM_BUILD");
  const latestVersion = read("LATEST_VERSION");

  if (!isValidBuild(platform, latestBuild)) problems.push(`${prefix}LATEST_BUILD "${latestBuild}" is not a valid build`);
  if (!isValidBuild(platform, minimumBuild)) problems.push(`${prefix}MINIMUM_BUILD "${minimumBuild}" is not a valid build`);
  if (!DISPLAY_VERSION.test(latestVersion)) problems.push(`${prefix}LATEST_VERSION "${latestVersion}" is not a display version`);
  if (!problems.length && compareBuilds(platform, minimumBuild, latestBuild) > 0) {
    problems.push(`${prefix}MINIMUM_BUILD ${minimumBuild} is above LATEST_BUILD ${latestBuild}`);
  }

  let appId = "";
  let storeUrl = "";
  if (platform === "android") {
    appId = read("PACKAGE");
    if (!ANDROID_PACKAGE.test(appId)) problems.push(`${prefix}PACKAGE "${appId}" is not an Android application ID`);
    storeUrl = `https://play.google.com/store/apps/details?id=${appId}`;
  } else {
    appId = read("BUNDLE_ID");
    const storeId = read("APP_STORE_ID");
    if (!IOS_BUNDLE_ID.test(appId)) problems.push(`${prefix}BUNDLE_ID "${appId}" is not a bundle identifier`);
    if (!APP_STORE_ID.test(storeId)) problems.push(`${prefix}APP_STORE_ID "${storeId}" is not a numeric App Store ID`);
    storeUrl = `https://apps.apple.com/app/id${storeId}`;
  }

  if (problems.length) return { policy: OFF, problems };
  return {
    policy: { enabled: true, appId, latestBuild, latestVersion, minimumBuild, storeUrl },
    problems: [],
  };
}

/** The whole response, plus what made any enabled platform fall back to off. */
export function readUpdatePolicy(env: Env = process.env): {
  response: AppUpdatePolicyResponse;
  problems: string[];
} {
  const android = parsePlatform("android", env);
  const ios = parsePlatform("ios", env);
  return {
    response: { android: android.policy, ios: ios.policy },
    problems: [...android.problems, ...ios.problems],
  };
}
