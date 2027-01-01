import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { isLosslessNumber, parse, stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { canonicalJson, createRedactedExport, createStage2EvidenceResult, evaluateEvidence, serializeDiagnosticExport } from "../dist/index.js";

const vectorRoot = path.resolve("test-vectors/stage2");
const manifest = JSON.parse(readFileSync(path.join(vectorRoot, "manifest.json"), "utf8"));
const documents = Object.fromEntries(["relationships", "time-replay", "timeline"].map((domain) => [
  domain,
  parse(readFileSync(path.join(vectorRoot, `cases/${domain}.json`), "utf8")),
]));
const cases = Object.values(documents).flatMap((document) => document.cases);
const byId = new Map(cases.map((vectorCase) => [vectorCase.id, vectorCase]));
const manifestById = new Map([...manifest.cases, ...(manifest.additionalCases ?? [])].map((entry) => [entry.id, entry]));
const ruleCoverage = { ...manifest.ruleCoverage, ...(manifest.additionalRuleCoverage ?? {}) };
const encoder = new TextEncoder();

function normalise(value) {
  if (isLosslessNumber(value)) return { $losslessNumber: value.toString() };
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalise);
  const result = Object.create(null);
  for (const key of Object.keys(value).sort()) result[key] = normalise(value[key]);
  return result;
}
function canonical(value) { return JSON.stringify(normalise(value)); }
function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
function evaluate(vectorCase, overrides = {}) {
  const inspection = inspectInteraction(vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  })));
  const descriptors = vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  }));
  return createStage2EvidenceResult(inspection, descriptors, {
    evaluationTime: vectorCase.options.evaluationTime,
    ...overrides,
  });
}
function project(result) {
  return {
    conclusion: result.conclusion,
    checks: Object.fromEntries(result.checks.map((check) => [check.checkId, check.status])),
    findingRules: [...new Set(result.findings.map((finding) => finding.ruleId))].sort(),
    missingCategories: [...new Set(result.missingEvidence.map((evidence) => evidence.category))].sort(),
    replayKinds: [...new Set(result.replayIndicators.map((indicator) => indicator.kind))].sort(),
    timelineEventIds: result.timeline.map((entry) => entry.eventId),
    limitations: [...result.limitations].sort(),
  };
}

test("Task 2 manifest binds all new case files, cases, digests, and rule coverage", () => {
  assert.equal(cases.length, 53);
  assert.deepEqual(manifest.additionalCaseFiles.map((entry) => entry.path).sort(), [
    "cases/relationships.json",
    "cases/time-replay.json",
    "cases/timeline.json",
  ]);
  for (const file of manifest.additionalCaseFiles) {
    assert.equal(file.sha256, sha256(readFileSync(path.join(vectorRoot, file.path))), file.path);
  }
  for (const vectorCase of cases) {
    const metadata = manifestById.get(vectorCase.id);
    assert.ok(metadata, vectorCase.id);
    assert.equal(metadata.revision, "1.2.0");
    assert.equal(metadata.sourceClass, "independently_authored_synthetic");
    assert.equal(metadata.author, "Agent Payment Inspector project");
    assert.equal(metadata.reviewer, null);
    assert.equal(metadata.inputSha256, sha256(canonical({ inputs: vectorCase.inputs, options: vectorCase.options })), vectorCase.id);
    assert.equal(metadata.expectedOutputSha256, sha256(canonical(vectorCase.expected)), vectorCase.id);
    assert.equal(metadata.candidateSha256, sha256(canonical(vectorCase.inputs)), vectorCase.id);
    const covered = [...new Set(vectorCase.expected.findingRules)].sort();
    assert.deepEqual(metadata.coveredRuleIds, covered, vectorCase.id);
    for (const ruleId of covered) assert.ok(ruleCoverage[ruleId].includes(vectorCase.id), `${vectorCase.id}: ${ruleId}`);
  }
  for (const ruleId of [
    ...Array.from({ length: 18 }, (_, index) => `APO-REL-${String(index + 1).padStart(3, "0")}`),
    ...Array.from({ length: 9 }, (_, index) => `APO-EVD-${String(index + 1).padStart(3, "0")}`),
    "APO-DUP-001", "APO-DUP-002", "APO-REP-001",
  ]) {
    assert.ok(ruleCoverage[ruleId]?.length > 0, `${ruleId} has no Task 2 vector`);
  }
});

for (const vectorCase of cases) {
  test(`Task 2 vector ${vectorCase.id}`, () => {
    const first = evaluate(vectorCase);
    const second = evaluate(vectorCase);
    assert.deepEqual(project(first), vectorCase.expected);
    assert.deepEqual(project(second), vectorCase.expected);
    assert.equal(canonicalJson(first), canonicalJson(second));
  });
}

test("INVALID takes precedence over blocking CANNOT_DETERMINE and optional missing evidence does not block VALID", () => {
  assert.equal(byId.get("required-candidate-unavailable").expected.conclusion, "INVALID");
  assert.equal(evaluate(byId.get("required-candidate-unavailable")).conclusion, "INVALID");
  const valid = evaluate(byId.get("valid-complete-evidence"));
  assert.equal(valid.conclusion, "VALID");
  for (const category of ["verification_evidence", "settlement_evidence", "fulfilment_evidence"]) {
    const missing = valid.missingEvidence.find((entry) => entry.category === category);
    assert.equal(missing.blocksValid, false);
  }
  const pending = evaluate(byId.get("settlement-pending"));
  assert.equal(pending.conclusion, "CANNOT_DETERMINE");
});

test("resource caps reserve deterministic unknown markers and cannot manufacture VALID", () => {
  const duplicate = byId.get("exact-duplicate-requirement");
  const requirementCap = evaluate(duplicate, { limits: { maxRequirementEntries: 1 } });
  assert.equal(requirementCap.conclusion, "CANNOT_DETERMINE");
  assert.ok(requirementCap.findings.some((finding) => finding.ruleId === "APO-LIM-001"));
  const findingCap = evaluate(duplicate, { limits: { maxValidationFindings: 1 } });
  assert.equal(findingCap.conclusion, "CANNOT_DETERMINE");
  assert.ok(findingCap.findings.some((finding) => finding.ruleId === "APO-LIM-002"));
  const timelineCap = evaluate(duplicate, { limits: { maxTimelineEntries: 1 } });
  assert.equal(timelineCap.conclusion, "CANNOT_DETERMINE");
  assert.ok(timelineCap.findings.some((finding) => finding.ruleId === "APO-LIM-003"));
});

test("finding cap 1 preserves every deterministic INVALID vector and its pre-cap check statuses", () => {
  const invalidCases = cases.filter((vectorCase) => vectorCase.expected.conclusion === "INVALID");
  assert.equal(invalidCases.length, 22);
  for (const vectorCase of invalidCases) {
    const capped = evaluate(vectorCase, { limits: { maxValidationFindings: 1 } });
    assert.equal(capped.conclusion, "INVALID", vectorCase.id);
    assert.equal(capped.findings.length, 1, vectorCase.id);
    assert.equal(capped.findings[0].ruleId, "APO-LIM-002", vectorCase.id);
    const statuses = Object.fromEntries(capped.checks.map((check) => [check.checkId, check.status]));
    for (const [checkId, expectedStatus] of Object.entries(vectorCase.expected.checks)) {
      assert.equal(statuses[checkId], expectedStatus, `${vectorCase.id}: ${checkId}`);
    }
  }
});

test("finding cap 1 preserves INVALID over blocking unknown evidence", () => {
  const capped = evaluate(byId.get("required-candidate-unavailable"), { limits: { maxValidationFindings: 1 } });
  const statuses = Object.fromEntries(capped.checks.map((check) => [check.checkId, check.status]));
  assert.equal(capped.conclusion, "INVALID");
  assert.equal(statuses.schema_validation, "FAIL");
  assert.equal(statuses.accepted_requirement, "UNKNOWN");
  assert.ok(capped.findings.some((finding) => finding.ruleId === "APO-LIM-002"));
});

test("finding cap 2 retains deterministic INVALID evidence and cap 1000 is the uncapped control", () => {
  const vectorCase = byId.get("accepted-not-offered");
  const capped = evaluate(vectorCase, { limits: { maxValidationFindings: 2 } });
  assert.equal(capped.conclusion, "INVALID");
  assert.ok(capped.findings.some((finding) => finding.ruleId === "APO-REL-001"));
  assert.ok(capped.findings.some((finding) => finding.ruleId === "APO-LIM-002"));
  const control = evaluate(vectorCase, { limits: { maxValidationFindings: 1000 } });
  assert.equal(control.conclusion, "INVALID");
  assert.ok(control.findings.some((finding) => finding.ruleId === "APO-REL-001"));
  assert.equal(control.findings.some((finding) => finding.ruleId === "APO-LIM-002"), false);
});

test("key order, locale, and timezone do not change normalised Task 2 result bytes", () => {
  const vectorCase = byId.get("exact-duplicate-requirement");
  const keys = ["LANG", "LC_ALL", "TZ"];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.LANG = "en_US.UTF-8";
    process.env.LC_ALL = "en_US.UTF-8";
    process.env.TZ = "UTC";
    const expected = canonicalJson(evaluate(vectorCase));
    process.env.LANG = "tr_TR.UTF-8";
    process.env.LC_ALL = "tr_TR.UTF-8";
    process.env.TZ = "Pacific/Kiritimati";
    assert.equal(canonicalJson(evaluate(vectorCase)), expected);
  } finally {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("no case is VALID unless the signature check passed", () => {
  for (const vectorCase of cases) {
    const result = evaluate(vectorCase);
    const status = result.checks.find((check) => check.checkId === "signature_consistency").status;
    if (result.conclusion === "VALID") assert.equal(status, "PASS", vectorCase.id);
    assert.equal(result.limitations.includes("signature_checked_offline_only"), status === "PASS", vectorCase.id);
    assert.equal(result.limitations.includes("signature_not_verified"), status !== "PASS", vectorCase.id);
  }
});

test("a signature check that did not run blocks VALID without help from a schema finding", () => {
  const { inputs, options } = byId.get("valid-complete-evidence");
  const conclusionFor = (signature) => {
    const changed = inputs.map((entry) => parse(stringify(entry)));
    if (signature !== undefined) changed.find((entry) => entry.source === "payment_authorisation").input.payload.signature = signature;
    const inspection = inspectInteraction(changed.map((entry) => ({
      source: entry.source, encoding: "utf8-json", bytes: encoder.encode(stringify(entry.input)),
    })));
    const limits = { maxRequirementEntries: 128, maxValidationFindings: 1_000, maxTimelineEntries: 64, maxExportBytes: 1_048_576 };
    return evaluateEvidence(inspection, { limitations: [] }, {
      kind: "supplied", rfc3339: options.evaluationTime, unixSeconds: String(Date.parse(options.evaluationTime) / 1000),
    }, limits, []).conclusion;
  };
  assert.equal(conclusionFor(undefined), "VALID");
  assert.equal(conclusionFor("0x12"), "CANNOT_DETERMINE");
});

test("a signature of another length cannot be judged offline, but it never hides a contradiction", async () => {
  const base = byId.get("valid-complete-evidence");
  const withSignature = (signature, edit = () => {}) => {
    const inputs = base.inputs.map((entry) => parse(stringify(entry)));
    const payment = inputs.find((entry) => entry.source === "payment_authorisation").input;
    payment.payload.signature = signature;
    edit(payment);
    return evaluate({ ...base, inputs });
  };
  for (const signature of ["0x", `0x${"a".repeat(128)}`, `0x${"a".repeat(260)}`, `0x${"a".repeat(256)}${"6492".repeat(16)}`]) {
    const result = withSignature(signature);
    assert.equal(result.conclusion, "CANNOT_DETERMINE", `${signature.length}`);
    assert.deepEqual(result.findings.filter((entry) => entry.effect !== "NONE").map((entry) => [entry.ruleId, entry.pointer]), [["APO-SCH-012", "/payload/signature"]]);
    assert.ok(result.limitations.includes("signature_form_unsupported"));
    const exported = JSON.parse(serializeDiagnosticExport(await createRedactedExport(result)));
    assert.ok(exported.findings.some((entry) => entry.ruleId === "APO-SCH-012" && entry.pointer === "/payload/signature"));
    assert.ok(exported.limitations.includes("signature_form_unsupported"));
  }
  assert.equal(withSignature(`0x${"a".repeat(129)}`).conclusion, "INVALID");
  assert.equal(withSignature(`0x${"a".repeat(260)}`, (payment) => { payment.payload.authorization.value = "2"; }).conclusion, "INVALID");
});
