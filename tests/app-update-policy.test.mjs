// GET /api/app/v1/update-policy and its configuration parser
// (lib/app-update-policy.ts). Pure environment input: no database, no network.
import { test } from "node:test";
import assert from "node:assert/strict";

const { readUpdatePolicy, compareBuilds, isValidBuild } = await import("@/lib/app-update-policy");
const route = await import("../app/api/app/v1/update-policy/route.ts");

const ANDROID = {
  APP_UPDATE_ANDROID_ENABLED: "true",
  APP_UPDATE_ANDROID_PACKAGE: "com.celebritypersona.app",
  APP_UPDATE_ANDROID_LATEST_BUILD: "10",
  APP_UPDATE_ANDROID_LATEST_VERSION: "1.2.0",
  APP_UPDATE_ANDROID_MINIMUM_BUILD: "9",
};
const IOS = {
  APP_UPDATE_IOS_ENABLED: "true",
  APP_UPDATE_IOS_BUNDLE_ID: "com.celebritypersona.app",
  APP_UPDATE_IOS_APP_STORE_ID: "6745123456",
  APP_UPDATE_IOS_LATEST_BUILD: "1.10",
  APP_UPDATE_IOS_LATEST_VERSION: "1.2.0",
  APP_UPDATE_IOS_MINIMUM_BUILD: "1.9",
};

test("nothing configured: both platforms off, no problems", () => {
  assert.deepEqual(readUpdatePolicy({}), {
    response: { android: { enabled: false }, ios: { enabled: false } },
    problems: [],
  });
  // Present but not switched on is still off.
  const { response } = readUpdatePolicy({ ...ANDROID, APP_UPDATE_ANDROID_ENABLED: "false" });
  assert.deepEqual(response.android, { enabled: false });
});

test("a valid configuration gives each platform its store URL", () => {
  const { response, problems } = readUpdatePolicy({ ...ANDROID, ...IOS });
  assert.deepEqual(problems, []);
  assert.deepEqual(response.android, {
    enabled: true,
    appId: "com.celebritypersona.app",
    latestBuild: "10",
    latestVersion: "1.2.0",
    minimumBuild: "9",
    storeUrl: "https://play.google.com/store/apps/details?id=com.celebritypersona.app",
  });
  assert.equal(response.ios.storeUrl, "https://apps.apple.com/app/id6745123456");
  assert.equal(response.ios.latestBuild, "1.10");
});

test("builds compare by each platform's rules, not as text", () => {
  assert.ok(compareBuilds("android", "9", "10") < 0, "Android 9 < 10");
  assert.ok(compareBuilds("android", "10", "9") > 0);
  assert.equal(compareBuilds("android", "12", "12"), 0);
  assert.ok(compareBuilds("ios", "9", "10") < 0, "iOS 9 < 10");
  assert.ok(compareBuilds("ios", "1.9", "1.10") < 0, "iOS 1.9 < 1.10");
  assert.equal(compareBuilds("ios", "2", "2.0.0"), 0, "missing parts count as 0");
  assert.ok(compareBuilds("ios", "1.2.10", "1.2.9") > 0);

  assert.ok(isValidBuild("android", "1") && isValidBuild("android", "2100000000"));
  for (const bad of ["0", "1.2", "-1", "01", "abc", "", "2100000001"]) assert.ok(!isValidBuild("android", bad), bad);
  assert.ok(isValidBuild("ios", "1.2.3") && isValidBuild("ios", "12"));
  for (const bad of ["1.2.3.4", "1.", ".1", "1.a", ""]) assert.ok(!isValidBuild("ios", bad), bad);
});

test("invalid settings switch only that platform off, with a reason", () => {
  const cases = [
    [{ APP_UPDATE_ANDROID_MINIMUM_BUILD: "11" }, /MINIMUM_BUILD 11 is above LATEST_BUILD 10/],
    [{ APP_UPDATE_ANDROID_LATEST_BUILD: "1.2" }, /LATEST_BUILD "1.2" is not a valid build/],
    [{ APP_UPDATE_ANDROID_PACKAGE: "not a package" }, /PACKAGE/],
    [{ APP_UPDATE_ANDROID_PACKAGE: "" }, /PACKAGE/],
    [{ APP_UPDATE_ANDROID_LATEST_VERSION: "" }, /LATEST_VERSION/],
  ];
  for (const [override, reason] of cases) {
    const { response, problems } = readUpdatePolicy({ ...ANDROID, ...IOS, ...override });
    assert.deepEqual(response.android, { enabled: false }, JSON.stringify(override));
    assert.equal(response.ios.enabled, true, "iOS is unaffected");
    assert.match(problems.join("; "), reason);
  }

  const ios = readUpdatePolicy({ ...IOS, APP_UPDATE_IOS_APP_STORE_ID: "" });
  assert.deepEqual(ios.response.ios, { enabled: false }, "no App Store ID yet: iOS stays off");
  assert.match(ios.problems.join(), /APP_STORE_ID/);
  const iosOrder = readUpdatePolicy({ ...IOS, APP_UPDATE_IOS_MINIMUM_BUILD: "1.11" });
  assert.deepEqual(iosOrder.response.ios, { enabled: false }, "1.11 is above 1.10");
});

test("route: JSON, briefly cached at the CDN only, reads the environment per request", async () => {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, ANDROID);
    let res = route.GET();
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=0, s-maxage=60");
    assert.equal(res.headers.get("x-robots-tag"), "noindex");
    let body = await res.json();
    assert.equal(body.android.enabled, true);
    assert.equal(body.android.latestBuild, "10");

    // Rolled back: the very next request reflects it.
    process.env.APP_UPDATE_ANDROID_ENABLED = "false";
    body = await route.GET().json();
    assert.deepEqual(body.android, { enabled: false });
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
