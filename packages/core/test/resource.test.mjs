import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { inspectInteraction } from "../dist/index.js";

const casesPath = path.resolve("test-vectors/stage1/cases.json");
const vectorDocument = JSON.parse(readFileSync(casesPath, "utf8"));
const encoder = new TextEncoder();

function decodeInput(entry) {
  return {
    source: entry.source,
    encoding: entry.encoding,
    bytes: entry.encoding === "base64-json"
      ? Uint8Array.from([...entry.text].map((character) => character.charCodeAt(0)))
      : encoder.encode(entry.text),
    ...(entry.header === undefined ? {} : { header: entry.header }),
  };
}

function percentile(sorted, fraction) {
  return sorted[Math.ceil(sorted.length * fraction) - 1];
}

function assertMedianGoal(medianMs) {
  return medianMs <= 1_000;
}

test("median one-second acceptance goal has exact pass and fail boundaries", () => {
  assert.equal(assertMedianGoal(1_000.001), false);
  assert.equal(assertMedianGoal(1_000), true);
});

test("2 MiB reference benchmark records 30 iterations after five warm-ups", () => {
  const vectorCase = vectorDocument.cases.find((entry) => entry.id === "resource-total-encoded-at-limit");
  assert.ok(vectorCase, "reference benchmark vector is missing");
  const inputs = vectorCase.inputs.map(decodeInput);
  assert.equal(inputs.reduce((sum, input) => sum + input.bytes.length, 0), 2_097_152);
  const before = inputs.map((input) => input.bytes.slice());
  const warmups = 5;
  const iterations = 30;
  for (let index = 0; index < warmups; index += 1) inspectInteraction(inputs);
  const durationsMs = [];
  for (let index = 0; index < iterations; index += 1) {
    const started = process.hrtime.bigint();
    const result = inspectInteraction(inputs);
    durationsMs.push(Number(process.hrtime.bigint() - started) / 1e6);
    assert.equal(result.documents.length, 3);
    assert.equal(Object.hasOwn(result, "verdict"), false);
  }
  for (let index = 0; index < inputs.length; index += 1) assert.deepEqual(inputs[index].bytes, before[index]);
  const sorted = [...durationsMs].sort((left, right) => left - right);
  const evidence = {
    schema: "apo-stage1-resource-evidence:1.0.0",
    node: process.version,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osType: os.type(),
    cpuModel: os.cpus()[0]?.model ?? "unavailable",
    logicalCpuCount: os.cpus().length,
    availableParallelism: os.availableParallelism(),
    totalMemoryBytes: os.totalmem(),
    freeMemoryBytesAtEnd: os.freemem(),
    processRssBytesAtEnd: process.memoryUsage().rss,
    limits: vectorCase.overrides ?? {
      maxDocuments: 6,
      maxEncodedBytesPerDocument: 1_048_576,
      maxDecodedBytesPerDocument: 1_048_576,
      maxTotalEncodedBytes: 2_097_152,
      maxTotalDecodedBytes: 2_097_152,
      maxDepth: 32,
      maxArrayItems: 10_000,
      maxStringBytes: 65_536,
      maxFindings: 1_000,
    },
    suppliedBytes: 2_097_152,
    warmups,
    iterations,
    durationsMs,
    medianMs: percentile(sorted, 0.5),
    p95Ms: percentile(sorted, 0.95),
    maxMs: sorted.at(-1),
    minMs: sorted[0],
    oneSecondBenchmarkGoal: "median <= 1000 ms; not a deterministic core timeout",
    oneSecondGoalMet: assertMedianGoal(percentile(sorted, 0.5)),
    environmentClaim: "Observed local process environment only; not a fixed Linux 2-vCPU/4-GiB reference claim.",
  };
  assert.ok(evidence.medianMs > 0);
  assert.ok(assertMedianGoal(evidence.medianMs), `median benchmark goal failed: ${evidence.medianMs} ms > 1000 ms`);
  assert.ok(evidence.p95Ms >= evidence.medianMs);
  assert.ok(evidence.maxMs >= evidence.p95Ms);
  const output = JSON.stringify(evidence, null, 2);
  if (process.env.APO_RESOURCE_REPORT !== undefined) {
    writeFileSync(process.env.APO_RESOURCE_REPORT, `${output}\n`);
  }
  console.log(`RESOURCE_EVIDENCE\n${output}`);
});

test("the 2 MiB plus one resource vector stops with the static aggregate finding", () => {
  const vectorCase = vectorDocument.cases.find((entry) => entry.id === "resource-total-encoded-over-limit");
  assert.ok(vectorCase);
  const result = inspectInteraction(vectorCase.inputs.map(decodeInput));
  assert.equal(result.documents.at(-1).parseStatus, "limit_exceeded");
  assert.deepEqual(result.documents.at(-1).findings, [{
    ruleId: "APO-ENV-003",
    messageKey: "total_encoded_bytes_exceeded",
    phase: "envelope",
    source: "facilitator_response",
    pointer: null,
    effect: "stop",
  }]);
});
