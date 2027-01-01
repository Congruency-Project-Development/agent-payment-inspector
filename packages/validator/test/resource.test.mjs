import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { stringify } from "lossless-json";
import {
  DEFAULT_STAGE2_RESOURCE_LIMITS,
  createRedactedExport,
  serializeDiagnosticExport,
  validateInspectedInteraction,
  validateInteraction,
} from "../dist/index.js";

const encoder = new TextEncoder();
const vectorRoot = path.resolve("test-vectors/stage2");
const resourceVectors = JSON.parse(readFileSync(path.join(vectorRoot, "cases/resource.json"), "utf8"));
const relationshipCases = JSON.parse(readFileSync(path.join(vectorRoot, "cases/relationships.json"), "utf8")).cases;
const validCase = relationshipCases.find((entry) => entry.id === "valid-complete-evidence");
const minimalResult = JSON.parse(readFileSync(path.join(vectorRoot, "cases/export.json"), "utf8")).cases
  .find((entry) => entry.id === "minimal-canonical").result;
const approvedScalars = Object.freeze({
  contractVersion: "apo-stage2-validator:1.0.0",
  profileId: "apo.x402.v2.http.exact.evm.eip3009",
  profileRevision: "1.0.0",
  schemaVersion: "apo-x402-v2-local-schema:1.1.0",
  ruleVersion: "apo-stage2-rules:1.2.0",
  vectorRevision: "1.2.0",
  scope: "apo.x402.v2.http.exact.evm.eip3009.evidence-consistency:1.0.0",
});

function approvedResult(overrides = {}) {
  return { ...clone(minimalResult), ...approvedScalars, ...overrides };
}

function inputsFor(vectorCase = validCase) {
  return vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  }));
}

function descriptorsFor(inputs) {
  return inputs.map((input) => ({ source: input.source, encoding: input.encoding, suppliedSha256: "0".repeat(64) }));
}

function evaluate(vectorCase = validCase, options = {}, inspection = undefined) {
  const inputs = inputsFor(vectorCase);
  return validateInspectedInteraction(inspection ?? inspectInteraction(inputs), descriptorsFor(inputs), {
    evaluationTime: vectorCase.options.evaluationTime,
    ...options,
  });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function requirementInputs(count) {
  const vectorCase = clone(validCase);
  const requirements = vectorCase.inputs.find((entry) => entry.source === "payment_requirements").input;
  const first = requirements.accepts[0];
  requirements.accepts = Array.from({ length: count }, (_, index) => ({ ...first, amount: String(index + 1) }));
  return inputsFor(vectorCase);
}

test("default Stage 2 limits are exact and every override only tightens", async () => {
  const result = await validateInteraction(inputsFor(), { evaluationTime: validCase.options.evaluationTime });
  assert.deepEqual(result.resolvedLimits, {
    maxRequirementEntries: 128,
    maxValidationFindings: 1000,
    maxTimelineEntries: 64,
    maxExportBytes: 1048576,
  });
  for (const [key, value] of [
    ["maxRequirementEntries", 129],
    ["maxValidationFindings", 1001],
    ["maxTimelineEntries", 65],
    ["maxExportBytes", 1048577],
    ["maxExportBytes", 0],
    ["maxExportBytes", 1.5],
  ]) {
    assert.throws(() => validateInspectedInteraction(result.stage1, result.inputDigests, { limits: { [key]: value } }), RangeError);
  }
});

for (const boundary of resourceVectors.cases.find((entry) => entry.id === "requirement-entry-boundaries").expected) {
  test(`unique requirement entries ${boundary.entries}: exact boundary and APO-LIM-001`, async () => {
    const result = await validateInteraction(requirementInputs(boundary.entries), { evaluationTime: validCase.options.evaluationTime });
    assert.equal(result.conclusion, boundary.conclusion);
    assert.equal(result.findings.some((finding) => finding.ruleId === "APO-LIM-001"), boundary.ruleId !== null);
    assert.equal(result.findings.some((finding) => finding.ruleId === "APO-DUP-001"), false);
  });
}

function identicalRequirementInputs(count) {
  const vectorCase = clone(validCase);
  const requirements = vectorCase.inputs.find((entry) => entry.source === "payment_requirements").input;
  requirements.accepts = Array.from({ length: count }, () => requirements.accepts[0]);
  return inputsFor(vectorCase);
}

for (const boundary of resourceVectors.cases.find((entry) => entry.id === "identical-requirement-entries").expected) {
  test(`identical requirement entries ${boundary.entries}: one indicator, a conclusion and an export`, async () => {
    const result = await validateInteraction(identicalRequirementInputs(boundary.entries), { evaluationTime: validCase.options.evaluationTime });
    assert.equal(result.conclusion, boundary.conclusion);
    assert.equal(result.findings.some((finding) => finding.ruleId === "APO-LIM-001"), boundary.ruleId !== null);
    assert.equal(result.findings.some((finding) => finding.ruleId === "APO-LIM-002"), false);
    const duplicates = result.replayIndicators.filter((entry) => entry.kind === "exact_duplicate_requirement");
    assert.equal(duplicates.length, 1);
    assert.deepEqual(
      duplicates[0].evidence.map((entry) => entry.pointer),
      Array.from({ length: boundary.entries }, (_, index) => `/accepts/${index}`),
    );
    assert.equal(result.findings.filter((finding) => finding.ruleId === "APO-DUP-001").length, 1);
    const serialized = serializeDiagnosticExport(await createRedactedExport(result));
    assert.ok(Buffer.byteLength(serialized, "utf8") < 16_384);
  });
}

test("separate groups of identical requirements each give one indicator", async () => {
  const vectorCase = clone(validCase);
  const requirements = vectorCase.inputs.find((entry) => entry.source === "payment_requirements").input;
  const [first] = requirements.accepts;
  const second = { ...first, amount: "2" };
  requirements.accepts = [first, second, first, second, { ...first, amount: "3" }];
  const result = await validateInteraction(inputsFor(vectorCase), { evaluationTime: validCase.options.evaluationTime });
  assert.deepEqual(
    result.replayIndicators
      .filter((entry) => entry.kind === "exact_duplicate_requirement")
      .map((entry) => entry.evidence.map((item) => item.pointer)),
    [["/accepts/0", "/accepts/2"], ["/accepts/1", "/accepts/3"]],
  );
});

test("a document with 100,000 uninterpreted properties reaches a conclusion promptly", async () => {
  const vectorCase = clone(validCase);
  const requirements = vectorCase.inputs.find((entry) => entry.source === "payment_requirements").input;
  for (let index = 0; index < 100_000; index += 1) requirements[`${index.toString(36)}_`] = 1;
  const inputs = inputsFor(vectorCase);
  assert.ok(inputs.every((input) => input.bytes.length <= 1_048_576));
  const inspection = inspectInteraction(inputs);
  const started = performance.now();
  const result = validateInspectedInteraction(inspection, descriptorsFor(inputs), { evaluationTime: validCase.options.evaluationTime });
  // Quadratic matching of findings to checks took over 30 seconds here. The linear form takes well under one.
  assert.ok(performance.now() - started < 10_000);
  assert.equal(result.conclusion, "CANNOT_DETERMINE");
  assert.equal(result.findings.length, 1_000);
});

for (const boundary of resourceVectors.cases.find((entry) => entry.id === "validation-finding-boundaries").expected) {
  test(`validation findings ${boundary.findings}: exact cap and APO-LIM-002`, () => {
    const base = evaluate();
    assert.equal(base.findings.length, 6);
    const additions = Array.from({ length: boundary.findings - 6 }, (_, index) => ({
      ruleId: "APO-CLS-010",
      messageKey: "extension_uninterpreted",
      phase: "classify",
      source: "payment_requirements",
      pointer: `/extensions/synthetic${index}`,
      effect: "informational",
    }));
    const inspection = { ...base.stage1, findings: [...base.stage1.findings, ...additions] };
    const result = evaluate(validCase, {}, inspection);
    assert.equal(result.findings.length, boundary.retained);
    assert.equal(result.conclusion, boundary.conclusion);
    assert.equal(result.findings.some((finding) => finding.ruleId === "APO-LIM-002"), boundary.ruleId !== null);
  });
}

for (const boundary of resourceVectors.cases.find((entry) => entry.id === "timeline-boundaries").expected) {
  test(`timeline source entries ${boundary.sourceEntries}: retain ${boundary.retained} plus deterministic cap finding`, () => {
    const base = evaluate();
    assert.equal(base.timeline.length, 5);
    const requirementDocument = base.stage1.documents.find((document) => document.source === "payment_requirements");
    const copies = Array.from({ length: boundary.sourceEntries - 5 }, () => requirementDocument);
    const inspection = { ...base.stage1, documents: [...base.stage1.documents, ...copies] };
    const result = evaluate(validCase, {}, inspection);
    assert.equal(result.timeline.length, boundary.retained);
    assert.equal(result.findings.some((finding) => finding.ruleId === "APO-LIM-003"), boundary.ruleId !== null);
    if (boundary.ruleId !== null) {
      assert.equal(result.conclusion, "CANNOT_DETERMINE");
      assert.ok(result.limitations.includes("timeline_limit_exceeded"));
    }
  });
}

test("finding cap retains known INVALID and pre-cap check failure", () => {
  const invalidCase = relationshipCases.find((entry) => entry.id === "accepted-not-offered");
  const result = evaluate(invalidCase, { limits: { maxValidationFindings: 1 } });
  assert.equal(result.conclusion, "INVALID");
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].ruleId, "APO-LIM-002");
  assert.equal(result.checks.find((check) => check.checkId === "accepted_requirement").status, "FAIL");
});

async function sizedExport(targetBytes, limit = DEFAULT_STAGE2_RESOURCE_LIMITS.maxExportBytes) {
  const limits = { ...DEFAULT_STAGE2_RESOURCE_LIMITS, maxExportBytes: limit };
  const base = await createRedactedExport(approvedResult({ resolvedLimits: limits }));
  const baseBytes = Buffer.byteLength(serializeDiagnosticExport(base), "utf8");
  assert.ok(targetBytes >= baseBytes);
  const filler = {
    findingId: "schema-payment_requirements-APO-SCH-001-null",
    ruleId: "APO-SCH-001",
    messageKey: "required_property_missing",
    effect: "INVALID",
    source: "payment_requirements",
    pointer: null,
    evidence: [],
  };
  const single = await createRedactedExport(approvedResult({ findings: [filler], resolvedLimits: limits }));
  const entryBytes = Buffer.byteLength(serializeDiagnosticExport(single), "utf8") - baseBytes + 1;
  const count = Math.floor((targetBytes - baseBytes + 1) / entryBytes);
  const remainder = targetBytes - baseBytes + 1 - count * entryBytes;
  const findings = Array.from({ length: count }, () => ({ ...filler }));
  let adjusted = false;
  for (let long = 0; long <= entryBytes && !adjusted; long += 1) {
    for (let medium = 0; medium <= entryBytes && !adjusted; medium += 1) {
      const difference = 11 * long + 8 * medium - remainder;
      if (difference < 0 || difference % 2 !== 0) continue;
      const empty = difference / 2;
      if (empty + medium + long > count) continue;
      for (let index = 0; index < empty; index += 1) findings[index].pointer = "";
      for (let index = empty; index < empty + medium; index += 1) findings[index].pointer = "/accepts/0";
      for (let index = empty + medium; index < empty + medium + long; index += 1) findings[index].pointer = "/accepts/9999";
      adjusted = true;
    }
  }
  assert.equal(adjusted, true, `cannot tune export byte remainder ${remainder}`);
  return createRedactedExport(approvedResult({ findings, resolvedLimits: limits }));
}

test("small tightened export cap passes exact bytes and rejects boundary plus one", async () => {
  const base = await createRedactedExport(approvedResult());
  const bytes = Buffer.byteLength(serializeDiagnosticExport(base), "utf8");
  const exact = await createRedactedExport(approvedResult({ resolvedLimits: { ...DEFAULT_STAGE2_RESOURCE_LIMITS, maxExportBytes: bytes } }));
  assert.equal(Buffer.byteLength(serializeDiagnosticExport(exact), "utf8"), bytes);
  const overflowResult = approvedResult({ resolvedLimits: { ...DEFAULT_STAGE2_RESOURCE_LIMITS, maxExportBytes: bytes - 1 } });
  const overflow = await createRedactedExport(overflowResult);
  assert.throws(() => serializeDiagnosticExport(overflow), (error) => error instanceof RangeError && error.message === "export_size_limit_exceeded");
  overflowResult.resolvedLimits.maxExportBytes = DEFAULT_STAGE2_RESOURCE_LIMITS.maxExportBytes;
  assert.throws(() => serializeDiagnosticExport(overflow), RangeError);
  assert.equal(overflowResult.conclusion, "CANNOT_DETERMINE");
});

test("default export cap passes exactly 1,048,576 and rejects exactly 1,048,577", async () => {
  const exact = await sizedExport(1048576);
  const preview = serializeDiagnosticExport(exact);
  assert.equal(Buffer.byteLength(preview, "utf8"), 1048576);
  const overflow = await sizedExport(1048577);
  assert.throws(() => serializeDiagnosticExport(overflow), (error) => error instanceof RangeError && error.message === "export_size_limit_exceeded");
  assert.equal(exact.conclusion, "CANNOT_DETERMINE");
});

test("full 2 MiB inspect validate redacted-export pipeline records five warm-ups and 30 iterations", async () => {
  const { writeFileSync } = await import("node:fs");
  const { default: os } = await import("node:os");
  const stage1 = JSON.parse(readFileSync(path.resolve("test-vectors/stage1/cases.json"), "utf8"));
  const vectorCase = stage1.cases.find((entry) => entry.id === "resource-total-encoded-at-limit");
  assert.ok(vectorCase);
  const inputs = vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: entry.encoding,
    bytes: encoder.encode(entry.text),
    ...(entry.header === undefined ? {} : { header: entry.header }),
  }));
  assert.equal(inputs.reduce((sum, input) => sum + input.bytes.length, 0), 2097152);
  const before = inputs.map((input) => input.bytes.slice());
  const runPipeline = async () => {
    const result = await validateInteraction(inputs);
    const diagnostic = await createRedactedExport(result);
    const serialized = serializeDiagnosticExport(diagnostic);
    assert.equal(serialized, serializeDiagnosticExport(diagnostic));
    assert.ok(Buffer.byteLength(serialized, "utf8") > 0);
    return result;
  };
  const warmups = 5;
  const iterations = 30;
  for (let index = 0; index < warmups; index += 1) await runPipeline();
  const durationsMs = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = process.hrtime.bigint();
    const result = await runPipeline();
    durationsMs.push(Number(process.hrtime.bigint() - started) / 1e6);
    assert.equal(result.stage1.documents.length, 3);
  }
  for (let index = 0; index < inputs.length; index += 1) assert.deepEqual(inputs[index].bytes, before[index]);
  const sorted = [...durationsMs].sort((left, right) => left - right);
  const percentile = (fraction) => sorted[Math.ceil(sorted.length * fraction) - 1];
  const evidence = {
    schema: "apo-stage2-full-pipeline-benchmark:1.0.0",
    pipeline: ["inspect", "validate", "redacted-export"],
    node: process.version,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    cpuModel: os.cpus()[0]?.model ?? "unavailable",
    logicalCpuCount: os.cpus().length,
    availableParallelism: os.availableParallelism(),
    observedTotalMemoryBytes: os.totalmem(),
    processRssBytesAtEnd: process.memoryUsage().rss,
    suppliedBytes: 2097152,
    warmups,
    iterations,
    durationsMs,
    medianMs: percentile(0.5),
    p95Ms: percentile(0.95),
    maxMs: sorted.at(-1),
    minMs: sorted[0],
    oneSecondGoalMet: percentile(0.5) <= 1000,
    fixedContainerReference: process.env.APO_STAGE2_FIXED_CONTAINER === "1",
    environmentClaim: process.env.APO_STAGE2_FIXED_CONTAINER === "1"
      ? "Pinned Linux container reference; cgroup limits are asserted by the separate CI environment gate."
      : "Observed local process only; not a fixed-container reference benchmark.",
  };
  assert.ok(evidence.medianMs > 0);
  assert.equal(evidence.oneSecondGoalMet, true, `median ${evidence.medianMs} ms exceeds 1000 ms`);
  if (process.env.APO_STAGE2_BENCHMARK_REPORT !== undefined) {
    writeFileSync(process.env.APO_STAGE2_BENCHMARK_REPORT, `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(`STAGE2_RESOURCE_EVIDENCE\n${JSON.stringify(evidence, null, 2)}`);
});
