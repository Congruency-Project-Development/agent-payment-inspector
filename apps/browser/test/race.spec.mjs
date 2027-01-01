import assert from "node:assert/strict";
import test, { after, before } from "node:test";

import {
  assertNoStorage,
  browserNames,
  openBrowser,
  requestLog,
  startHarness,
} from "./helpers.mjs";

let harness;
before(async () => { harness = await startHarness(); });
after(async () => { await harness.close(); });

const oldDocument = JSON.stringify({
  url: "https://example.test/old-read",
  method: "POST",
  timestamp: "1970-01-01T00:00:30Z",
});
const replacementDocument = JSON.stringify({
  url: "https://example.test/replacement-read",
  method: "POST",
  timestamp: "1970-01-01T00:00:30Z",
});

async function delayFileReads(page) {
  await page.evaluate(() => {
    globalThis.__apoPendingReads = [];
    File.prototype.arrayBuffer = function arrayBuffer() {
      return new Promise((resolve) => {
        globalThis.__apoPendingReads.push({ file: this, resolve });
      });
    };
  });
}

async function resolveRead(page, index, documentText) {
  await page.evaluate(({ index, documentText }) => {
    const bytes = new TextEncoder().encode(documentText);
    globalThis.__apoPendingReads[index].resolve(bytes.buffer);
  }, { index, documentText });
}

async function selectedResource(page) {
  return page.evaluate(async () => {
    const { collectInputs } = await import("./assets/browser/input.js");
    const selected = collectInputs().find((entry) => entry.source === "resource_request");
    return selected ? new TextDecoder().decode(selected.bytes) : null;
  });
}

for (const browserName of browserNames) {
  test(`${browserName}: Reset invalidates a delayed file read without requests or storage`, async (t) => {
    const page = await openBrowser(t, browserName);
    const requests = requestLog(page);
    const initialRequests = requests.length;
    await delayFileReads(page);
    await page.locator("#resource_request-file").setInputFiles({
      name: "old.json",
      mimeType: "application/json",
      buffer: Buffer.from(oldDocument),
    });
    await page.waitForFunction(() => globalThis.__apoPendingReads.length === 1);
    await page.locator("#reset").click();
    assert.equal(await page.locator("#resource_request").inputValue(), "");
    assert.equal(await selectedResource(page), null);
    await resolveRead(page, 0, oldDocument);
    await page.waitForTimeout(50);
    assert.equal(await page.locator("#resource_request").inputValue(), "");
    assert.equal(await selectedResource(page), null);
    assert.equal(await page.locator("#resource_request-file").inputValue(), "");
    assert.equal(requests.length, initialRequests);
    await assertNoStorage(page);
  });

  test(`${browserName}: an older read cannot replace a newer file selection`, async (t) => {
    const page = await openBrowser(t, browserName);
    const requests = requestLog(page);
    const initialRequests = requests.length;
    await delayFileReads(page);
    const control = page.locator("#resource_request-file");
    await control.setInputFiles({
      name: "old.json",
      mimeType: "application/json",
      buffer: Buffer.from(oldDocument),
    });
    await page.waitForFunction(() => globalThis.__apoPendingReads.length === 1);
    await control.setInputFiles({
      name: "replacement.json",
      mimeType: "application/json",
      buffer: Buffer.from(replacementDocument),
    });
    await page.waitForFunction(() => globalThis.__apoPendingReads.length === 2);
    await resolveRead(page, 1, replacementDocument);
    await page.waitForFunction(() => document.getElementById("resource_request").value.includes("replacement-read"));
    await resolveRead(page, 0, oldDocument);
    await page.waitForTimeout(50);
    assert.equal(await page.locator("#resource_request").inputValue(), replacementDocument);
    assert.equal(await selectedResource(page), replacementDocument);
    assert.equal(requests.length, initialRequests);
    await assertNoStorage(page);
  });
}
