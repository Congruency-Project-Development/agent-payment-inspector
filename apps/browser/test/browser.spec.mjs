import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test, { after, before } from "node:test";

import {
  assertNoStorage,
  browserNames,
  expectedBrowserExport,
  fillValid,
  openBrowser,
  requestLog,
  sourceLabels,
  relationshipCase,
  standaloneCase,
  startHarness,
} from "./helpers.mjs";

let harness;
before(async () => { harness = await startHarness(); });
after(async () => { await harness.close(); });

for (const browserName of browserNames) {
  test(`${browserName}: six labelled inputs validate, preview, confirm, download and reset`, async (t) => {
    const page = await openBrowser(t, browserName);
    const requests = requestLog(page);
    assert.ok(requests.length > 0, "initial static assets were requested");
    for (const request of requests) assert.equal(new URL(request).origin, new URL(harness.origin).origin, request);
    for (const source of sourceLabels) {
      await assert.doesNotReject(page.getByLabel(`${source} paste`, { exact: true }).waitFor());
      await assert.doesNotReject(page.getByLabel(`${source} file`, { exact: true }).waitFor());
    }
    await page.locator("#validate").click();
    assert.equal(await page.locator("#error-summary").isVisible(), true);
    assert.equal(await page.evaluate(() => document.activeElement.id), "error-summary");

    await fillValid(page);
    const requestCountBeforeValidation = requests.length;
    await page.locator("#validate").click();
    await page.locator("#results:not([hidden])").waitFor();
    assert.equal(await page.locator("#conclusion").textContent(), "VALID");
    assert.equal(await page.evaluate(() => document.activeElement.id), "results-heading");
    assert.equal(await page.locator("#missing-evidence li").count(), 3);
    assert.equal(await page.locator("#replay-indicators li").count(), 1);
    assert.equal(await page.locator("#timeline li").count(), 5);
    const preview = await page.locator("#export-preview").inputValue();
    const expected = await expectedBrowserExport();
    assert.equal(preview, expected);
    assert.equal(await page.locator("#download-export").isDisabled(), true);
    assert.equal(requests.length, requestCountBeforeValidation, "validation/preview made requests");

    await page.locator("#confirm-export").check();
    const downloadEvent = page.waitForEvent("download");
    await page.locator("#download-export").click();
    const download = await downloadEvent;
    const downloaded = await readFile(await download.path(), "utf8");
    assert.equal(downloaded, expected);
    assert.equal(await page.evaluate(() => globalThis.__apoLastObjectUrlRevoked === true), true);
    assert.equal(requests.length, requestCountBeforeValidation, "export made requests");

    await page.locator("#reset").click();
    assert.equal(await page.locator("#resource_request").inputValue(), "");
    assert.equal(await page.locator("#results").isHidden(), true);
    assert.equal(await page.locator("#export-preview").inputValue(), "");
    await assertNoStorage(page);
  });

  test(`${browserName}: the reason and the unchecked items are named beside the conclusion`, async (t) => {
    const page = await openBrowser(t, browserName);
    const notices = page.locator("#result-notices");
    for (const [id, conclusion, texts] of [
      ["signature-other-chain", "CANNOT DETERMINE", ["The signature does not match the payer. It may be forged, made for another payment, or come from a smart wallet, which this tool cannot check offline."]],
      ["known-and-unknown-extensions", "CANNOT DETERMINE", ["The documents carry an x402 extension that this tool does not support. It could change what the payment means.", "These x402 extensions were not checked: bazaar. The server can refuse the payment under their rules."]],
      ["other-offers-not-checked", "VALID", ["The server also made offers outside the supported scope. They were not checked. Offer number: 1, 3."]],
      ["known-extensions-not-checked", "VALID", ["These x402 extensions were not checked: bazaar, payment-identifier. The server can refuse the payment under their rules."]],
      ["valid-complete-evidence", "VALID", []],
    ]) {
      await fillValid(page, relationshipCase(id));
      await page.locator("#validate").click();
      await page.locator("#results:not([hidden])").waitFor();
      assert.equal(await page.locator("#conclusion").textContent(), conclusion);
      assert.equal(await notices.isVisible(), texts.length > 0, id);
      assert.deepEqual(await notices.locator("li").allTextContents(), texts);
      await page.locator("#reset").click();
      assert.equal(await notices.isVisible(), false);
    }
  });

  test(`${browserName}: a standalone offer shows that the server's resource was not checked`, async (t) => {
    const page = await openBrowser(t, browserName);
    const notice = page.locator("#server-resource-notice");
    await fillValid(page, standaloneCase);
    await page.locator("#validate").click();
    await page.locator("#results:not([hidden])").waitFor();
    assert.equal(await page.locator("#conclusion").textContent(), "VALID");
    assert.equal(await notice.isVisible(), true);
    assert.equal(await notice.textContent(), "The server's resource was not supplied, so it was not checked.");
    await page.locator("#reset").click();
    await fillValid(page);
    await page.locator("#validate").click();
    await page.locator("#results:not([hidden])").waitFor();
    assert.equal(await page.locator("#conclusion").textContent(), "VALID");
    assert.equal(await notice.isVisible(), false);
  });

  test(`${browserName}: file input stays local and matches pasted evidence`, async (t) => {
    const page = await openBrowser(t, browserName);
    await page.locator("#resource_request-file").setInputFiles({
      name: "resource.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({
        url: "https://example.test/synthetic-resource?fixed=1#fragment",
        method: "POST",
        timestamp: "1970-01-01T00:00:30Z",
      })),
    });
    await page.waitForFunction(() => document.getElementById("resource_request").value.includes("synthetic-resource"), undefined, { timeout: 5000 });
    assert.match(await page.locator("#resource_request").inputValue(), /synthetic-resource/);
    await fillValid(page);
    await page.locator("#validate").click();
    await page.locator("#results:not([hidden])").waitFor();
    assert.equal(await page.locator("#conclusion").textContent(), "VALID");
    await assertNoStorage(page);
  });
}
