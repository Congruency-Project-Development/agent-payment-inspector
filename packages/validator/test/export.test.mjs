import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { stringify } from "lossless-json";
import {
  createRedactedExport,
  serializeDiagnosticExport,
  validateInspectedInteraction,
} from "../dist/index.js";

const encoder = new TextEncoder();
const vectorRoot = path.resolve("test-vectors/stage2");
const exportVectors = JSON.parse(readFileSync(path.join(vectorRoot, "cases/export.json"), "utf8"));
const activeVector = JSON.parse(readFileSync(path.join(vectorRoot, "cases/active-content.json"), "utf8")).cases[0];
const validCase = JSON.parse(readFileSync(path.join(vectorRoot, "cases/relationships.json"), "utf8")).cases
  .find((entry) => entry.id === "valid-complete-evidence");
const minimalVector = exportVectors.cases.find((entry) => entry.id === "minimal-canonical");
const validRedaction = exportVectors.cases.find((entry) => entry.id === "valid-complete-redaction");

function minimalResult(overrides = {}) {
  return {
    ...structuredClone(minimalVector.result),
    ...approvedScalars,
    ...overrides,
  };
}

function inputsFor(vectorCase = validCase) {
  return vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  }));
}

function descriptorsFor(inputs) {
  return inputs.map((input) => ({
    source: input.source,
    encoding: input.encoding,
    suppliedSha256: createHash("sha256").update(input.bytes).digest("hex"),
  }));
}

function validResult(inputs = inputsFor()) {
  return validateInspectedInteraction(inspectInteraction(inputs), descriptorsFor(inputs), {
    evaluationTime: validCase.options.evaluationTime,
  });
}

function reorder(value) {
  if (Array.isArray(value)) return value.map(reorder);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).reverse().map((key) => [key, reorder(value[key])]));
  }
  return value;
}

function assertFrozen(value) {
  assert.equal(Object.isFrozen(value), true);
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) assertFrozen(child);
  }
}

test("allowlisted valid export preserves only approved projections", async () => {
  const result = validResult();
  const before = JSON.stringify(result);
  const diagnostic = await createRedactedExport(result);
  assert.equal(JSON.stringify(result), before);
  assert.equal(diagnostic.conclusion, validRedaction.expected.conclusion);
  assert.equal(diagnostic.inputs.length, validRedaction.expected.inputCount);
  assert.equal(diagnostic.classifications.length, validRedaction.expected.classificationCount);
  assert.equal(diagnostic.timeline.length, validRedaction.expected.timelineCount);
  assert.equal(diagnostic.findings.length, validRedaction.expected.findingCount);
  assert.deepEqual(diagnostic.classifications, result.stage1.documents.map((document) => ({
    source: document.source,
    state: document.classification.state,
    kind: document.classification.kind,
    declaredVersion: document.classification.declaredVersion,
    shapeVersion: document.classification.shapeVersion,
  })));
  for (const key of ["stage1", "resolvedLimits", "inputDigests", "candidate", "raw", "metadata"]) {
    assert.equal(Object.hasOwn(diagnostic, key), false, key);
  }
  for (const entry of diagnostic.timeline) {
    assert.deepEqual(Object.keys(entry).sort(), ["category", "orderKind", "source", "timestampState"]);
  }
  assert.equal(serializeDiagnosticExport(diagnostic), serializeDiagnosticExport(diagnostic));
});

const fixedSuccessorSha256 = "93cb6961d14054beae08aa47944b3d3b060eb2eb48a7374e8e700b33ae5e0d8e";

function canonicalScalarSubstitutions() {
  return [
    ["contractVersion", "validatorContractVersion", "contract", approvedScalars.contractVersion],
    ["profileId", "profileId", "profile", approvedScalars.profileId],
    ["profileRevision", "profileRevision", "1", approvedScalars.profileRevision],
    ["schemaVersion", "schemaVersion", "schema", approvedScalars.schemaVersion],
    ["ruleVersion", "ruleVersion", "rule", approvedScalars.ruleVersion],
    ["vectorRevision", "vectorRevision", "1", approvedScalars.vectorRevision],
    ["scope", "scope", "scope", approvedScalars.scope],
  ];
}

function replaceOnce(source, before, after, label) {
  const offset = source.indexOf(before);
  assert.notEqual(offset, -1, `${label} is missing`);
  assert.equal(source.indexOf(before, offset + before.length), -1, `${label} is not unique`);
  return `${source.slice(0, offset)}${after}${source.slice(offset + before.length)}`;
}

function substituteCanonicalScalars(source) {
  let substituted = source;
  for (const [, outputField, legacyValue, approvedValue] of canonicalScalarSubstitutions()) {
    substituted = replaceOnce(
      substituted,
      `${JSON.stringify(outputField)}:${JSON.stringify(legacyValue)}`,
      `${JSON.stringify(outputField)}:${JSON.stringify(approvedValue)}`,
      outputField,
    );
  }
  return substituted;
}

function canonicalSuccessorResult() {
  const result = structuredClone(minimalVector.result);
  for (const [resultField, , legacyValue, approvedValue] of canonicalScalarSubstitutions()) {
    assert.equal(result[resultField], legacyValue, `${resultField} legacy input`);
    result[resultField] = approvedValue;
  }
  return result;
}

function deriveCanonicalSuccessor(expected = minimalVector.expected) {
  assert.equal(
    createHash("sha256").update(`${expected.unsealedCanonical}\n`).digest("hex"),
    expected.exportSha256,
    "stored legacy digest",
  );
  const legacySerialized = `${replaceOnce(
    expected.unsealedCanonical,
    "\"exportSchemaVersion\":\"apo-diagnostic-export:1.0.0\",",
    `"exportSchemaVersion":"apo-diagnostic-export:1.0.0","exportSha256":"${expected.exportSha256}",`,
    "legacy digest insertion",
  )}\n`;
  assert.equal(expected.serialized, legacySerialized, "stored legacy serialization");
  return {
    unsealedCanonical: substituteCanonicalScalars(expected.unsealedCanonical),
    serialized: replaceOnce(
      substituteCanonicalScalars(expected.serialized),
      expected.exportSha256,
      fixedSuccessorSha256,
      "successor digest",
    ),
    exportSha256: fixedSuccessorSha256,
  };
}

test("raw minimal-canonical placeholder-scalar result rejects without echo", async () => {
  await assert.rejects(createRedactedExport(structuredClone(minimalVector.result)), (error) => {
    assert.equal(error instanceof TypeError, true);
    assert.equal(error.message, "invalid_export_scalar");
    for (const [, , legacyValue] of canonicalScalarSubstitutions()) {
      assert.equal(String(error).includes(legacyValue), false, `error echoed ${legacyValue}`);
    }
    return true;
  });
});

test("known minimal canonical bytes and independently fixed digest are exact", async () => {
  const expected = deriveCanonicalSuccessor();
  const diagnostic = await createRedactedExport(canonicalSuccessorResult());
  const actualSerialized = serializeDiagnosticExport(diagnostic);
  const actualUnsealed = replaceOnce(
    actualSerialized,
    `"exportSha256":"${diagnostic.exportSha256}",`,
    "",
    "actual digest removal",
  ).replace(/\n$/, "");
  assert.equal(actualUnsealed, expected.unsealedCanonical);
  assert.equal(actualSerialized, expected.serialized);
  assert.equal(diagnostic.exportSha256, expected.exportSha256);
  assert.equal(createHash("sha256").update(`${actualUnsealed}\n`).digest("hex"), fixedSuccessorSha256);
  assert.equal(Buffer.byteLength(actualSerialized, "utf8"), Buffer.from(actualSerialized, "utf8").length);
  assert.equal(actualSerialized.endsWith("\n"), true);
  assert.equal(actualSerialized.endsWith("\n\n"), false);
});

test("changed legacy expected fields fail the derived canonical binding", () => {
  for (const [field, mutate] of [
    ["unsealedCanonical", (expected) => {
      expected.unsealedCanonical = expected.unsealedCanonical.replace(
        '"profileId":"profile"',
        '"profileId":"mutated"',
      );
    }],
    ["exportSha256", (expected) => {
      expected.exportSha256 = "0".repeat(64);
    }],
    ["serialized", (expected) => {
      expected.serialized = expected.serialized.replace(
        '"profileId":"profile"',
        '"profileId":"mutated"',
      );
    }],
  ]) {
    const expected = structuredClone(minimalVector.expected);
    mutate(expected);
    assert.notEqual(expected[field], minimalVector.expected[field], `${field} mutation applied`);
    assert.throws(() => deriveCanonicalSuccessor(expected), undefined, `${field} mutation changes the binding`);
  }
});

test("export and nested arrays are immutable and source is unchanged", async () => {
  const result = validResult();
  const before = JSON.stringify(result);
  const diagnostic = await createRedactedExport(result);
  assertFrozen(diagnostic);
  assert.throws(() => { diagnostic.limitations.push("mutation"); }, TypeError);
  assert.throws(() => { diagnostic.classifications[0].kind = "unknown"; }, TypeError);
  assert.equal(JSON.stringify(result), before);
});

test("only explicit Stage 1 document source and classification scalar getters are read", async () => {
  const touched = [];
  const classification = new Proxy({
    state: "supported",
    kind: "local.resource_request",
    declaredVersion: null,
    shapeVersion: null,
  }, {
    get(target, key, receiver) {
      touched.push(`classification.${String(key)}`);
      if (!["state", "kind", "declaredVersion", "shapeVersion"].includes(String(key))) throw new Error("raw classification read");
      return Reflect.get(target, key, receiver);
    },
  });
  const document = new Proxy({ source: "resource_request", classification }, {
    get(target, key, receiver) {
      touched.push(`document.${String(key)}`);
      if (!["source", "classification"].includes(String(key))) throw new Error("raw document read");
      return Reflect.get(target, key, receiver);
    },
  });
  const stage1 = new Proxy({ documents: [document] }, {
    get(target, key, receiver) {
      if (key !== "documents") throw new Error(`stage1 read: ${String(key)}`);
      return Reflect.get(target, key, receiver);
    },
  });
  const result = new Proxy(minimalResult({ stage1 }), {
    get(target, key, receiver) {
      if (["candidate", "raw", "metadata", "error", "payload"].includes(String(key))) throw new Error("raw result read");
      return Reflect.get(target, key, receiver);
    },
  });
  const diagnostic = await createRedactedExport(result);
  assert.deepEqual(diagnostic.classifications, [{
    source: "resource_request",
    state: "supported",
    kind: "local.resource_request",
    declaredVersion: null,
    shapeVersion: null,
  }]);
  assert.deepEqual(touched.sort(), [
    "classification.declaredVersion",
    "classification.kind",
    "classification.shapeVersion",
    "classification.state",
    "document.classification",
    "document.source",
  ]);
});

test("valid known pointers survive and hostile or encoded pointers are nulled", async () => {
  const pointers = [...activeVector.validPointers, ...activeVector.hostilePointers];
  const result = minimalResult({
    findings: pointers.map((pointer, index) => ({
      findingId: `finding-${index}`,
      ruleId: "APO-SCH-001",
      messageKey: "required_property_missing",
      effect: "INVALID",
      source: "payment_requirements",
      pointer,
      evidence: [{ source: "payment_requirements", pointer }],
    })),
  });
  const diagnostic = await createRedactedExport(result);
  assert.deepEqual(diagnostic.findings.map((finding) => finding.pointer), [
    ...activeVector.validPointers,
    ...activeVector.hostilePointers.map(() => null),
  ]);
  assert.ok(diagnostic.limitations.includes(activeVector.expected.pointerLimitation));
  for (const pointer of activeVector.hostilePointers) {
    assert.equal(serializeDiagnosticExport(diagnostic).includes(pointer), false, pointer);
  }
});

function hostileResult() {
  const c = Object.fromEntries(activeVector.canaries.map((canary, index) => [`canary${index}`, canary]));
  return minimalResult({
    conclusion: "INVALID",
    inputDigests: [{ source: "resource_request", encoding: "utf8-json", header: "CANARY_HEADER", suppliedSha256: "0".repeat(64), raw: c }],
    stage1: { documents: [{
      source: "resource_request",
      candidate: c,
      rawPayload: c,
      classification: {
        state: "supported",
        kind: "local.resource_request",
        declaredVersion: null,
        shapeVersion: null,
        mechanisms: [{ pointer: "CANARY_METADATA" }],
        evidence: [{ source: "resource_request", pointer: "CANARY_METADATA" }],
      },
    }], findings: [{ ruleId: "CANARY_RAW_ERROR" }] },
    checks: [{ checkId: "schema_validation", category: "schema", status: "FAIL", findingIds: ["CANARY_FINDING_ID", "CANARY_CHECK_ID"] }],
    findings: [{
      findingId: "CANARY_FINDING_ID",
      ruleId: "APO-SCH-001",
      messageKey: "required_property_missing",
      effect: "INVALID",
      source: "payment_requirements",
      pointer: "/CANARY_METADATA",
      evidence: [{ source: "payment_requirements", pointer: "CANARY_METADATA" }],
      raw: c,
    }],
    missingEvidence: [{
      evidenceId: "CANARY_EVIDENCE_ID",
      category: "verification_evidence",
      affectedCheckIds: ["declared_responses", "CANARY_CHECK_ID"],
      blocksValid: false,
      consequence: "verification_evidence_absent",
      raw: c,
    }],
    replayIndicators: [{
      kind: "historical_replay_not_evaluated",
      scope: "historical_unavailable",
      status: "UNKNOWN",
      evidence: [{ source: "resource_request", pointer: "CANARY_REPLAY" }],
    }],
    timeline: [{
      eventId: "CANARY_TIMELINE",
      source: "resource_request",
      category: "local_observation",
      evidence: { source: "resource_request", pointer: "CANARY_TIMELINE" },
      timestamp: "2026-12-30T23:59:59Z",
      unixSeconds: "1798732799",
      order: { kind: "timestamp", tieBreaker: "CANARY_TIMELINE" },
    }],
    limitations: ["CANARY_LIMITATION"],
    resolvedLimits: { ...minimalVector.result.resolvedLimits, maxExportBytes: 1048576 },
  });
}

test("active HTML, script, formula, terminal, prompt and sensitive-field canaries never leak", async () => {
  const result = hostileResult();
  const source = JSON.stringify(result);
  for (const canary of activeVector.canaries) assert.ok(source.includes(JSON.stringify(canary)), `source missing ${canary}`);
  const diagnostic = await createRedactedExport(result);
  const bytes = Buffer.from(serializeDiagnosticExport(diagnostic), "utf8");
  for (const canary of activeVector.canaries) {
    assert.equal(bytes.includes(Buffer.from(canary)), false, canary);
    assert.equal(bytes.includes(Buffer.from(JSON.stringify(canary).slice(1, -1))), false, `escaped ${canary}`);
  }
  assert.deepEqual(diagnostic.checks[0].findingIds, []);
  assert.equal(Object.hasOwn(diagnostic.inputs[0], "header"), false);
  assert.deepEqual(diagnostic.replayIndicators, [{ kind: "historical_replay_not_evaluated", scope: "historical_unavailable", status: "UNKNOWN" }]);
  assert.deepEqual(diagnostic.timeline, [{ source: "resource_request", category: "local_observation", orderKind: "timestamp", timestampState: "known" }]);
  assert.equal(diagnostic.limitations.includes("CANARY_LIMITATION"), false);
});

test("evaluation-time missing, invalid and supplied states retain only approved fields", async () => {
  for (const evaluationTime of [
    { kind: "missing" },
    { kind: "invalid" },
    { kind: "supplied", rfc3339: "1970-01-01T00:01:00Z", unixSeconds: "60" },
  ]) {
    const diagnostic = await createRedactedExport(minimalResult({ evaluationTime }));
    assert.deepEqual(diagnostic.evaluationTime, evaluationTime);
  }
});

test("serializer accepts only sealed exports, not results, clones, or proxies", async () => {
  const result = minimalResult();
  const diagnostic = await createRedactedExport(result);
  for (const value of [result, { ...diagnostic }, structuredClone(diagnostic), new Proxy(diagnostic, {})]) {
    assert.throws(() => serializeDiagnosticExport(value), TypeError);
  }
  const declarations = readFileSync(new URL("../dist/index.d.ts", import.meta.url), "utf8");
  assert.match(declarations, /createRedactedExport/);
  assert.match(declarations, /serializeDiagnosticExport/);
});

test("key order, locale and timezone preserve pure-seam preview bytes and array order", async () => {
  const firstInputs = inputsFor();
  const reorderedInputs = validCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(reorder(JSON.parse(JSON.stringify(entry.input))))),
  }));
  const fixedDescriptors = descriptorsFor(firstInputs).map((entry) => ({ ...entry, suppliedSha256: "0".repeat(64) }));
  const keys = ["LANG", "LC_ALL", "TZ"];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.LANG = "en_US.UTF-8";
    process.env.LC_ALL = "en_US.UTF-8";
    process.env.TZ = "UTC";
    const first = await createRedactedExport(validateInspectedInteraction(inspectInteraction(firstInputs), fixedDescriptors, { evaluationTime: validCase.options.evaluationTime }));
    process.env.LANG = "tr_TR.UTF-8";
    process.env.LC_ALL = "tr_TR.UTF-8";
    process.env.TZ = "Pacific/Kiritimati";
    const second = await createRedactedExport(validateInspectedInteraction(inspectInteraction(reorderedInputs), fixedDescriptors, { evaluationTime: validCase.options.evaluationTime }));
    assert.equal(serializeDiagnosticExport(second), serializeDiagnosticExport(first));
  } finally {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
  const ordered = await createRedactedExport(minimalResult({ limitations: ["signature_not_verified", "evidence_consistency_only"] }));
  assert.deepEqual(ordered.limitations, ["signature_not_verified", "evidence_consistency_only"]);
});

test("Task 3 manifest binds all eight cases, file hashes, expected digests, and cap coverage", () => {
  const manifest = JSON.parse(readFileSync(path.join(vectorRoot, "manifest.json"), "utf8"));
  const sha256 = (value) => createHash("sha256").update(value).digest("hex");
  const canonical = (value) => JSON.stringify(Array.isArray(value) ? value.map((entry) => JSON.parse(canonical(entry)))
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, JSON.parse(canonical(value[key]))]))
      : value);
  const paths = ["cases/export.json", "cases/active-content.json", "cases/resource.json"];
  assert.deepEqual(manifest.task3CaseFiles.map((entry) => entry.path), paths);
  for (const entry of manifest.task3CaseFiles) {
    assert.equal(entry.sha256, sha256(readFileSync(path.join(vectorRoot, entry.path))), entry.path);
  }
  assert.equal(manifest.provenanceFileSha256, sha256(readFileSync(path.join(vectorRoot, "provenance.md"))));
  const metadata = new Map(manifest.task3Cases.map((entry) => [entry.id, entry]));
  assert.equal(metadata.size, 8);
  for (const file of paths) {
    for (const vectorCase of JSON.parse(readFileSync(path.join(vectorRoot, file), "utf8")).cases) {
      const entry = metadata.get(vectorCase.id);
      assert.ok(entry, vectorCase.id);
      const { expected, ...input } = vectorCase;
      assert.equal(entry.inputSha256, sha256(canonical(input)), vectorCase.id);
      assert.equal(entry.expectedOutputSha256, sha256(canonical(expected)), vectorCase.id);
      assert.equal(entry.candidateSha256, sha256(canonical(vectorCase.result ?? {
        baseCaseId: vectorCase.baseCaseId ?? null,
        canaries: vectorCase.canaries ?? null,
      })), vectorCase.id);
      assert.equal(entry.revision, "1.2.0");
      assert.equal(entry.sourceClass, "independently_authored_synthetic");
      assert.equal(entry.author, "Agent Payment Inspector project");
      assert.equal(entry.reviewer, null);
      for (const ruleId of entry.coveredRuleIds) assert.ok(manifest.task3RuleCoverage[ruleId].includes(vectorCase.id));
    }
  }
  assert.deepEqual(manifest.task3RuleCoverage, {
    "APO-LIM-001": ["identical-requirement-entries", "requirement-entry-boundaries"],
    "APO-LIM-002": ["validation-finding-boundaries"],
    "APO-LIM-003": ["timeline-boundaries"],
    "APO-LIM-004": ["export-byte-boundaries"],
  });
});

test("missing-evidence identifiers cannot smuggle lowercase metadata", async () => {
  const secret = "canary_metadata";
  const diagnostic = await createRedactedExport(minimalResult({
    missingEvidence: [{
      evidenceId: `evidence-facilitator_response-verification_evidence-${secret}`,
      category: "verification_evidence",
      affectedCheckIds: ["declared_responses"],
      blocksValid: false,
      consequence: "verification_evidence_absent",
    }],
  }));
  assert.deepEqual(diagnostic.missingEvidence, []);
  assert.equal(serializeDiagnosticExport(diagnostic).includes(secret), false);
});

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
  return minimalResult({ ...approvedScalars, ...overrides });
}

function evidenceFindingResult(findingId) {
  return approvedResult({
    checks: [{
      checkId: "declared_responses",
      category: "declared_response",
      status: "UNKNOWN",
      findingIds: [findingId],
    }],
    findings: [{
      findingId,
      ruleId: "APO-EVD-006",
      messageKey: "verification_evidence_absent",
      effect: "CANNOT_DETERMINE",
      source: null,
      pointer: null,
      evidence: [],
    }],
  });
}

for (const [name, canary] of [
  ["lowercase secret", "canary_metadata"],
  ["URL and query text", "https_canary_invalid_resource_secret_canary_query"],
  ["lowercase hexadecimal identifier", "deadbeef1234567890abcdef"],
]) {
  test(`evidence-finding IDs reject ${name} referenced by checks`, async () => {
    const diagnostic = await createRedactedExport(evidenceFindingResult(`evidence-interaction-${canary}`));
    const serialized = serializeDiagnosticExport(diagnostic);
    const failures = [];
    if (diagnostic.checks[0].findingIds.length !== 0) failures.push("check retained the forged evidence finding ID");
    if (serialized.includes(canary)) failures.push("serialized export contains the canary");
    assert.deepEqual(failures, []);
  });
}

test("legitimate evidence finding references survive exact missing-evidence reconstruction", async () => {
  const evidenceId = "evidence-interaction-verification_evidence";
  const diagnostic = await createRedactedExport(approvedResult({
    ...evidenceFindingResult(evidenceId),
    missingEvidence: [{
      evidenceId,
      category: "verification_evidence",
      affectedCheckIds: ["declared_responses"],
      blocksValid: false,
      consequence: "verification_evidence_absent",
    }],
  }));
  assert.deepEqual(diagnostic.checks[0].findingIds, [evidenceId]);
  assert.deepEqual(diagnostic.missingEvidence.map((entry) => entry.evidenceId), [evidenceId]);
});

for (const field of Object.keys(approvedScalars)) {
  test(`direct ${field} canary is rejected before sealing`, async () => {
    const canary = `CANARY_${field.toUpperCase()}`;
    const result = approvedResult({ [field]: canary });
    await assert.rejects(createRedactedExport(result), (error) => {
      assert.equal(error instanceof TypeError, true);
      assert.equal(String(error).includes(canary), false);
      return true;
    });
  });
}

test("approved version and scope scalars retain their exact values", async () => {
  const diagnostic = await createRedactedExport(approvedResult());
  assert.equal(diagnostic.validatorContractVersion, approvedScalars.contractVersion);
  for (const field of Object.keys(approvedScalars).filter((key) => key !== "contractVersion")) {
    assert.equal(diagnostic[field], approvedScalars[field]);
  }
});

for (const [field, evaluationTime, canary] of [
  ["rfc3339", { kind: "supplied", rfc3339: "CANARY_EVALUATION_TIME", unixSeconds: "60" }, "CANARY_EVALUATION_TIME"],
  ["unixSeconds", { kind: "supplied", rfc3339: "1970-01-01T00:01:00Z", unixSeconds: "CANARY_UNIX_SECONDS" }, "CANARY_UNIX_SECONDS"],
]) {
  test(`direct evaluation-time ${field} canary is rejected before sealing`, async () => {
    await assert.rejects(createRedactedExport(approvedResult({ evaluationTime })), (error) => {
      assert.equal(error instanceof TypeError, true);
      assert.equal(String(error).includes(canary), false);
      return true;
    });
  });
}

for (const [name, evaluationTime] of [
  ["timestamp and Unix-second disagreement", { kind: "supplied", rfc3339: "1970-01-01T00:01:01Z", unixSeconds: "60" }],
  ["noncanonical Unix seconds", { kind: "supplied", rfc3339: "1970-01-01T00:01:00Z", unixSeconds: "060" }],
]) {
  test(`supplied evaluation time rejects ${name}`, async () => {
    await assert.rejects(createRedactedExport(approvedResult({ evaluationTime })), TypeError);
  });
}

test("canonical offset evaluation time with agreeing Unix seconds survives", async () => {
  const evaluationTime = { kind: "supplied", rfc3339: "1970-01-01T01:01:00+01:00", unixSeconds: "60" };
  const diagnostic = await createRedactedExport(approvedResult({ evaluationTime }));
  assert.deepEqual(diagnostic.evaluationTime, evaluationTime);
});

test("actual standalone-requirement schema findings preserve all six root pointers", async () => {
  const bytes = encoder.encode("{}");
  const input = { source: "payment_requirements", encoding: "utf8-json", bytes };
  const result = validateInspectedInteraction(inspectInteraction([input]), [{
    source: input.source,
    encoding: input.encoding,
    suppliedSha256: createHash("sha256").update(bytes).digest("hex"),
  }]);
  const expected = ["/scheme", "/asset", "/payTo", "/maxTimeoutSeconds", "/extra/name", "/extra/version"];
  const actualSchemaPointers = result.findings
    .filter((finding) => finding.findingId.startsWith("schema-"))
    .map((finding) => finding.pointer);
  for (const pointer of expected) assert.ok(actualSchemaPointers.includes(pointer), `missing schema finding ${pointer}`);
  const diagnostic = await createRedactedExport(approvedResult(result));
  const exportedPointers = diagnostic.findings.map((finding) => finding.pointer);
  assert.deepEqual(expected.filter((pointer) => !exportedPointers.includes(pointer)), []);
  assert.equal(diagnostic.limitations.includes("pointer_redacted"), false);
});
