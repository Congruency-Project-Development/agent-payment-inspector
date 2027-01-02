import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { stringify } from "lossless-json";
import {
  SCHEMA_RULES,
  createRedactedExport,
  createStage2EvidenceResult,
  serializeDiagnosticExport,
  validateInspectedInteraction,
  validateSchemas,
} from "../dist/index.js";

const vectorRoot = path.resolve("test-vectors/stage2");
const manifest = JSON.parse(readFileSync(path.join(vectorRoot, "manifest.json"), "utf8"));
const encoder = new TextEncoder();
const domainFiles = [
  "cases/schema.json",
  "cases/relationships.json",
  "cases/time-replay.json",
  "cases/timeline.json",
  "cases/export.json",
  "cases/active-content.json",
  "cases/resource.json",
  "cases/adapters.json",
  "cases/conformance.json",
  "cases/client-interop.json",
];
const requiredClasses = [
  "schema_valid", "schema_invalid", "relationship_valid", "relationship_invalid",
  "missing_evidence", "unsupported_ambiguous", "numeric_time", "duplicate_replay_scope",
  "timeline", "export_redaction", "active_content", "resource", "determinism",
  "adapter_cli", "adapter_browser", "accessibility", "client_interop",
];
const stage2Rules = [
  ...SCHEMA_RULES.map((rule) => rule.ruleId),
  ...Array.from({ length: 18 }, (_, index) => `APO-REL-${String(index + 1).padStart(3, "0")}`),
  ...Array.from({ length: 9 }, (_, index) => `APO-EVD-${String(index + 1).padStart(3, "0")}`),
  "APO-DUP-001", "APO-DUP-002", "APO-REP-001",
  ...Array.from({ length: 4 }, (_, index) => `APO-LIM-${String(index + 1).padStart(3, "0")}`),
];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const canonical = (value) => JSON.stringify(Array.isArray(value)
  ? value.map((entry) => JSON.parse(canonical(entry)))
  : value !== null && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, JSON.parse(canonical(value[key]))]))
    : value);
const load = (file) => JSON.parse(readFileSync(path.join(vectorRoot, file), "utf8"));
const documents = Object.fromEntries(domainFiles.map((file) => [file, load(file)]));

function inputsFor(vectorCase) {
  return vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  }));
}

function descriptorsFor(vectorCase) {
  return vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  }));
}

function evaluate(vectorCase) {
  return createStage2EvidenceResult(
    inspectInteraction(inputsFor(vectorCase)),
    descriptorsFor(vectorCase),
    { evaluationTime: vectorCase.options.evaluationTime },
  );
}

test("every domain file and case has digest-bound provenance and every declared class is bidirectional", () => {
  assert.deepEqual(manifest.task6DomainFiles?.map((entry) => entry.path), domainFiles);
  for (const entry of manifest.task6DomainFiles ?? []) {
    assert.equal(entry.sha256, sha256(readFileSync(path.join(vectorRoot, entry.path))), entry.path);
  }
  assert.equal(manifest.provenanceFileSha256, sha256(readFileSync(path.join(vectorRoot, "provenance.md"))));
  const forFile = (file, entries) => {
    const ids = new Set(documents[file].cases.map((entry) => entry.id));
    return entries.filter((entry) => ids.has(entry.id));
  };
  const metadataGroups = [
    ["cases/schema.json", forFile("cases/schema.json", manifest.cases)],
    ["cases/relationships.json", forFile("cases/relationships.json", manifest.additionalCases)],
    ["cases/time-replay.json", forFile("cases/time-replay.json", manifest.additionalCases)],
    ["cases/timeline.json", forFile("cases/timeline.json", manifest.additionalCases)],
    ["cases/export.json", forFile("cases/export.json", manifest.task3Cases)],
    ["cases/active-content.json", forFile("cases/active-content.json", manifest.task3Cases)],
    ["cases/resource.json", forFile("cases/resource.json", manifest.task3Cases)],
    ["cases/adapters.json", [...manifest.task4Cases, ...manifest.task5Cases]],
    ["cases/conformance.json", manifest.task6Cases ?? []],
    ["cases/client-interop.json", manifest.clientInteropCases ?? []],
  ];
  const computedClasses = {};
  for (const [file, metadataEntries] of metadataGroups) {
    const metadata = new Map(metadataEntries.map((entry) => [entry.id, entry]));
    assert.equal(metadata.size, documents[file].cases.length, file);
    for (const vectorCase of documents[file].cases) {
      const entry = metadata.get(vectorCase.id);
      assert.ok(entry, `${file}: ${vectorCase.id} metadata missing`);
      for (const field of ["inputSha256", "expectedOutputSha256", "candidateSha256"]) {
        assert.match(entry[field], /^[0-9a-f]{64}$/, `${vectorCase.id}.${field}`);
      }
      assert.equal(entry.revision, "1.2.0");
      assert.equal(entry.sourceClass, file === "cases/client-interop.json" ? "official_client_generated_synthetic" : "independently_authored_synthetic");
      assert.ok(entry.exactUpstreamSourceIds.length > 0);
      assert.ok(entry.transformationSummary.length > 0);
      assert.ok(entry.licenceNoticeRequirement.length > 0);
      assert.ok(entry.limitations.length > 0);
      assert.equal(entry.reviewer, null);
      (computedClasses[vectorCase.class] ??= []).push(vectorCase.id);
    }
  }
  for (const ids of Object.values(computedClasses)) ids.sort();
  assert.deepEqual(Object.keys(computedClasses).sort(), [...requiredClasses].sort());
  assert.deepEqual(manifest.task6ClassCoverage, computedClasses);
  for (const className of requiredClasses) assert.ok(computedClasses[className]?.length > 0, className);

  const conformanceCase = documents["cases/conformance.json"].cases[0];
  const conformanceMetadata = manifest.task6Cases[0];
  const { expected, ...input } = conformanceCase;
  assert.equal(conformanceMetadata.inputSha256, sha256(canonical(input)));
  assert.equal(conformanceMetadata.expectedOutputSha256, sha256(canonical(expected)));
  assert.equal(conformanceMetadata.candidateSha256, sha256(canonical({
    baseCaseId: conformanceCase.baseCaseId,
    automation: conformanceCase.automation,
  })));
});

test("all 47 Stage 2 rules have bidirectional triggering coverage bound to executable outcomes", () => {
  assert.deepEqual(Object.keys(manifest.task6RuleCoverage ?? {}).sort(), [...stage2Rules].sort());
  const allMetadata = [
    ...manifest.cases, ...manifest.additionalCases, ...manifest.task3Cases,
    ...manifest.task4Cases, ...manifest.task5Cases, ...(manifest.task6Cases ?? []),
    ...(manifest.clientInteropCases ?? []),
  ];
  const metadataById = new Map(allMetadata.map((entry) => [entry.id, entry]));
  for (const ruleId of stage2Rules) {
    const caseIds = manifest.task6RuleCoverage[ruleId];
    assert.ok(Array.isArray(caseIds) && caseIds.length > 0, `${ruleId} has no triggering case`);
    for (const id of caseIds) assert.ok(metadataById.get(id)?.coveredRuleIds.includes(ruleId), `${ruleId} missing from ${id}`);
  }
  for (const entry of allMetadata) {
    for (const ruleId of entry.coveredRuleIds.filter((id) => stage2Rules.includes(id))) {
      assert.ok(manifest.task6RuleCoverage[ruleId]?.includes(entry.id), `${entry.id} missing from ${ruleId}`);
    }
  }

  const observed = new Map();
  for (const vectorCase of documents["cases/schema.json"].cases) {
    const inspection = inspectInteraction([{
      source: vectorCase.source,
      encoding: "utf8-json",
      bytes: encoder.encode(stringify(vectorCase.input)),
    }]);
    observed.set(vectorCase.id, new Set(validateSchemas(inspection).findings.map((finding) => finding.ruleId)));
  }
  for (const file of ["cases/relationships.json", "cases/time-replay.json", "cases/timeline.json", "cases/client-interop.json"]) {
    for (const vectorCase of documents[file].cases) {
      const result = evaluate(vectorCase);
      const rules = new Set(result.findings.map((finding) => finding.ruleId));
      assert.deepEqual([...rules].sort(), [...vectorCase.expected.findingRules].sort(), vectorCase.id);
      observed.set(vectorCase.id, rules);
    }
  }
  for (const ruleId of stage2Rules.filter((id) => !id.startsWith("APO-LIM-"))) {
    for (const id of manifest.task6RuleCoverage[ruleId]) {
      if (observed.has(id)) assert.ok(observed.get(id).has(ruleId), `${id} did not trigger ${ruleId}`);
    }
  }
});

test("determinism vector fixes exact normalized export bytes across key order, locale and timezone", async () => {
  const vectorCase = documents["cases/conformance.json"].cases[0];
  const baseCase = documents["cases/relationships.json"].cases.find((entry) => entry.id === vectorCase.baseCaseId);
  const reverseKeys = (value) => Array.isArray(value) ? value.map(reverseKeys)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().reverse().map((key) => [key, reverseKeys(value[key])]))
      : value;
  const changed = { ...baseCase, inputs: reverseKeys(baseCase.inputs) };
  const before = { LANG: process.env.LANG, LC_ALL: process.env.LC_ALL, TZ: process.env.TZ };
  try {
    process.env.LANG = vectorCase.automation.locales[0];
    process.env.LC_ALL = vectorCase.automation.locales[0];
    process.env.TZ = vectorCase.automation.timezones[0];
    const firstResult = validateInspectedInteraction(inspectInteraction(inputsFor(baseCase)), descriptorsFor(baseCase), { evaluationTime: baseCase.options.evaluationTime });
    const first = serializeDiagnosticExport(await createRedactedExport(firstResult));
    process.env.LANG = vectorCase.automation.locales[1];
    process.env.LC_ALL = vectorCase.automation.locales[1];
    process.env.TZ = vectorCase.automation.timezones[1];
    const secondResult = validateInspectedInteraction(inspectInteraction(inputsFor(changed)), descriptorsFor(changed), { evaluationTime: changed.options.evaluationTime });
    const second = serializeDiagnosticExport(await createRedactedExport(secondResult));
    assert.equal(second, first);
    assert.equal(firstResult.conclusion, vectorCase.expected.conclusion);
    assert.equal(JSON.parse(first).exportSha256, vectorCase.expected.exportSha256);
    assert.equal(sha256(first), vectorCase.expected.serializedSha256);
    assert.equal(Buffer.byteLength(first), vectorCase.expected.serializedBytes);
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("Stage 2 workflow is read-only, pinned and contains the required runtime and benchmark boundaries", () => {
  const workflow = readFileSync(path.resolve(".github/workflows/stage2.yml"), "utf8");
  assert.match(workflow, /permissions:\s*\n\s+contents: read/);
  assert.match(workflow, /on:\n  push:\n    branches:\n      - main\n  pull_request:\n    branches:\n      - main\n/);
  assert.match(workflow, /npm --prefix tools\/client-vectors run check/);
  assert.match(workflow, /node-version:\s*\n\s+- 24\s*\n\s+- 26/);
  for (const browser of ["chromium", "firefox", "webkit"]) assert.match(workflow, new RegExp(`- ${browser}`));
  assert.match(workflow, /node:24\.21\.0-bookworm-slim@sha256:51b1100cc2a83d370c6a60952e3f2989c8a43159d0e38586e090f3b3326efefd/);
  assert.match(workflow, /--cpus 2 --memory 4g --memory-swap 4g/);
  assert.match(workflow, /unshare --net/);
  assert.match(workflow, /APO_STAGE2_BENCHMARK_ENVIRONMENT_JSON_BEGIN/);
  assert.match(workflow, /APO_STAGE2_BENCHMARK_RESULT_JSON_BEGIN/);
  assert.match(workflow, /actions\/upload-artifact@[0-9a-f]{40}/);
  const uses = [...workflow.matchAll(/uses:\s*([^\s]+)/g)].map((match) => match[1]);
  assert.ok(uses.length >= 3);
  for (const action of uses) assert.match(action, /@[0-9a-f]{40}$/, action);
  assert.doesNotMatch(workflow, /^\s*environment:\s*/m);
  for (const forbidden of ["secrets.", "packages:", "deploy", "production", "self-hosted"]) {
    assert.equal(workflow.toLowerCase().includes(forbidden), false, forbidden);
  }
});

test("Stage 2 release evidence uses a canonical toolchain and explicit parsed artifact gates", () => {
  const rootPackage = JSON.parse(readFileSync(path.resolve("package.json"), "utf8"));
  assert.equal(rootPackage.packageManager, "npm@11.19.0");
  assert.deepEqual(rootPackage.apoCanonicalPackaging, { node: "24.21.0", npm: "11.19.0" });
  const workflow = readFileSync(path.resolve(".github/workflows/stage2.yml"), "utf8");
  assert.ok([...workflow.matchAll(/npm install --global npm@11\.19\.0/g)].length >= 2);
  assert.match(workflow, /name: Stage 2 CLI adapter\s*\n\s*run: npm run test:cli/);
  assert.match(workflow, /npm sbom --sbom-format cyclonedx > stage2-sbom\.cdx\.json/);
  assert.doesNotMatch(workflow, /npm run sbom:cyclonedx -- >/);
  assert.match(workflow, /JSON\.parse\(readFileSync\("stage2-sbom\.cdx\.json", "utf8"\)\)/);
  assert.match(workflow, /sbom\.bomFormat !== "CycloneDX"/);
  assert.match(workflow, /metadata\?\.component\?\.version !== "0\.1\.1"/);
  assert.match(workflow, /expectedComponents/);
  assert.match(workflow, /writeFileSync\("\.\.\/\.\.\/browser-provenance\.json"/);
  assert.match(workflow, /test -f browser-provenance\.json/);
});

test("Browser file-input coverage waits for the asynchronous read postcondition", () => {
  const browserTest = readFileSync(path.resolve("apps/browser/test/browser.spec.mjs"), "utf8");
  assert.match(browserTest, /await page\.waitForFunction\(\(\) => document\.getElementById\("resource_request"\)\.value\.includes\("synthetic-resource"\)/);
  assert.match(browserTest, /timeout: 5000/);
  assert.match(browserTest, /assert\.match\(await page\.locator\("#resource_request"\)\.inputValue\(\), \/synthetic-resource\/\)/);
});
