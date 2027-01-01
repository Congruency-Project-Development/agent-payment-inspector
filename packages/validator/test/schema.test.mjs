import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { isLosslessNumber, parse, stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import {
  DEFAULT_STAGE2_RESOURCE_LIMITS,
  EXPORT_SCHEMA_VERSION,
  REDACTION_POLICY_VERSION,
  SCHEMA_RULES,
  SCHEMA_VERSION,
  STAGE2_VECTOR_REVISION,
  VALIDATION_RULE_VERSION,
  VALIDATION_SCOPE,
  VALIDATOR_CONTRACT_VERSION,
  canonicalJson,
  createStage2ResultSkeleton,
  isEvmAddress,
  isEvmNetwork,
  isEvmNonce,
  isEvmSignature,
  isHexBytes,
  isHttpUrl,
  isTransactionHash,
  mapStage1Findings,
  parseUint256,
  parseRfc3339,
  parseTimeoutSeconds,
  resolveStage2ResourceLimits,
  validateSchemas,
} from "../dist/index.js";

const vectorRoot = path.resolve("test-vectors/stage2");
const casesPath = path.join(vectorRoot, "cases/schema.json");
const manifestPath = path.join(vectorRoot, "manifest.json");
const provenancePath = path.join(vectorRoot, "provenance.md");
const casesBytes = readFileSync(casesPath);
const vectorDocument = parse(casesBytes.toString("utf8"));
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

function testCanonicalJson(value) {
  return JSON.stringify(normalise(value));
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function inputContainer(vectorCase) {
  return { source: vectorCase.source, input: vectorCase.input };
}

function inspect(vectorCase) {
  return inspectInteraction([{
    source: vectorCase.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(vectorCase.input)),
  }]);
}

function projectOutcome(outcome) {
  return normalise({
    documents: outcome.documents.map((document) => ({
      source: document.source,
      kind: document.kind,
      candidateSha256: Object.hasOwn(document, "candidate")
        ? sha256(testCanonicalJson(document.candidate))
        : null,
    })),
    findings: outcome.findings,
    limitations: outcome.limitations,
  });
}

const byId = new Map(vectorDocument.cases.map((vectorCase) => [vectorCase.id, vectorCase]));
const manifestById = new Map(manifest.cases.map((vectorCase) => [vectorCase.id, vectorCase]));

test("versioned Stage 2 constants and tightening-only resource limits match the approved contract", () => {
  assert.equal(VALIDATOR_CONTRACT_VERSION, "apo-stage2-validator:1.0.0");
  assert.equal(SCHEMA_VERSION, "apo-x402-v2-local-schema:1.1.0");
  assert.equal(VALIDATION_RULE_VERSION, "apo-stage2-rules:1.2.0");
  assert.equal(VALIDATION_SCOPE, "apo.x402.v2.http.exact.evm.eip3009.evidence-consistency:1.0.0");
  assert.equal(STAGE2_VECTOR_REVISION, "1.2.0");
  assert.equal(EXPORT_SCHEMA_VERSION, "apo-diagnostic-export:1.0.0");
  assert.equal(REDACTION_POLICY_VERSION, "apo-redaction-allowlist:1.0.0");
  assert.deepEqual(DEFAULT_STAGE2_RESOURCE_LIMITS, {
    maxRequirementEntries: 128,
    maxValidationFindings: 1000,
    maxTimelineEntries: 64,
    maxExportBytes: 1048576,
  });
  assert.deepEqual(resolveStage2ResourceLimits({ maxRequirementEntries: 1, maxExportBytes: 1024 }), {
    maxRequirementEntries: 1,
    maxValidationFindings: 1000,
    maxTimelineEntries: 64,
    maxExportBytes: 1024,
  });
  for (const key of Object.keys(DEFAULT_STAGE2_RESOURCE_LIMITS)) {
    for (const value of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "1", null]) {
      assert.throws(() => resolveStage2ResourceLimits({ [key]: value }), RangeError, `${key}=${value}`);
    }
    assert.throws(
      () => resolveStage2ResourceLimits({ [key]: DEFAULT_STAGE2_RESOURCE_LIMITS[key] + 1 }),
      RangeError,
      `${key} must only tighten`,
    );
  }
});

test("canonical JSON preserves LosslessNumber lexemes and sorts object keys by code unit", () => {
  const value = parse('{"z":1.00,"a":{"$losslessNumber":"data"},"nested":[2e0,-0]}');
  assert.equal(
    canonicalJson(value),
    '{"a":{"$losslessNumber":"data"},"nested":[{"$losslessNumber":"2e0"},{"$losslessNumber":"-0"}],"z":{"$losslessNumber":"1.00"}}',
  );
});

test("uint256 parsing accepts zero and canonical decimals within the exact boundary", () => {
  const maximum = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
  assert.equal(parseUint256("0"), 0n);
  assert.equal(parseUint256("1"), 1n);
  assert.equal(parseUint256(maximum), (1n << 256n) - 1n);
  for (const value of [
    "00", "01", "-0", "+1", "-1", " 1", "1 ", "1.0", "1e0", "",
    "115792089237316195423570985008687907853269984665640564039457584007913129639936",
  ]) {
    assert.equal(parseUint256(value), null, value);
  }
});

test("timeout lexemes retain their exact text and accept only positive safe mathematical integers", () => {
  assert.deepEqual(parseTimeoutSeconds(parse("60")), { lexeme: "60", value: 60n });
  assert.deepEqual(parseTimeoutSeconds(parse("6e1")), { lexeme: "6e1", value: 60n });
  assert.deepEqual(parseTimeoutSeconds(parse("60.0")), { lexeme: "60.0", value: 60n });
  assert.deepEqual(parseTimeoutSeconds(parse("9007199254740991.0")), {
    lexeme: "9007199254740991.0",
    value: 9007199254740991n,
  });
  for (const lexeme of ["0", "-1", "1.5", "1e-1", "9007199254740992", "1e100", "1.0000000000000001"]) {
    assert.equal(parseTimeoutSeconds(parse(lexeme)), null, lexeme);
  }
  assert.equal(parseTimeoutSeconds("60"), null);
});

test("RFC 3339 conversion uses exact calendar and offset arithmetic without a wall clock", () => {
  assert.deepEqual(parseRfc3339("1970-01-01T00:00:00Z"), {
    rfc3339: "1970-01-01T00:00:00Z",
    unixSeconds: 0n,
  });
  assert.deepEqual(parseRfc3339("2000-01-01T00:00:00Z"), {
    rfc3339: "2000-01-01T00:00:00Z",
    unixSeconds: 946684800n,
  });
  assert.equal(parseRfc3339("2000-01-01T00:00:00+05:30")?.unixSeconds, 946665000n);
  assert.equal(parseRfc3339("2000-01-01T00:00:00-05:30")?.unixSeconds, 946704600n);
  assert.equal(parseRfc3339("2024-02-29T23:59:59Z")?.unixSeconds, 1709251199n);
  for (const value of [
    "2023-02-29T00:00:00Z", "2024-02-30T00:00:00Z", "2024-01-01T24:00:00Z",
    "2024-01-01T23:60:00Z", "2024-01-01T23:59:60Z", "2024-01-01T00:00:00.0Z",
    "2024-01-01T00:00:00", "2024-01-01 00:00:00Z", "2024-01-01T00:00:00+24:00",
  ]) {
    assert.equal(parseRfc3339(value), null, value);
  }
});

test("EVM and HTTP scalar shapes reject malformed encodings without asserting checksums or verification", () => {
  assert.equal(isEvmAddress("0x0000000000000000000000000000000000000001"), true);
  assert.equal(isEvmAddress("0x000000000000000000000000000000000000000g"), false);
  assert.equal(isEvmAddress("0x00000000000000000000000000000000000001"), false);
  assert.equal(isEvmSignature(`0x${"a".repeat(130)}`), true);
  assert.equal(isEvmSignature(`0x${"a".repeat(129)}`), false);
  for (const value of ["0x", "0x12", `0x${"a".repeat(128)}`, `0x${"A".repeat(1_000_000)}`]) assert.equal(isHexBytes(value), true);
  for (const value of ["", "12", "0x1", "0xzz", `0x${"a".repeat(129)}`]) assert.equal(isHexBytes(value), false, value);
  assert.equal(isEvmNonce(`0x${"0".repeat(64)}`), true);
  assert.equal(isEvmNonce(`0x${"0".repeat(63)}`), false);
  assert.equal(isTransactionHash(`0x${"f".repeat(64)}`), true);
  assert.equal(isTransactionHash(""), false);
  assert.equal(isEvmNetwork("eip155:1"), true);
  assert.equal(isEvmNetwork("eip155:9007199254740991"), true);
  // CAIP-2 allows at most 32 characters after the namespace.
  assert.equal(isEvmNetwork(`eip155:1${"0".repeat(31)}`), true);
  assert.equal(isEvmNetwork(`eip155:1${"0".repeat(32)}`), false);
  for (const value of ["eip155:0", "eip155:01", "eip155:1.0", "eip155:1e0", "eip155:", "solana:1"]) {
    assert.equal(isEvmNetwork(value), false, value);
  }
  assert.equal(isHttpUrl("https://example.test/resource?a=1#fragment"), true);
  assert.equal(isHttpUrl("http://example.test"), true);
  assert.equal(isHttpUrl("ftp://example.test/resource"), false);
  assert.equal(isHttpUrl("/relative"), false);
  assert.equal(isHttpUrl(`https://example.test/${"a".repeat(2048)}`), false);
  assert.equal(isHttpUrl(`https://example.test/${"é".repeat(1024)}`), false);
});

test("schema manifest binds exact files, every case, three digest classes, provenance, and bidirectional rule coverage", () => {
  assert.equal(vectorDocument.vectorRevision, STAGE2_VECTOR_REVISION);
  assert.equal(vectorDocument.schemaVersion, SCHEMA_VERSION);
  assert.equal(vectorDocument.ruleVersion, VALIDATION_RULE_VERSION);
  assert.equal(manifest.vectorRevision, STAGE2_VECTOR_REVISION);
  assert.equal(manifest.schemaVersion, SCHEMA_VERSION);
  assert.equal(manifest.ruleVersion, VALIDATION_RULE_VERSION);
  assert.equal(manifest.casesFile, "cases/schema.json");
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
  for (const source of manifest.upstreamSources) {
    assert.equal(source.commit, "d77854d96fd2c1f002de7d2a7b9cd6d90360ed53");
    assert.match(source.blob, /^[0-9a-f]{40}$/);
    assert.equal(source.url, `https://github.com/x402-foundation/x402/blob/${source.commit}/${source.path}`);
  }
  const expectedCoverage = Object.fromEntries(SCHEMA_RULES.map((rule) => [rule.ruleId, []]));
  for (const vectorCase of vectorDocument.cases) {
    const metadata = manifestById.get(vectorCase.id);
    assert.ok(metadata, `${vectorCase.id}: manifest entry missing`);
    assert.equal(metadata.revision, STAGE2_VECTOR_REVISION);
    assert.equal(metadata.sourceClass, "independently_authored_synthetic");
    assert.ok(metadata.exactUpstreamSourceIds.length > 0);
    assert.ok(metadata.commitUrls.length > 0);
    assert.ok(metadata.transformationSummary.length > 0);
    assert.ok(metadata.licenceNoticeRequirement.length > 0);
    assert.equal(metadata.author, "Agent Payment Inspector project");
    assert.equal(metadata.reviewer, null);
    assert.ok(metadata.limitations.length > 0);
    assert.equal(metadata.inputSha256, sha256(testCanonicalJson(inputContainer(vectorCase))), vectorCase.id);
    assert.equal(metadata.expectedOutputSha256, sha256(testCanonicalJson(vectorCase.expected)), vectorCase.id);
    assert.equal(metadata.candidateSha256, sha256(testCanonicalJson(vectorCase.input)), vectorCase.id);
    const expectedRules = [...new Set(vectorCase.expected.findings.map((finding) => finding.ruleId))].sort();
    assert.deepEqual(metadata.coveredRuleIds, expectedRules, vectorCase.id);
    for (const ruleId of expectedRules) expectedCoverage[ruleId]?.push(vectorCase.id);
  }
  for (const caseIds of Object.values(expectedCoverage)) caseIds.sort();
  assert.deepEqual(manifest.ruleCoverage, expectedCoverage);
  for (const [ruleId, caseIds] of Object.entries(expectedCoverage)) {
    assert.ok(caseIds.length > 0, `${ruleId} has no triggering vector`);
  }
});

for (const vectorCase of vectorDocument.cases) {
  test(`schema vector ${vectorCase.id}`, () => {
    const inspection = inspect(vectorCase);
    const first = validateSchemas(inspection);
    const second = validateSchemas(inspection);
    assert.equal(testCanonicalJson(projectOutcome(first)), testCanonicalJson(vectorCase.expected));
    assert.equal(testCanonicalJson(projectOutcome(second)), testCanonicalJson(vectorCase.expected));
    assert.equal(canonicalJson(first), canonicalJson(second));
  });
}

test("result skeleton is conservative and does not turn Stage 1 classifications into an overall verdict", () => {
  const inspection = inspect(byId.get("valid-local-resource-request"));
  const descriptors = [{
    source: "resource_request",
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  }];
  const result = createStage2ResultSkeleton(inspection, descriptors, {
    evaluationTime: "1970-01-01T00:00:00Z",
    limits: { maxRequirementEntries: 1 },
  });
  assert.equal(result.contractVersion, VALIDATOR_CONTRACT_VERSION);
  assert.equal(result.schemaVersion, SCHEMA_VERSION);
  assert.equal(result.ruleVersion, VALIDATION_RULE_VERSION);
  assert.equal(result.vectorRevision, STAGE2_VECTOR_REVISION);
  assert.equal(result.scope, VALIDATION_SCOPE);
  assert.equal(result.conclusion, "CANNOT_DETERMINE");
  assert.equal(result.stage1, inspection);
  assert.equal(result.inputDigests, descriptors);
  assert.deepEqual(result.evaluationTime, {
    kind: "supplied",
    rfc3339: "1970-01-01T00:00:00Z",
    unixSeconds: "0",
  });
  assert.deepEqual(result.checks, []);
  assert.deepEqual(result.missingEvidence, []);
  assert.deepEqual(result.replayIndicators, []);
  assert.deepEqual(result.timeline, []);
  assert.equal(result.resolvedLimits.maxRequirementEntries, 1);
  assert.equal(Object.hasOwn(result.stage1, "conclusion"), false);
});

test("unsupported mechanisms remain CANNOT_DETERMINE through Stage 1 mapping without v2 schema invalidity", () => {
  for (const id of [
    "unsupported-v1-payload",
    "unsupported-permit2-payload",
    "partially-supported-accepts",
    "unsupported-source-kind-conflict",
  ]) {
    const inspection = inspect(byId.get(id));
    assert.deepEqual(validateSchemas(inspection).findings, [], id);
    const mapped = mapStage1Findings(inspection.findings);
    assert.ok(mapped.length > 0, `${id}: missing Stage 1 evidence`);
    for (const finding of mapped) {
      const expected = finding.ruleId === "APO-CLS-010" ? "NONE" : "CANNOT_DETERMINE";
      assert.equal(finding.effect, expected, `${id}: ${finding.ruleId}`);
    }
  }
});

test("every package declares the project licence", () => {
  for (const file of [
    "package.json", "packages/core/package.json", "packages/validator/package.json",
    "apps/cli/package.json", "apps/browser/package.json", "tools/client-vectors/package.json",
  ]) {
    assert.equal(JSON.parse(readFileSync(path.resolve(file), "utf8")).license, "Apache-2.0", file);
  }
});

test("validator lock integrity is a reproducible npm-pack artifact digest with standard workspace links", () => {
  const validatorPackagePath = path.resolve("packages/validator/package.json");
  const validatorDirectory = path.dirname(validatorPackagePath);
  const lock = JSON.parse(readFileSync(path.resolve("package-lock.json"), "utf8"));
  const workspace = lock.packages["packages/validator"];
  assert.deepEqual(lock.packages["node_modules/@congruency-project/agent-payment-inspector-validator"], {
    resolved: "packages/validator",
    link: true,
  });
  assert.equal(workspace.link, undefined);
  assert.equal(workspace.resolved, undefined);
  const pack = () => JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], {
    cwd: validatorDirectory,
    encoding: "utf8",
  }))[0];
  const first = pack();
  const second = pack();
  assert.equal(first.integrity, second.integrity);
  assert.ok(first.files.some((entry) => entry.path === "dist/schema-x402-v2.js"));
  assert.equal(first.files.some((entry) => entry.path.endsWith(".tsbuildinfo")), false);
  const manifestHash = createHash("sha512").update(readFileSync(validatorPackagePath)).digest("base64");
  assert.notEqual(workspace.integrity, `sha512-${manifestHash}`);
  assert.equal(workspace.integrity, first.integrity);
});
