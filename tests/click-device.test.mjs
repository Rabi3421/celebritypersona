// Run with: npm test   (node --test tests/*.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickDevice } from "../lib/click-device.ts";

test("click device: phone, tablet or computer from the user agent; nothing for an empty one", () => {
  const android = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const ipad = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const androidTablet = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  assert.equal(clickDevice(android), "mobile");
  assert.equal(clickDevice(iphone), "mobile");
  assert.equal(clickDevice(ipad), "tablet");
  assert.equal(clickDevice(androidTablet), "tablet");
  assert.equal(clickDevice(windows), "desktop");
  assert.equal(clickDevice(""), undefined);
});
