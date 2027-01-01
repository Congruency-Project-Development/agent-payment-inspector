import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { canonicalJson, validateInteraction } from "../dist/index.js";

const vectorRoot = path.resolve("test-vectors/stage2");
const document = JSON.parse(readFileSync(path.join(vectorRoot, "cases/client-interop.json"), "utf8"));
const manifest = JSON.parse(readFileSync(path.join(vectorRoot, "manifest.json"), "utf8"));
const generatorPackage = JSON.parse(readFileSync(path.resolve("tools/client-vectors/package.json"), "utf8"));
const encoder = new TextEncoder();
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const byId = new Map(document.cases.map((entry) => [entry.id, entry]));

const jsonInputs = (inputs) => inputs.map((entry) => ({
  source: entry.source,
  encoding: "utf8-json",
  bytes: encoder.encode(JSON.stringify(entry.input)),
}));
const evaluate = (inputs, evaluationTime) => validateInteraction(jsonInputs(inputs), { evaluationTime });
const rulesOf = (result) => [...new Set(result.findings.map((finding) => finding.ruleId))].sort();

test("client vectors are digest-bound and name the generating client versions", () => {
  assert.deepEqual(manifest.clientInteropGenerator, {
    path: "tools/client-vectors/generate.mjs",
    packages: generatorPackage.devDependencies,
  });
  const metadata = new Map(manifest.clientInteropCases.map((entry) => [entry.id, entry]));
  assert.deepEqual([...metadata.keys()], [...byId.keys()]);
  for (const vectorCase of document.cases) {
    const { expected, ...input } = vectorCase;
    const entry = metadata.get(vectorCase.id);
    assert.equal(entry.inputSha256, sha256(canonicalJson(input)), vectorCase.id);
    assert.equal(entry.expectedOutputSha256, sha256(canonicalJson(expected)), vectorCase.id);
    assert.equal(entry.candidateSha256, sha256(canonicalJson(vectorCase.inputs)), vectorCase.id);
    assert.deepEqual(entry.coveredRuleIds, expected.findingRules, vectorCase.id);
  }
});

for (const vectorCase of document.cases) {
  test(`official client vector ${vectorCase.id}`, async () => {
    const result = await evaluate(vectorCase.inputs, vectorCase.options.evaluationTime);
    assert.deepEqual({
      conclusion: result.conclusion,
      checks: Object.fromEntries(result.checks.map((check) => [check.checkId, check.status])),
      missingCategories: [...new Set(result.missingEvidence.map((entry) => entry.category))].sort(),
      replayKinds: [...new Set(result.replayIndicators.map((entry) => entry.kind))].sort(),
      timelineEventIds: result.timeline.map((entry) => entry.eventId),
      limitations: [...result.limitations].sort(),
      findingRules: rulesOf(result),
    }, vectorCase.expected);
  });

  test(`official client headers for ${vectorCase.id} reach the same conclusion`, async () => {
    const headerInput = (source, name) => ({
      source,
      encoding: "base64-json",
      header: name,
      bytes: encoder.encode(vectorCase.headers[name]),
    });
    const result = await validateInteraction([
      ...jsonInputs(vectorCase.inputs.filter((entry) => entry.source === "resource_request")),
      headerInput("payment_requirements", "PAYMENT-REQUIRED"),
      headerInput("payment_authorisation", "PAYMENT-SIGNATURE"),
    ], { evaluationTime: vectorCase.options.evaluationTime });
    assert.equal(result.conclusion, vectorCase.expected.conclusion);
    assert.deepEqual(rulesOf(result), vectorCase.expected.findingRules);
  });
}

// Window shapes other than the current client's: the specification example (65 seconds against a
// 60-second timeout) and clients that backdate validAfter by ten minutes.
// viem signed these two windows offline with the synthetic account of tools/client-vectors/generate.mjs.
for (const [label, validAfter, validBefore, signature] of [
  ["specification example", "1799999995", "1800000060",
    "0x0a3ff205ebf15220ef513851ef2b1915694079a210229e3e2a4c5ce95838873c08e5f413366abe2cd4fcce505c29d4b8bc5d6e03b58e8cc6f8df3d597caf0f071c"],
  ["backdated validAfter", "1799999400", "1800000060",
    "0x27bfe8d267d87cc2df379b9f5d9dda7e6977440a1dd5cb89b7134bf25498664a1cb2e2d7d9b8b4f45d5507f409812b540f3e5a69adb1c61998b2ecad664d079a1c"],
]) {
  test(`${label} window is VALID and reports its length`, async () => {
    const vectorCase = structuredClone(byId.get("client-exact-eip3009"));
    const payment = vectorCase.inputs.find((entry) => entry.source === "payment_authorisation").input;
    Object.assign(payment.payload.authorization, { validAfter, validBefore });
    payment.payload.signature = signature;
    const result = await evaluate(vectorCase.inputs, vectorCase.options.evaluationTime);
    assert.equal(result.conclusion, "VALID");
    assert.ok(rulesOf(result).includes("APO-REL-009"));
  });
}

for (const [label, field, value, ruleId] of [
  ["recipient", "to", "0x4444444444444444444444444444444444444444", "APO-REL-006"],
  ["amount", "value", "10001", "APO-REL-003"],
]) {
  test(`a changed ${label} in an official client payload is INVALID`, async () => {
    const vectorCase = structuredClone(byId.get("client-exact-eip3009"));
    const payment = vectorCase.inputs.find((entry) => entry.source === "payment_authorisation").input;
    payment.payload.authorization[field] = value;
    const result = await evaluate(vectorCase.inputs, vectorCase.options.evaluationTime);
    assert.equal(result.conclusion, "INVALID");
    assert.ok(rulesOf(result).includes(ruleId));
  });
}
