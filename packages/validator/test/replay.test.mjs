import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { createStage2EvidenceResult } from "../dist/index.js";

const cases = JSON.parse(readFileSync(path.resolve("test-vectors/stage2/cases/time-replay.json"), "utf8")).cases;
const byId = new Map(cases.map((entry) => [entry.id, entry]));
const encoder = new TextEncoder();
function evaluate(id) {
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
  })), { evaluationTime: vectorCase.options.evaluationTime });
}

test("duplicate offers are exact supplied-interaction indicators and do not block VALID", () => {
  const result = evaluate("exact-duplicate-requirement");
  assert.equal(result.conclusion, "VALID");
  const duplicate = result.replayIndicators.find((entry) => entry.kind === "exact_duplicate_requirement");
  assert.ok(duplicate);
  assert.equal(duplicate.scope, "supplied_interaction_only");
  assert.equal(duplicate.status, "PRESENT");
  assert.equal(duplicate.evidence.length, 2);
  assert.ok(result.findings.some((entry) => entry.ruleId === "APO-DUP-001" && entry.effect === "NONE"));
});

test("identical candidates across different source labels produce exact duplicate candidate evidence", () => {
  const result = evaluate("exact-duplicate-candidate");
  assert.equal(result.conclusion, "VALID");
  const duplicate = result.replayIndicators.find((entry) => entry.kind === "exact_duplicate_candidate");
  assert.ok(duplicate);
  assert.equal(duplicate.scope, "supplied_interaction_only");
  assert.equal(duplicate.evidence.length, 2);
  assert.ok(result.findings.some((entry) => entry.ruleId === "APO-DUP-002" && entry.effect === "NONE"));
});

test("numeric values and sentinel-shaped ordinary objects are not exact duplicate candidates", () => {
  const result = evaluate("canonical-collision-not-duplicate");
  assert.equal(result.conclusion, "VALID");
  assert.equal(result.replayIndicators.some((entry) => entry.kind === "exact_duplicate_candidate"), false);
  assert.equal(result.findings.some((entry) => entry.ruleId === "APO-DUP-002"), false);
});

test("historical replay is always UNKNOWN and never creates a nonce-history verdict", () => {
  const result = evaluate("historical-replay-not-evaluated");
  const historical = result.replayIndicators.find((entry) => entry.kind === "historical_replay_not_evaluated");
  assert.ok(historical);
  assert.equal(historical.scope, "historical_unavailable");
  assert.equal(historical.status, "UNKNOWN");
  assert.deepEqual(historical.evidence, []);
  assert.ok(result.findings.some((entry) => entry.ruleId === "APO-REP-001" && entry.effect === "NONE"));
  assert.equal(result.checks.find((entry) => entry.checkId === "replay_scope").status, "UNKNOWN");
  assert.ok(result.limitations.includes("historical_replay_not_evaluated"));
});
