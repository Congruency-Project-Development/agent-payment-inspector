import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { isLosslessNumber } from "lossless-json";
import {
  PROFILE_ID,
  PROFILE_REVISION,
  RULE_VERSION,
  RULES,
  inspectDocument,
  inspectInteraction,
} from "../dist/index.js";

const vectorRoot = path.resolve("test-vectors/stage1");
const casesPath = path.join(vectorRoot, "cases.json");
const manifestPath = path.join(vectorRoot, "manifest.json");
const provenancePath = path.join(vectorRoot, "provenance.md");
const casesBytes = readFileSync(casesPath);
const vectorDocument = JSON.parse(casesBytes.toString("utf8"));
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const encoder = new TextEncoder();

function normalise(value) {
  if (isLosslessNumber(value)) return { $losslessNumber: value.toString() };
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalise);
  const result = Object.create(null);
  for (const key of Object.keys(value).sort()) result[key] = normalise(value[key]);
  return result;
}

function canonicalJson(value) {
  return JSON.stringify(normalise(value));
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function inputContainer(vectorCase) {
  return {
    mode: vectorCase.mode,
    inputs: vectorCase.inputs,
    overrides: vectorCase.overrides ?? null,
  };
}

function decodeInput(entry) {
  if (entry.text !== undefined && entry.hex !== undefined) {
    throw new Error(`${entry.source}: input cannot contain both text and hex`);
  }
  let bytes;
  if (entry.hex !== undefined) {
    assert.match(entry.hex, /^(?:[0-9a-f]{2})*$/);
    bytes = Uint8Array.from(Buffer.from(entry.hex, "hex"));
  } else {
    assert.equal(typeof entry.text, "string");
    bytes = entry.encoding === "base64-json"
      ? Uint8Array.from([...entry.text].map((character) => character.charCodeAt(0)))
      : encoder.encode(entry.text);
  }
  return {
    source: entry.source,
    encoding: entry.encoding,
    bytes,
    ...(entry.header === undefined ? {} : { header: entry.header }),
  };
}

function candidateSha256(candidate) {
  return sha256(canonicalJson(candidate));
}

function projectDocument(document) {
  return normalise({
    profileId: document.profileId,
    profileRevision: document.profileRevision,
    ruleVersion: document.ruleVersion,
    source: document.source,
    parseStatus: document.parseStatus,
    candidateSha256: Object.hasOwn(document, "candidate") ? candidateSha256(document.candidate) : null,
    classification: document.classification,
    findings: document.findings,
    resolvedLimits: document.resolvedLimits,
  });
}

function projectResult(result, mode) {
  if (mode === "document") return projectDocument(result);
  return normalise({
    profileId: result.profileId,
    profileRevision: result.profileRevision,
    ruleVersion: result.ruleVersion,
    documents: result.documents.map(projectDocument),
    findings: result.findings,
    resolvedLimits: result.resolvedLimits,
  });
}

function actualRuleIds(vectorCase) {
  const findings = vectorCase.mode === "document"
    ? vectorCase.expected.findings
    : vectorCase.expected.findings;
  return [...new Set(findings.map((finding) => finding.ruleId))].sort();
}

function replay(vectorCase) {
  const inputs = vectorCase.inputs.map(decodeInput);
  const before = inputs.map((input) => input.bytes.slice());
  const result = vectorCase.mode === "document"
    ? inspectDocument(inputs[0], vectorCase.overrides)
    : inspectInteraction(inputs, vectorCase.overrides);
  for (let index = 0; index < inputs.length; index += 1) {
    assert.deepEqual(inputs[index].bytes, before[index], `${vectorCase.id}: input bytes changed`);
  }
  return result;
}

function assertNoVerdict(value, location = "result", stripCandidate = true) {
  if (value === null || typeof value !== "object") return;
  if (stripCandidate && Array.isArray(value.documents)) {
    const documents = value.documents.map((document) => {
      const { candidate, ...diagnostic } = document;
      return diagnostic;
    });
    const { documents: originalDocuments, ...interaction } = value;
    assertNoVerdict({ ...interaction, documents }, location, false);
    return;
  }
  if (stripCandidate && typeof value.parseStatus === "string" && Object.hasOwn(value, "classification")) {
    const { candidate, ...diagnostic } = value;
    assertNoVerdict(diagnostic, location, false);
    return;
  }
  for (const forbidden of ["verdict", "VALID", "INVALID", "CANNOT_DETERMINE", "result"]) {
    assert.equal(Object.hasOwn(value, forbidden), false, `${location} exposed ${forbidden}`);
  }
  for (const [key, child] of Object.entries(value)) assertNoVerdict(child, `${location}.${key}`, false);
}

test("lawful verdict-like candidate keys remain untrusted data", () => {
  const input = decodeInput({
    source: "resource_request",
    encoding: "utf8-json",
    text: JSON.stringify({
      method: "GET",
      url: "https://example.test/synthetic",
      result: "application data",
      VALID: true,
      INVALID: null,
      CANNOT_DETERMINE: "application data",
      verdict: { nested: "application data" },
    }),
  });
  const result = inspectDocument(input);
  assert.equal(result.classification.state, "supported");
  assert.equal(result.classification.kind, "local.resource_request");
  assert.equal(result.candidate.result, "application data");
  assert.equal(result.candidate.VALID, true);
  assert.deepEqual(result.candidate.verdict, { nested: "application data" });
  assertNoVerdict(result);
});

const byId = new Map(vectorDocument.cases.map((vectorCase) => [vectorCase.id, vectorCase]));
const manifestById = new Map(manifest.cases.map((vectorCase) => [vectorCase.id, vectorCase]));

test("manifest binds the frozen profile, exact files, provenance, and every case digest", () => {
  assert.equal(vectorDocument.vectorRevision, "1.0.0");
  assert.equal(manifest.vectorRevision, "1.0.0");
  assert.equal(manifest.profileId, PROFILE_ID);
  assert.equal(manifest.profileRevision, PROFILE_REVISION);
  assert.equal(manifest.ruleVersion, RULE_VERSION);
  assert.equal(manifest.casesFile, "cases.json");
  assert.equal(manifest.casesFileSha256, sha256(casesBytes));
  assert.equal(manifest.provenanceFile, "provenance.md");
  assert.equal(manifest.provenanceFileSha256, sha256(readFileSync(provenancePath)));
  assert.equal(byId.size, vectorDocument.cases.length);
  assert.equal(manifestById.size, manifest.cases.length);
  assert.deepEqual([...byId.keys()].sort(), [...manifestById.keys()].sort());
  assert.ok(manifest.upstreamSources.some((source) => source.id === "X2-CORE"));
  assert.ok(manifest.upstreamSources.some((source) => source.id === "X2-HTTP"));
  assert.ok(manifest.upstreamSources.some((source) => source.id === "X2-EXACT"));
  assert.ok(manifest.upstreamSources.some((source) => source.id === "X2-EVM"));
  assert.ok(manifest.upstreamSources.some((source) => source.id === "X1-CORE"));
  assert.ok(manifest.upstreamSources.some((source) => source.id === "X1-HTTP"));
  for (const source of manifest.upstreamSources) {
    assert.match(source.commit, /^[0-9a-f]{40}$/);
    if (source.id === "X1-HTTP") assert.equal(source.blob, null, "no X1-HTTP blob ID was recorded");
    else assert.match(source.blob, /^[0-9a-f]{40}$/);
    assert.equal(source.url, `https://github.com/x402-foundation/x402/blob/${source.commit}/${source.path}`);
  }

  for (const vectorCase of vectorDocument.cases) {
    const metadata = manifestById.get(vectorCase.id);
    assert.ok(metadata, `${vectorCase.id}: manifest entry missing`);
    assert.equal(metadata.revision, "1.0.0");
    assert.ok(["independently_authored_synthetic", "approved_public_derivation"].includes(metadata.sourceClass));
    assert.ok(metadata.exactUpstreamSourceIds.length > 0);
    assert.ok(metadata.commitUrls.length > 0);
    assert.ok(metadata.transformationSummary.length > 0);
    assert.ok(metadata.licenceNoticeRequirement.length > 0);
    assert.ok(metadata.author.length > 0);
    assert.equal(metadata.reviewer, null);
    assert.ok(metadata.limitations.length > 0);
    assert.equal(metadata.inputSha256, sha256(canonicalJson(inputContainer(vectorCase))), vectorCase.id);
    assert.equal(metadata.expectedOutputSha256, sha256(canonicalJson(vectorCase.expected)), vectorCase.id);
  }
});

function collectStrings(value, strings = []) {
  if (typeof value === "string") strings.push(value);
  else if (value !== null && typeof value === "object" && !isLosslessNumber(value)) {
    for (const child of Object.values(value)) collectStrings(child, strings);
  }
  return strings;
}

test("active-content provenance discloses the Task 4 derivation and review state", () => {
  const metadata = manifestById.get("active-content-inert-candidate-data");
  assert.ok(metadata);
  assert.equal(metadata.sourceClass, "approved_public_derivation");
  assert.match(metadata.transformationSummary, /Task 4/);
  assert.match(metadata.transformationSummary, /removed `extra`/);
  assert.equal(metadata.reviewer, null);
  assert.equal(byId.get("active-content-inert-candidate-data").transformationSummary, metadata.transformationSummary);
  const provenance = readFileSync(provenancePath, "utf8");
  assert.match(provenance, /Task 4/);
  assert.match(provenance, /removed `extra`/);
});

test("active-content vectors cover every required free-text family with candidate-only sentinels", () => {
  const requiredIds = [
    "active-content-inert-candidate-data",
    "active-content-payment-payload-fields",
    "active-content-verify-fields",
    "active-content-settlement-fields",
    "active-content-local-request-fields",
    "active-content-local-fulfilment-fields",
  ];
  const requiredSentinelClasses = ["formula", "hostile_url", "html", "prompt", "script", "terminal"];
  const activeCases = vectorDocument.cases.filter((vectorCase) => vectorCase.class === "active_content");
  assert.deepEqual(activeCases.map((vectorCase) => vectorCase.id).sort(), requiredIds.sort());
  for (const vectorCase of activeCases) {
    assert.equal(vectorCase.mode, "document");
    assert.deepEqual([...vectorCase.activeContent.sentinelClasses].sort(), requiredSentinelClasses);
    assert.equal(vectorCase.activeContent.sentinels.length, 6);
    const result = replay(vectorCase);
    const candidateStrings = collectStrings(result.candidate);
    const diagnosticStrings = collectStrings({ classification: result.classification, findings: result.findings });
    for (const sentinel of vectorCase.activeContent.sentinels) {
      assert.ok(candidateStrings.includes(sentinel), `${vectorCase.id}: sentinel absent from candidate`);
      assert.equal(diagnosticStrings.includes(sentinel), false, `${vectorCase.id}: sentinel leaked into diagnostics`);
    }
    assert.equal(canonicalJson(projectResult(result, vectorCase.mode)), canonicalJson(vectorCase.expected));
  }
});

test("every §5 vector class is present and rule coverage is bidirectional", () => {
  const requiredClasses = [
    "supported_v2",
    "legacy",
    "unknown_ambiguous",
    "malformed",
    "duplicate_prototype",
    "numeric",
    "resource",
    "active_content",
    "determinism",
    "privacy_supply_chain",
  ];
  assert.deepEqual([...new Set(vectorDocument.cases.map((vectorCase) => vectorCase.class))].sort(), requiredClasses.sort());
  const expectedCoverage = Object.fromEntries(RULES.map((rule) => [rule.ruleId, []]));
  for (const vectorCase of vectorDocument.cases) {
    const expectedRules = actualRuleIds(vectorCase);
    const metadata = manifestById.get(vectorCase.id);
    assert.deepEqual(metadata.coveredRuleIds, expectedRules, vectorCase.id);
    for (const ruleId of expectedRules) expectedCoverage[ruleId]?.push(vectorCase.id);
  }
  for (const caseIds of Object.values(expectedCoverage)) caseIds.sort();
  assert.deepEqual(manifest.ruleCoverage, expectedCoverage);
  assert.deepEqual(Object.keys(expectedCoverage).sort(), RULES.map((rule) => rule.ruleId).sort());
  for (const [ruleId, caseIds] of Object.entries(expectedCoverage)) {
    assert.ok(caseIds.length > 0, `${ruleId} has no triggering vector`);
  }
});

for (const vectorCase of vectorDocument.cases) {
  test(`vector ${vectorCase.id}`, () => {
    const first = replay(vectorCase);
    const second = replay(vectorCase);
    assertNoVerdict(first);
    assert.equal(canonicalJson(projectResult(first, vectorCase.mode)), canonicalJson(vectorCase.expected));
    assert.equal(canonicalJson(projectResult(second, vectorCase.mode)), canonicalJson(vectorCase.expected));
    assert.equal(canonicalJson(projectResult(first, vectorCase.mode)), canonicalJson(projectResult(second, vectorCase.mode)));
  });
}

test("object-key ordering, locale, and timezone do not change normalised vector bytes", () => {
  const vectorCase = byId.get("determinism-shuffled-requirement-keys");
  const baselineCase = byId.get("supported-standalone-requirements");
  assert.ok(vectorCase);
  assert.ok(baselineCase);
  const keys = ["LANG", "LC_ALL", "TZ"];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  try {
    process.env.LANG = "en_US.UTF-8";
    process.env.LC_ALL = "en_US.UTF-8";
    process.env.TZ = "UTC";
    const expected = canonicalJson(projectResult(replay(baselineCase), "document"));
    process.env.LANG = "tr_TR.UTF-8";
    process.env.LC_ALL = "tr_TR.UTF-8";
    process.env.TZ = "Pacific/Kiritimati";
    assert.equal(canonicalJson(projectResult(replay(vectorCase), "document")), expected);
  } finally {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});
