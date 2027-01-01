import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { createStage2EvidenceResult } from "../dist/index.js";

const relationshipCases = JSON.parse(readFileSync(path.resolve("test-vectors/stage2/cases/relationships.json"), "utf8")).cases;
const timeCases = JSON.parse(readFileSync(path.resolve("test-vectors/stage2/cases/time-replay.json"), "utf8")).cases;
const byId = new Map([...relationshipCases, ...timeCases].map((entry) => [entry.id, entry]));
const encoder = new TextEncoder();
function evaluate(id, evaluationTime) {
  const vectorCase = byId.get(id);
  const inspection = inspectInteraction(vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  })));
  return createStage2EvidenceResult(inspection, vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  })), { evaluationTime: evaluationTime ?? vectorCase.options.evaluationTime });
}

test("validAfter and validBefore are exclusive at exact integer second boundaries", () => {
  assert.equal(evaluate("validafter-exclusive").conclusion, "INVALID");
  assert.equal(evaluate("validbefore-exclusive").conclusion, "INVALID");
});

test("the first and last seconds strictly inside the window are valid", () => {
  assert.equal(evaluate("validafter-exclusive", "1970-01-01T00:00:01Z").conclusion, "VALID");
  assert.equal(evaluate("validbefore-exclusive", "1970-01-01T00:00:59Z").conclusion, "VALID");
});

test("a window longer than maxTimeoutSeconds is reported without affecting the conclusion", () => {
  const result = evaluate("authorization-window-exceeds-timeout");
  assert.equal(result.conclusion, "VALID");
  assert.equal(result.checks.find((entry) => entry.checkId === "authorization_window").status, "PASS");
  assert.equal(result.findings.find((entry) => entry.ruleId === "APO-REL-009").effect, "NONE");
});

test("numeric offsets produce the same authorization result without consulting local timezone", () => {
  assert.equal(evaluate("offset-evaluation-time-equivalent").conclusion, "VALID");
  assert.equal(evaluate("impossible-evaluation-date").conclusion, "CANNOT_DETERMINE");
});

test("window ordering, maximum timeout, and evaluation direction use distinct relationship rules", () => {
  assert.ok(evaluate("authorization-window-invalid").findings.some((entry) => entry.ruleId === "APO-REL-008"));
  assert.ok(evaluate("authorization-window-exceeds-timeout").findings.some((entry) => entry.ruleId === "APO-REL-009"));
  assert.ok(evaluate("authorization-not-yet-valid").findings.some((entry) => entry.ruleId === "APO-REL-010"));
  assert.ok(evaluate("authorization-expired").findings.some((entry) => entry.ruleId === "APO-REL-011"));
});
