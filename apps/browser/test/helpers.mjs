import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, firefox, webkit } from "@playwright/test";
import axe from "axe-core";
import {
  createRedactedExport,
  serializeDiagnosticExport,
  validateInteraction,
} from "@congruency-project/agent-payment-inspector-validator";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "../../..");
const vectorRoot = path.join(repositoryRoot, "test-vectors/stage2/cases");
const relationshipVectors = JSON.parse(await readFile(path.join(vectorRoot, "relationships.json"), "utf8"));
export const validCase = relationshipVectors.cases.find((entry) => entry.id === "valid-complete-evidence");
export const relationshipCase = (id) => relationshipVectors.cases.find((entry) => entry.id === id);
export const standaloneCase = relationshipVectors.cases.find((entry) => entry.id === "standalone-requirements-valid");
export const sourceLabels = [
  "resource_request",
  "payment_requirements",
  "payment_authorisation",
  "facilitator_response",
  "settlement_response",
  "fulfilment_response",
];
const browserTypes = { chromium, firefox, webkit };
export const browserNames = process.env.APO_BROWSER === undefined
  ? Object.keys(browserTypes)
  : [process.env.APO_BROWSER];
if (browserNames.some((name) => !Object.hasOwn(browserTypes, name))) throw new Error("unknown_browser");
let activeHarness;

export async function startHarness() {
  const staticRoot = path.join(repositoryRoot, "apps/browser/dist");
  const mime = new Map([
    [".css", "text/css; charset=utf-8"],
    [".html", "text/html; charset=utf-8"],
    [".js", "text/javascript; charset=utf-8"],
    [".json", "application/json; charset=utf-8"],
  ]);
  // Serve the generated host headers so every browser test runs under the hosted policy.
  const hostHeaders = Object.fromEntries((await readFile(path.join(staticRoot, "_headers"), "utf8"))
    .split("\n").filter((line) => line.startsWith("  "))
    .map((line) => [line.slice(2, line.indexOf(":")).toLowerCase(), line.slice(line.indexOf(":") + 1).trim()]));
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
      const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const filename = path.resolve(staticRoot, relative);
      if (!filename.startsWith(`${staticRoot}${path.sep}`)) {
        response.writeHead(403).end();
        return;
      }
      const body = await readFile(filename);
      response.writeHead(200, {
        "content-type": mime.get(path.extname(filename)) ?? "application/octet-stream",
        ...hostHeaders,
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const browsers = {};
  for (const name of browserNames) browsers[name] = await browserTypes[name].launch({ headless: true });
  activeHarness = {
    browsers,
    origin: `http://127.0.0.1:${address.port}`,
    async close() {
      await Promise.all(Object.values(browsers).map((browser) => browser.close()));
      await new Promise((resolve) => server.close(resolve));
    },
  };
  return activeHarness;
}

export async function newPage(t, browserName) {
  assert.ok(activeHarness, "harness started");
  const context = await activeHarness.browsers[browserName].newContext({ acceptDownloads: true });
  await context.addInitScript(() => {
    const createObjectUrl = URL.createObjectURL.bind(URL);
    const revokeObjectUrl = URL.revokeObjectURL.bind(URL);
    globalThis.__apoLastObjectUrlRevoked = false;
    URL.createObjectURL = (blob) => {
      globalThis.__apoLastObjectUrlRevoked = false;
      return createObjectUrl(blob);
    };
    URL.revokeObjectURL = (url) => {
      globalThis.__apoLastObjectUrlRevoked = true;
      return revokeObjectUrl(url);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  t.after(async () => context.close());
  return page;
}

export async function openBrowser(t, browserName) {
  const page = await newPage(t, browserName);
  requestLog(page);
  await page.goto(activeHarness.origin, { waitUntil: "networkidle" });
  return page;
}

export function inputDocuments(vectorCase = validCase) {
  return vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: new TextEncoder().encode(JSON.stringify(entry.input)),
  }));
}

export async function expectedBrowserExport(vectorCase = validCase) {
  const result = await validateInteraction(inputDocuments(vectorCase), {
    evaluationTime: vectorCase.options.evaluationTime,
  });
  return serializeDiagnosticExport(await createRedactedExport(result));
}

export async function fillValid(page, vectorCase = validCase) {
  for (const entry of vectorCase.inputs) {
    await page.locator(`#${entry.source}`).fill(JSON.stringify(entry.input));
  }
  await page.locator("#evaluation-time").fill(vectorCase.options.evaluationTime);
}

export function requestLog(page) {
  if (page.__apoRequestLog) return page.__apoRequestLog;
  const requests = [];
  page.__apoRequestLog = requests;
  page.on("request", (request) => requests.push(request.url()));
  return requests;
}

export async function storageState(page) {
  return page.evaluate(async () => ({
    local: localStorage.length,
    session: sessionStorage.length,
    indexedDatabases: typeof indexedDB.databases === "function" ? (await indexedDB.databases()).length : 0,
    cacheNames: (await caches.keys()).length,
    serviceWorkers: (await navigator.serviceWorker.getRegistrations()).length,
  }));
}

export async function assertNoStorage(page) {
  assert.deepEqual(await storageState(page), {
    local: 0,
    session: 0,
    indexedDatabases: 0,
    cacheNames: 0,
    serviceWorkers: 0,
  });
  assert.deepEqual(await page.context().cookies(), []);
}

export async function axeViolations(page) {
  await page.evaluate(axe.source);
  return page.evaluate(async () => {
    const report = await globalThis.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] },
    });
    return report.violations
      .filter((violation) => ["serious", "critical"].includes(violation.impact))
      .map((violation) => ({ id: violation.id, impact: violation.impact, nodes: violation.nodes.length }));
  });
}

export async function assertTargetsAndOverflow(page) {
  const result = await page.evaluate(() => {
    const tooSmall = [...document.querySelectorAll("button, input, textarea, a[href]")]
      .filter((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
      })
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width < 24 || rect.height < 24;
      })
      .map((element) => element.id || element.tagName);
    return {
      tooSmall,
      viewport: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
    };
  });
  assert.deepEqual(result.tooSmall, []);
  assert.ok(result.scrollWidth <= result.viewport, `horizontal overflow ${result.scrollWidth} > ${result.viewport}`);
}
