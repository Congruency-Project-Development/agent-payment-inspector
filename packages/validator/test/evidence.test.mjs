import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { createStage2EvidenceResult } from "../dist/index.js";

const cases = JSON.parse(readFileSync(path.resolve("test-vectors/stage2/cases/relationships.json"), "utf8")).cases;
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

test("required documents and usable evaluation time block VALID when absent", () => {
  const missingDocument = evaluate("required-document-missing");
  const required = missingDocument.missingEvidence.find((entry) => entry.ruleId === "APO-EVD-001" || entry.evidenceId.includes("required"));
  assert.ok(required);
  assert.equal(required.blocksValid, true);
  assert.equal(missingDocument.conclusion, "CANNOT_DETERMINE");
  assert.ok(missingDocument.findings.some((entry) => entry.ruleId === "APO-EVD-001"));
  const missingTime = evaluate("evaluation-time-missing");
  assert.equal(missingTime.evaluationTime.kind, "missing");
  assert.ok(missingTime.findings.some((entry) => entry.ruleId === "APO-EVD-003"));
  const invalidTime = evaluate("evaluation-time-unusable");
  assert.equal(invalidTime.evaluationTime.kind, "invalid");
  assert.ok(invalidTime.findings.some((entry) => entry.ruleId === "APO-EVD-004"));
});

test("optional response absence is visible but does not block evidence-consistency VALID", () => {
  const result = evaluate("valid-complete-evidence");
  assert.equal(result.conclusion, "VALID");
  for (const [category, ruleId, limitation] of [
    ["verification_evidence", "APO-EVD-006", "verification_evidence_absent"],
    ["settlement_evidence", "APO-EVD-007", "settlement_evidence_absent"],
    ["fulfilment_evidence", "APO-EVD-008", "fulfilment_evidence_absent"],
  ]) {
    const missing = result.missingEvidence.find((entry) => entry.category === category);
    assert.ok(missing, category);
    assert.equal(missing.blocksValid, false);
    assert.ok(result.findings.some((entry) => entry.ruleId === ruleId && entry.effect === "NONE"));
    assert.ok(result.limitations.includes(limitation));
  }
});

test("malformed required candidates combine unavailable evidence with deterministic schema invalidity", () => {
  const result = evaluate("required-candidate-unavailable");
  assert.equal(result.conclusion, "INVALID");
  assert.ok(result.findings.some((entry) => entry.ruleId === "APO-SCH-002" && entry.effect === "INVALID"));
  assert.ok(result.findings.some((entry) => entry.ruleId === "APO-EVD-002" && entry.effect === "CANNOT_DETERMINE"));
});

test("missing comparison operands block only the affected check", () => {
  const result = evaluate("comparison-operand-missing");
  assert.ok(result.findings.some((entry) => entry.ruleId === "APO-EVD-005" && entry.effect === "CANNOT_DETERMINE"));
  assert.equal(result.checks.find((entry) => entry.checkId === "amount_consistency").status, "UNKNOWN");
  assert.equal(result.checks.find((entry) => entry.checkId === "resource_consistency").status, "PASS");
});
