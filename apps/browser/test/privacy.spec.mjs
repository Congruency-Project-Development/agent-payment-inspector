import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";

import {
  assertNoStorage,
  assertTargetsAndOverflow,
  axeViolations,
  browserNames,
  fillValid,
  openBrowser,
  startHarness,
} from "./helpers.mjs";

let harness;
before(async () => { harness = await startHarness(); });
after(async () => { await harness.close(); });

test("the built privacy notice is complete, listed and free of scripts", async () => {
  const root = new URL("../dist/", import.meta.url);
  const html = await readFile(new URL("privacy.html", root), "utf8");
  assert.doesNotMatch(html, /\[[A-Z ]+\]|TO DO/, "a detail of the notice is not filled in");
  assert.doesNotMatch(html, /<script|<form|<iframe|<img/);
  assert.match(html, /<h2 id="object-heading">Your right to object<\/h2>/);
  const manifest = JSON.parse(await readFile(new URL("asset-manifest.json", root), "utf8"));
  assert.ok(manifest.assets.some((entry) => entry.path === "privacy.html"));
});

for (const browserName of browserNames) {
  test(`${browserName}: the privacy link keeps pasted evidence and opens a readable notice`, async (t) => {
    const page = await openBrowser(t, browserName);
    await fillValid(page);
    const pasted = await page.locator("#payment_authorisation").inputValue();
    const opened = page.context().waitForEvent("page");
    await page.locator("#privacy-link").click();
    const notice = await opened;
    await notice.locator("h1").waitFor();
    assert.equal(new URL(notice.url()).origin, harness.origin);
    assert.equal(await notice.locator("h1").textContent(), "Privacy notice");
    assert.equal(await notice.evaluate(() => globalThis.opener), null);
    assert.equal(await page.locator("#payment_authorisation").inputValue(), pasted);
    assert.deepEqual(await axeViolations(notice), []);
    await assertNoStorage(notice);
    for (const [width, scale] of [[320, 1], [1280, 4], [320, 2], [160, 1], [107, 1]]) {
      await notice.setViewportSize({ width, height: 900 });
      await notice.evaluate((fontScale) => { document.documentElement.style.fontSize = `${fontScale * 100}%`; }, scale);
      await assertTargetsAndOverflow(notice);
    }
  });
}
