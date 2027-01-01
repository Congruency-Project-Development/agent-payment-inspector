import assert from "node:assert/strict";
import { readdir, readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import test, { after, before } from "node:test";

import {
  assertNoStorage,
  browserNames,
  expectedBrowserExport,
  fillValid,
  newPage,
  openBrowser,
  requestLog,
  startHarness,
} from "./helpers.mjs";

let harness;
before(async () => { harness = await startHarness(); });
after(async () => { await harness.close(); });

for (const browserName of browserNames) {
  test(`${browserName}: validation and exact download work with the browser offline`, async (t) => {
    const page = await openBrowser(t, browserName);
    const requests = requestLog(page);
    await fillValid(page);
    await page.context().setOffline(true);
    const before = requests.length;
    await page.locator("#validate").click();
    await page.locator("#results:not([hidden])").waitFor();
    assert.equal(await page.locator("#conclusion").textContent(), "VALID");
    assert.equal(await page.locator("#export-preview").inputValue(), await expectedBrowserExport());
    await page.locator("#confirm-export").check();
    const downloadEvent = page.waitForEvent("download");
    await page.locator("#download-export").click();
    const download = await downloadEvent;
    assert.equal(await readFile(await download.path(), "utf8"), await expectedBrowserExport());
    assert.equal(requests.length, before, "offline interactions emitted requests");
    await assertNoStorage(page);
    await page.close();
    const fresh = await openBrowser(t, browserName);
    await assertNoStorage(fresh);
    assert.equal(await fresh.locator("#resource_request").inputValue(), "");
    assert.equal(await fresh.locator("#results").isHidden(), true);
  });
}

test("static assets are hashed, same-origin and within the 2 MiB budget", async () => {
  const root = new URL("../dist/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("asset-manifest.json", root), "utf8"));
  let total = 0;
  for (const entry of manifest.assets) {
    const bytes = await readFile(new URL(entry.path, root));
    assert.equal(bytes.length, entry.bytes, entry.path);
    total += bytes.length;
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    assert.equal(/^https?:\/\//.test(entry.path), false);
  }
  assert.equal(total, manifest.totalBytes);
  assert.deepEqual(manifest.assets.filter((entry) => /\.test\.js$/.test(entry.path)), [], "dependency tests must not be served");
  assert.ok(total <= 2 * 1024 * 1024, `asset budget exceeded: ${total}`);
  const html = await readFile(new URL("index.html", root), "utf8");
  assert.match(html, /connect-src 'none'/);
  assert.match(html, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>(?!\s*\{[\s\S]*?"imports")/.test(html), false, "unexpected inline script");
  const { fileURLToPath } = await import("node:url");
  const distPath = path.dirname(fileURLToPath(new URL("index.html", root)));
  assert.ok((await stat(distPath)).isDirectory());
  assert.ok((await readdir(distPath)).includes("styles.css"));
});

test("static host headers repeat the page policy and add framing protection", async () => {
  const root = new URL("../dist/", import.meta.url);
  const html = await readFile(new URL("index.html", root), "utf8");
  const pagePolicy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  const response = await fetch(`${harness.origin}/`);
  assert.equal(response.headers.get("content-security-policy"), `${pagePolicy}; frame-ancestors 'none'`);
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const manifest = JSON.parse(await readFile(new URL("asset-manifest.json", root), "utf8"));
  assert.equal(manifest.assets.some((entry) => entry.path === "_headers"), false, "the host consumes _headers and does not serve it");
  const { createHash } = await import("node:crypto");
  assert.equal(manifest.hostHeadersSha256, createHash("sha256").update(await readFile(new URL("_headers", root))).digest("hex"));
});

test("the page names the release version and no development stage", async () => {
  const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
  const { version } = JSON.parse(await readFile(new URL("../../../package.json", import.meta.url), "utf8"));
  assert.ok(html.includes(`Version ${version}`));
  assert.doesNotMatch(html, /Stage \d/);
});

for (const browserName of browserNames) {
  test(`${browserName}: another page cannot frame the inspector`, async (t) => {
    const parent = createServer((request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      // The second frame is a control: it shows that an unprotected page does load.
      response.end(request.url === "/open"
        ? '<button id="validate"></button>'
        : `<iframe src="${harness.origin}/"></iframe><iframe src="/open"></iframe>`);
    });
    await new Promise((resolve) => parent.listen(0, "127.0.0.1", resolve));
    t.after(() => { parent.closeAllConnections(); parent.close(); });
    const page = await newPage(t, browserName);
    await page.goto(`http://127.0.0.1:${parent.address().port}/`, { waitUntil: "load" });
    await page.frameLocator("iframe >> nth=1").locator("#validate").waitFor({ state: "attached" });
    // waitFor is bounded; count() can wait forever on a frame that the browser refused to load.
    await assert.rejects(
      page.frameLocator("iframe >> nth=0").locator("#validate").waitFor({ state: "attached", timeout: 2000 }),
      { name: "TimeoutError" },
    );
  });
}

test("Task 5 manifest binds adapter vectors, provenance and both classes", async () => {
  const { createHash } = await import("node:crypto");
  const root = new URL("../../../test-vectors/stage2/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("manifest.json", root), "utf8"));
  const vectors = JSON.parse(await readFile(new URL("cases/adapters.json", root), "utf8"));
  const sha256 = (value) => createHash("sha256").update(value).digest("hex");
  const canonical = (value) => JSON.stringify(Array.isArray(value)
    ? value.map((entry) => JSON.parse(canonical(entry)))
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, JSON.parse(canonical(value[key]))]))
      : value);
  assert.deepEqual(manifest.task5CaseFiles, [{
    path: "cases/adapters.json",
    sha256: sha256(await readFile(new URL("cases/adapters.json", root))),
  }]);
  assert.equal(manifest.provenanceFileSha256, sha256(await readFile(new URL("provenance.md", root))));
  const metadata = new Map(manifest.task5Cases.map((entry) => [entry.id, entry]));
  assert.equal(metadata.size, 4);
  for (const vectorCase of vectors.cases.filter((entry) => entry.class === "adapter_browser" || entry.class === "accessibility")) {
    const entry = metadata.get(vectorCase.id);
    assert.ok(entry, vectorCase.id);
    const { expected, ...input } = vectorCase;
    assert.equal(entry.inputSha256, sha256(canonical(input)), vectorCase.id);
    assert.equal(entry.expectedOutputSha256, sha256(canonical(expected)), vectorCase.id);
    assert.equal(entry.candidateSha256, sha256(canonical({
      baseCaseId: vectorCase.baseCaseId,
      automation: vectorCase.automation,
    })), vectorCase.id);
    assert.equal(entry.author, "Agent Payment Inspector project");
    assert.equal(entry.reviewer, null);
    assert.ok(manifest.task5ClassCoverage[vectorCase.class].includes(vectorCase.id));
  }
  assert.deepEqual(Object.keys(manifest.task5ClassCoverage).sort(), ["accessibility", "adapter_browser"]);
});
