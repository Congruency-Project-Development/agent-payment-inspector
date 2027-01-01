import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { stringify } from "lossless-json";
import {
  DEFAULT_STAGE2_RESOURCE_LIMITS,
  validateInspectedInteraction,
  validateInteraction,
} from "../dist/index.js";

const encoder = new TextEncoder();
const relationshipCases = JSON.parse(readFileSync(path.resolve("test-vectors/stage2/cases/relationships.json"), "utf8")).cases;
const validCase = relationshipCases.find((entry) => entry.id === "valid-complete-evidence");
const evaluationTime = validCase.options.evaluationTime;

function inputsFor(vectorCase = validCase) {
  return vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  }));
}

function suppliedSha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function descriptorsFor(inputs) {
  return inputs.map((input) => ({
    source: input.source,
    encoding: input.encoding,
    ...(input.header === undefined ? {} : { header: input.header }),
    suppliedSha256: suppliedSha256(input.bytes),
  }));
}

test("supplied-byte SHA-256 matches independent empty, abc, UTF-8, and base64-text vectors", async () => {
  const vectors = [
    ["", "utf8-json", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
    ["abc", "utf8-json", "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"],
    ["héllo 世界", "utf8-json", "41fdd4962650507e535fde55a87df81f9d8a7e12e5663ac3012caaa20432f621"],
    ["YWJj", "base64-json", "35d95694d3f160215db293c7899daa5907837838fb4b8119ed713e32446c1266"],
  ];
  for (const [text, encoding, expected] of vectors) {
    const result = await validateInteraction([{
      source: "resource_request",
      encoding,
      bytes: encoder.encode(text),
    }]);
    assert.equal(result.inputDigests[0].suppliedSha256, expected);
  }
});

test("descriptor order, source, encoding, and declared header names are preserved", async () => {
  const inputs = inputsFor();
  const ordered = [
    { ...inputs[2], encoding: "base64-json", bytes: encoder.encode(Buffer.from(inputs[2].bytes).toString("base64")), header: "PAYMENT-SIGNATURE" },
    { ...inputs[0] },
    { ...inputs[1], header: "PAYMENT-REQUIRED" },
  ];
  const result = await validateInteraction(ordered, { evaluationTime });
  assert.deepEqual(result.inputDigests, descriptorsFor(ordered));
  assert.deepEqual(result.inputDigests.map((entry) => entry.source), [
    "payment_authorisation",
    "resource_request",
    "payment_requirements",
  ]);
  assert.equal(result.inputDigests[0].header, "PAYMENT-SIGNATURE");
  assert.equal(result.inputDigests[2].header, "PAYMENT-REQUIRED");
});

test("public and pure seams are deeply equivalent for valid and invalid evaluation time", async () => {
  const inputs = inputsFor();
  for (const time of [evaluationTime, "2026-02-30T00:00:00Z"]) {
    const options = { evaluationTime: time };
    const inspection = inspectInteraction(inputs);
    const descriptors = descriptorsFor(inputs);
    const pure = validateInspectedInteraction(inspection, descriptors, options);
    const publicResult = await validateInteraction(inputs, options);
    assert.deepEqual(publicResult, pure);
  }
  const valid = await validateInteraction(inputs, { evaluationTime });
  assert.equal(valid.conclusion, "VALID");
  assert.equal(valid.evaluationTime.kind, "supplied");
  const invalid = await validateInteraction(inputs, { evaluationTime: "not-a-time" });
  assert.equal(invalid.conclusion, "CANNOT_DETERMINE");
  assert.equal(invalid.evaluationTime.kind, "invalid");
  assert.ok(invalid.findings.some((finding) => finding.ruleId === "APO-EVD-004"));
});

test("inputs, supplied bytes, descriptors, and options are not mutated", async () => {
  const inputs = inputsFor();
  const snapshots = inputs.map((input) => ({ ...input, bytes: [...input.bytes] }));
  const inputObjects = inputs.map((input) => Object.freeze(input));
  Object.freeze(inputObjects);
  const options = Object.freeze({
    evaluationTime,
    stage1Limits: Object.freeze({ maxDocuments: 3 }),
    limits: Object.freeze({ maxTimelineEntries: 8 }),
  });
  const result = await validateInteraction(inputObjects, options);
  assert.deepEqual(inputObjects.map((input) => ({ ...input, bytes: [...input.bytes] })), snapshots);
  assert.deepEqual(options, {
    evaluationTime,
    stage1Limits: { maxDocuments: 3 },
    limits: { maxTimelineEntries: 8 },
  });
  const descriptors = Object.freeze(result.inputDigests.map((entry) => Object.freeze({ ...entry })));
  const before = JSON.stringify(descriptors);
  validateInspectedInteraction(result.stage1, descriptors, options);
  assert.equal(JSON.stringify(descriptors), before);
});

test("default and tightened Stage 1 and Stage 2 limits are resolved without relaxation", async () => {
  const inputs = inputsFor();
  const defaults = await validateInteraction(inputs, { evaluationTime });
  assert.deepEqual(defaults.resolvedLimits, DEFAULT_STAGE2_RESOURCE_LIMITS);
  assert.equal(defaults.stage1.resolvedLimits.maxDocuments, 6);
  const tightened = await validateInteraction(inputs, {
    evaluationTime,
    stage1Limits: { maxDocuments: 3, maxFindings: 100 },
    limits: { maxRequirementEntries: 1, maxValidationFindings: 100, maxTimelineEntries: 8, maxExportBytes: 4096 },
  });
  assert.equal(tightened.stage1.resolvedLimits.maxDocuments, 3);
  assert.equal(tightened.stage1.resolvedLimits.maxFindings, 100);
  assert.deepEqual(tightened.resolvedLimits, {
    maxRequirementEntries: 1,
    maxValidationFindings: 100,
    maxTimelineEntries: 8,
    maxExportBytes: 4096,
  });
});

test("invalid public limits throw RangeError before any input getter or iterator is read", async () => {
  for (const options of [
    { stage1Limits: { maxDocuments: 0 } },
    { limits: { maxTimelineEntries: 65 } },
  ]) {
    let reads = 0;
    const inputs = new Proxy([], {
      get() {
        reads += 1;
        throw new Error("input read");
      },
    });
    await assert.rejects(validateInteraction(inputs, options), RangeError);
    assert.equal(reads, 0);
  }
});

test("invalid pure-seam limits throw RangeError before inspection or descriptor access", () => {
  for (const options of [
    { stage1Limits: { maxDocuments: 7 } },
    { limits: { maxValidationFindings: 0 } },
  ]) {
    let inspectionReads = 0;
    let descriptorReads = 0;
    const inspection = new Proxy({}, {
      get() {
        inspectionReads += 1;
        throw new Error("inspection read");
      },
    });
    const descriptors = new Proxy([], {
      get() {
        descriptorReads += 1;
        throw new Error("descriptor read");
      },
    });
    assert.throws(() => validateInspectedInteraction(inspection, descriptors, options), RangeError);
    assert.equal(inspectionReads, 0);
    assert.equal(descriptorReads, 0);
  }
});

test("orchestration contains exactly one Stage 1 interaction inspection call", () => {
  const source = readFileSync(new URL("../src/validate.ts", import.meta.url), "utf8");
  const calls = source.match(/\binspectInteraction\(inputs, options\.stage1Limits\)/g) ?? [];
  assert.equal(calls.length, 1);
  assert.equal(source.includes("inspectDocument("), false);
});
