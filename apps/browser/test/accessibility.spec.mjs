import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import {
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

for (const browserName of browserNames) {
  test(`${browserName}: axe, keyboard, focus, reflow, zoom and reduced motion`, async (t) => {
    const page = await openBrowser(t, browserName);
    assert.deepEqual(await axeViolations(page), [], "initial axe findings");
    assert.equal(await page.locator("main").count(), 1);
    assert.equal(await page.locator("h1").count(), 1);
    assert.equal(await page.locator("[role=status][aria-live=polite]").count(), 1);

    await page.locator("#evaluation-time").focus();
    assert.notEqual(await page.locator("#evaluation-time").evaluate((element) => getComputedStyle(element).outlineStyle), "none");
    await fillValid(page);
    await page.locator("#validate").focus();
    await page.keyboard.press("Enter");
    await page.locator("#results:not([hidden])").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement.id), "results-heading");
    assert.deepEqual(await axeViolations(page), [], "result axe findings");
    await page.locator("#confirm-export").focus();
    await page.keyboard.press("Space");
    assert.equal(await page.locator("#confirm-export").isChecked(), true);
    await page.locator("#download-export").focus();
    const downloadEvent = page.waitForEvent("download");
    await page.keyboard.press("Enter");
    await downloadEvent;
    assert.equal(await page.evaluate(() => document.activeElement.id), "export-heading");

    // Page zoom narrows the layout, so 160 and 107 pixels stand for a 320-pixel window at 200% and 300% zoom.
    for (const [width, scale] of [[320, 1], [1280, 2], [1280, 4], [320, 2], [160, 1], [107, 1]]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((fontScale) => { document.documentElement.style.fontSize = `${fontScale * 100}%`; }, scale);
      await assertTargetsAndOverflow(page);
      // WebKit reports the size of the whole input for this button, so only Chromium measures it.
      if (browserName === "chromium") {
        const spilling = await page.locator("input[type=file]").evaluateAll((elements) => elements
          .filter((element) => {
            const box = getComputedStyle(element);
            const available = element.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
            return !(parseFloat(getComputedStyle(element, "::file-selector-button").width) <= available + 1);
          }).map((element) => element.id));
        assert.deepEqual(spilling, [], `file button outside its box at ${width} pixels and ${scale * 100}% text`);
        const room = await page.locator("input[type=file]").first().evaluate((element) => {
          const button = getComputedStyle(element, "::file-selector-button");
          const context = document.createElement("canvas").getContext("2d");
          context.font = `${button.fontWeight} ${button.fontSize} ${button.fontFamily}`;
          const edges = ["paddingLeft", "paddingRight", "borderLeftWidth", "borderRightWidth"]
            .reduce((total, name) => total + parseFloat(button[name]), 0);
          return { text: parseFloat(button.width) - edges, word: context.measureText("Choose").width };
        });
        assert.ok(room.text >= room.word, `file button breaks inside a word at ${width} pixels and ${scale * 100}% text: ${room.text} < ${room.word}`);
      }
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    const motion = await page.locator("button").first().evaluate((element) => ({
      animation: getComputedStyle(element).animationName,
      transition: getComputedStyle(element).transitionDuration,
    }));
    assert.equal(motion.animation, "none");
    assert.equal(motion.transition, "0s");
  });
}
