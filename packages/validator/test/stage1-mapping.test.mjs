import assert from "node:assert/strict";
import test from "node:test";

import { RULES } from "@congruency-project/agent-payment-inspector-core";
import { mapStage1Findings } from "../dist/index.js";

const expectedEffects = Object.freeze({
  "APO-ENV-001": "CANNOT_DETERMINE",
  "APO-ENV-002": "CANNOT_DETERMINE",
  "APO-ENV-003": "CANNOT_DETERMINE",
  "APO-ENV-004": "CANNOT_DETERMINE",
  "APO-ENV-005": "CANNOT_DETERMINE",
  "APO-ENV-006": "INVALID",
  "APO-ENV-007": "CANNOT_DETERMINE",
  "APO-BND-001": "CANNOT_DETERMINE",
  "APO-BND-002": "CANNOT_DETERMINE",
  "APO-BND-003": "CANNOT_DETERMINE",
  "APO-PRS-001": "INVALID",
  "APO-PRS-002": "INVALID",
  "APO-PRS-003": "INVALID",
  "APO-PRS-004": "INVALID",
  "APO-CLS-001": "CANNOT_DETERMINE",
  "APO-CLS-002": "CANNOT_DETERMINE",
  "APO-CLS-003": "CANNOT_DETERMINE",
  "APO-CLS-004": "CANNOT_DETERMINE",
  "APO-CLS-005": "CANNOT_DETERMINE",
  "APO-CLS-006": "CANNOT_DETERMINE",
  "APO-CLS-007": "CANNOT_DETERMINE",
  "APO-CLS-008": "CANNOT_DETERMINE",
  "APO-CLS-009": "CANNOT_DETERMINE",
  "APO-CLS-010": "NONE",
  "APO-CLS-011": "CANNOT_DETERMINE",
  "APO-CLS-012": "CANNOT_DETERMINE",
  "APO-CLS-013": "CANNOT_DETERMINE",
  "APO-OUT-001": "CANNOT_DETERMINE",
});

test("all 28 Stage 1 rules map to the approved effect without changing their static diagnostics", () => {
  assert.equal(RULES.length, 28);
  assert.deepEqual(Object.keys(expectedEffects).sort(), RULES.map((rule) => rule.ruleId).sort());
  const findings = RULES.map((rule) => ({
    ruleId: rule.ruleId,
    messageKey: rule.messageKey,
    phase: rule.phase,
    source: "payment_requirements",
    pointer: "/accepts/0",
    effect: rule.effect,
  }));
  const mapped = mapStage1Findings(findings);
  assert.equal(mapped.length, 28);
  for (let index = 0; index < mapped.length; index += 1) {
    const original = findings[index];
    const actual = mapped[index];
    assert.equal(actual.findingId, `stage1-payment_requirements-${original.ruleId}-/accepts/0`);
    assert.equal(actual.ruleId, original.ruleId);
    assert.equal(actual.messageKey, original.messageKey);
    assert.equal(actual.effect, expectedEffects[original.ruleId], original.ruleId);
    assert.equal(actual.source, original.source);
    assert.equal(actual.pointer, original.pointer);
    assert.deepEqual(actual.evidence, [{ source: original.source, pointer: original.pointer }]);
    assert.equal(Object.hasOwn(actual, "conclusion"), false);
    assert.equal(Object.hasOwn(actual, "verdict"), false);
  }
});

test("mapping preserves null source pointers as empty evidence and keeps input order", () => {
  const input = [{
    ruleId: "APO-CLS-001",
    messageKey: "unknown_shape",
    phase: "classify",
    source: "payment_authorisation",
    pointer: null,
    effect: "unknown",
  }];
  assert.deepEqual(mapStage1Findings(input), [{
    findingId: "stage1-payment_authorisation-APO-CLS-001-null",
    ruleId: "APO-CLS-001",
    messageKey: "unknown_shape",
    effect: "CANNOT_DETERMINE",
    source: "payment_authorisation",
    pointer: null,
    evidence: [],
  }]);
});

test("Stage 1 INVALID, CANNOT_DETERMINE, and NONE effects remain finding data only", () => {
  const mapped = mapStage1Findings([
    {
      ruleId: "APO-PRS-003",
      messageKey: "malformed_json",
      phase: "parse",
      source: "resource_request",
      pointer: null,
      effect: "stop",
    },
    {
      ruleId: "APO-CLS-001",
      messageKey: "unknown_shape",
      phase: "classify",
      source: "payment_requirements",
      pointer: null,
      effect: "unknown",
    },
    {
      ruleId: "APO-CLS-010",
      messageKey: "extension_uninterpreted",
      phase: "classify",
      source: "payment_authorisation",
      pointer: "/extensions",
      effect: "informational",
    },
  ]);
  assert.deepEqual(mapped.map((finding) => finding.effect), ["INVALID", "CANNOT_DETERMINE", "NONE"]);
  assert.equal(Object.hasOwn(mapped, "conclusion"), false);
  assert.equal(Object.hasOwn(mapped, "VALID"), false);
  assert.equal(Object.hasOwn(mapped, "INVALID"), false);
  assert.equal(Object.hasOwn(mapped, "CANNOT_DETERMINE"), false);
});
