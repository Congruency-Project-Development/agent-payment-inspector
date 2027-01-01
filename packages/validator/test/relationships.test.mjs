import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { parse, stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { createRedactedExport, createStage2EvidenceResult, serializeDiagnosticExport } from "../dist/index.js";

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
function finding(result, ruleId) {
  const found = result.findings.find((entry) => entry.ruleId === ruleId);
  assert.ok(found, `${ruleId} missing`);
  return found;
}

const pointers = {
  "accepted-not-offered": ["APO-REL-001", "/accepted"],
  "resource-mismatch": ["APO-REL-002", "/url"],
  "amount-mismatch": ["APO-REL-003", "/payload/authorization/value"],
  "asset-mismatch": ["APO-REL-004", "/accepted/asset"],
  "network-mismatch": ["APO-REL-005", "/network"],
  "recipient-mismatch": ["APO-REL-006", "/payload/authorization/to"],
  "payer-mismatch": ["APO-REL-007", "/payer"],
  "authorization-window-invalid": ["APO-REL-008", "/payload/authorization/validAfter"],
  "authorization-window-exceeds-timeout": ["APO-REL-009", "/payload/authorization/validBefore"],
  "authorization-not-yet-valid": ["APO-REL-010", "/payload/authorization/validAfter"],
  "authorization-expired": ["APO-REL-011", "/payload/authorization/validBefore"],
  "verify-declared-invalid": ["APO-REL-012", "/isValid"],
  "settlement-declared-failed": ["APO-REL-013", "/success"],
  "settlement-pending": ["APO-REL-014", "/errorReason"],
  "zero-recipient": ["APO-REL-015", "/accepted/payTo"],
  "zero-payer": ["APO-REL-015", "/payload/authorization/from"],
  "zero-asset": ["APO-REL-015", "/accepted/asset"],
  "signature-other-chain": ["APO-REL-016", "/payload/signature"],
  "signature-high-s": ["APO-REL-017", "/payload/signature"],
  "signature-recovery-id-converted": ["APO-REL-018", "/payload/signature"],
};
for (const [id, [ruleId, pointer]] of Object.entries(pointers)) {
  test(`${id} emits ${ruleId} at the owned pointer`, () => {
    const result = evaluate(id);
    assert.equal(finding(result, ruleId).pointer, pointer);
    assert.equal(finding(result, ruleId).source, id === "resource-mismatch" ? "resource_request"
      : id === "network-mismatch" || id === "settlement-pending" || id === "settlement-declared-failed" ? "settlement_response"
      : id === "payer-mismatch" || id === "verify-declared-invalid" ? "facilitator_response"
      : "payment_authorisation");
  });
}

test("accepted matching compares canonical extra and exact integral timeout values rather than lexemes", () => {
  const vectorCase = byId.get("valid-complete-evidence");
  const changed = structuredClone(vectorCase);
  changed.inputs[1].input.accepts[0].extra = { version: "2", name: "Synthetic Token" };
  changed.inputs[1].input.accepts[0].maxTimeoutSeconds = parse("6e1");
  changed.inputs[2].input.accepted.maxTimeoutSeconds = parse("60.0");
  const inspection = inspectInteraction(changed.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  })));
  const result = createStage2EvidenceResult(inspection, changed.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  })), { evaluationTime: changed.options.evaluationTime });
  assert.equal(result.conclusion, "VALID");
  assert.equal(result.findings.some((entry) => entry.ruleId === "APO-REL-001"), false);
});

test("missing authorization blocks only amount, recipient, payer, and window comparisons", () => {
  const changed = structuredClone(byId.get("valid-complete-evidence"));
  delete changed.inputs[2].input.payload.authorization;
  const inspection = inspectInteraction(changed.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  })));
  const result = createStage2EvidenceResult(inspection, changed.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  })), { evaluationTime: changed.options.evaluationTime });
  const statuses = Object.fromEntries(result.checks.map((check) => [check.checkId, check.status]));
  assert.equal(result.conclusion, "INVALID");
  assert.equal(statuses.schema_validation, "FAIL");
  assert.equal(statuses.accepted_requirement, "PASS");
  assert.equal(statuses.asset_consistency, "PASS");
  assert.equal(statuses.network_consistency, "PASS");
  assert.equal(statuses.amount_consistency, "UNKNOWN");
  assert.equal(statuses.recipient_consistency, "UNKNOWN");
  assert.equal(statuses.payer_consistency, "UNKNOWN");
  assert.equal(statuses.authorization_window, "UNKNOWN");
});

function evaluateChanged(change, id = "valid-complete-evidence") {
  const changed = structuredClone(byId.get(id));
  change(changed.inputs[1].input, changed.inputs[2].input);
  return createStage2EvidenceResult(inspectInteraction(changed.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  }))), changed.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  })), { evaluationTime: changed.options.evaluationTime });
}
const zeroAddress = `0x${"0".repeat(40)}`;

test("a zero address blocks only the payment that uses it, not another offer in the same document", () => {
  const result = evaluateChanged((required) => {
    required.accepts.push({ ...required.accepts[0], payTo: zeroAddress, asset: zeroAddress });
  });
  assert.equal(result.conclusion, "VALID");
  assert.equal(result.findings.some((entry) => entry.ruleId === "APO-REL-015"), false);
});

test("a zero recipient is reported in the accepted offer and in the signed authorization", () => {
  assert.deepEqual(
    evaluate("zero-recipient").findings.filter((entry) => entry.ruleId === "APO-REL-015").map((entry) => entry.pointer),
    ["/accepted/payTo", "/payload/authorization/to"],
  );
});

test("standalone requirements keep the notice in the redacted export", async () => {
  const diagnostic = JSON.parse(serializeDiagnosticExport(await createRedactedExport(evaluate("standalone-requirements-valid"))));
  assert.equal(diagnostic.conclusion, "VALID");
  assert.ok(diagnostic.limitations.includes("server_resource_not_supplied"));
  assert.deepEqual(diagnostic.missingEvidence.find((entry) => entry.category === "server_resource"), {
    affectedCheckIds: ["resource_consistency"],
    blocksValid: false,
    category: "server_resource",
    consequence: "server_resource_not_supplied",
    evidenceId: "evidence-payment_requirements-server_resource",
  });
  assert.ok(diagnostic.findings.some((entry) => entry.ruleId === "APO-EVD-009" && entry.effect === "NONE"));
});

test("standalone requirements still report a resource that differs from the request", () => {
  const result = evaluateChanged((_, payment) => {
    payment.resource.url = "https://example.test/other";
  }, "standalone-requirements-valid");
  assert.equal(result.conclusion, "INVALID");
  assert.equal(finding(result, "APO-REL-002").pointer, "/resource/url");
  assert.equal(result.findings.some((entry) => entry.ruleId === "APO-EVD-005"), false);
});

test("an authorization time beyond year 9999 keeps its exact seconds without an invalid timestamp", () => {
  const entry = evaluate("uint256-expiry").timeline.find((item) => item.evidence.pointer.endsWith("/validBefore"));
  assert.equal(entry.unixSeconds, ((1n << 256n) - 1n).toString());
  assert.equal(entry.timestamp, null);
  assert.equal(entry.order.kind, "timestamp");
});

test("a lower-bound year 10000 time has no RFC 3339 form and the second before it does", () => {
  for (const [validBefore, timestamp] of [["253402300799", "9999-12-31T23:59:59Z"], ["253402300800", null]]) {
    const result = evaluateChanged((_, payment) => {
      payment.payload.authorization.validBefore = validBefore;
    });
    assert.equal(result.timeline.find((item) => item.evidence.pointer.endsWith("/validBefore")).timestamp, timestamp);
  }
});

test("declared true responses are supplied claims and never payment or settlement proof", () => {
  const result = evaluate("declared-true-is-only-a-claim");
  assert.equal(result.conclusion, "VALID");
  assert.ok(result.limitations.includes("declared_outcomes_are_supplied_claims"));
  assert.ok(result.limitations.includes("signature_checked_offline_only"));
  assert.ok(result.limitations.includes("evidence_consistency_only"));
});
