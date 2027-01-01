import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_RESOURCE_LIMITS,
  HTTP_PAYMENT_HEADERS,
  PROFILE_ID,
  PROFILE_REVISION,
  RULE_VERSION,
  RULES,
  SOURCE_LABELS,
  inspectDocument,
  inspectInteraction,
  resolveResourceLimits,
} from "../dist/index.js";

const expectedLimits = {
  maxDocuments: 6,
  maxEncodedBytesPerDocument: 1_048_576,
  maxDecodedBytesPerDocument: 1_048_576,
  maxTotalEncodedBytes: 2_097_152,
  maxTotalDecodedBytes: 2_097_152,
  maxDepth: 32,
  maxArrayItems: 10_000,
  maxStringBytes: 65_536,
  maxFindings: 1_000,
};

const expectedRules = [
  ["APO-ENV-001", "encoded_document_bytes_exceeded", "envelope", "stop"],
  ["APO-ENV-002", "decoded_document_bytes_exceeded", "envelope", "stop"],
  ["APO-ENV-003", "total_encoded_bytes_exceeded", "envelope", "stop"],
  ["APO-ENV-004", "total_decoded_bytes_exceeded", "envelope", "stop"],
  ["APO-ENV-005", "document_count_exceeded", "envelope", "stop"],
  ["APO-ENV-006", "duplicate_source_label", "envelope", "stop"],
  ["APO-ENV-007", "header_required_for_base64", "envelope", "unsupported"],
  ["APO-BND-001", "depth_exceeded", "bounds", "stop"],
  ["APO-BND-002", "array_items_exceeded", "bounds", "stop"],
  ["APO-BND-003", "string_bytes_exceeded", "bounds", "stop"],
  ["APO-PRS-001", "invalid_base64", "parse", "stop"],
  ["APO-PRS-002", "invalid_utf8", "parse", "stop"],
  ["APO-PRS-003", "malformed_json", "parse", "stop"],
  ["APO-PRS-004", "duplicate_key", "parse", "stop"],
  ["APO-CLS-001", "unknown_shape", "classify", "unknown"],
  ["APO-CLS-002", "ambiguous_shape", "classify", "unknown"],
  ["APO-CLS-003", "unsupported_version", "classify", "unsupported"],
  ["APO-CLS-004", "unsupported_scheme", "classify", "unsupported"],
  ["APO-CLS-005", "unsupported_network_family", "classify", "unsupported"],
  ["APO-CLS-006", "unsupported_asset_transfer_method", "classify", "unsupported"],
  ["APO-CLS-007", "unsupported_payment_flow", "classify", "unsupported"],
  ["APO-CLS-008", "source_kind_conflict", "classify", "unknown"],
  ["APO-CLS-009", "header_kind_conflict", "classify", "unknown"],
  ["APO-CLS-010", "extension_uninterpreted", "classify", "informational"],
  ["APO-CLS-011", "unsafe_understood_number", "classify", "unsupported"],
  ["APO-CLS-012", "no_supported_mechanism", "classify", "unsupported"],
  ["APO-CLS-013", "unsupported_requirements_shape", "classify", "unsupported"],
  ["APO-OUT-001", "finding_limit_exceeded", "output", "stop"],
].map(([ruleId, messageKey, phase, effect]) => ({ ruleId, messageKey, phase, effect }));

test("default resource limits equal the approved numeric contract", () => {
  assert.deepEqual({ ...DEFAULT_RESOURCE_LIMITS }, expectedLimits);
  assert.deepEqual({ ...resolveResourceLimits() }, expectedLimits);
});

test("profile, rule versions, and fixed source labels are exact", () => {
  assert.equal(PROFILE_ID, "apo.x402.v2.http.exact.evm.eip3009");
  assert.equal(PROFILE_REVISION, "1.0.0");
  assert.equal(RULE_VERSION, "apo-stage1-rules:1.0.0");
  assert.deepEqual([...SOURCE_LABELS], [
    "resource_request",
    "payment_requirements",
    "payment_authorisation",
    "facilitator_response",
    "settlement_response",
    "fulfilment_response",
  ]);
  assert.deepEqual([...HTTP_PAYMENT_HEADERS], [
    "PAYMENT-REQUIRED",
    "PAYMENT-SIGNATURE",
    "PAYMENT-RESPONSE",
    "X-PAYMENT",
    "X-PAYMENT-RESPONSE",
  ]);
  assert.ok(Object.isFrozen(SOURCE_LABELS));
  assert.ok(Object.isFrozen(HTTP_PAYMENT_HEADERS));
});

test("rule and message contract exactly matches the frozen ordered list", () => {
  assert.deepEqual(RULES.map((rule) => ({ ...rule })), expectedRules);
  assert.equal(new Set(RULES.map((rule) => rule.ruleId)).size, RULES.length);
  assert.equal(new Set(RULES.map((rule) => rule.messageKey)).size, RULES.length);
});

test("valid overrides only tighten and resolve every supplied value exactly", () => {
  const tighter = {
    maxDocuments: 1,
    maxEncodedBytesPerDocument: 1_024,
    maxDecodedBytesPerDocument: 2_048,
    maxTotalEncodedBytes: 4_096,
    maxTotalDecodedBytes: 8_192,
    maxDepth: 4,
    maxArrayItems: 100,
    maxStringBytes: 256,
    maxFindings: 10,
  };
  assert.deepEqual({ ...resolveResourceLimits(tighter) }, tighter);
  assert.deepEqual({ ...resolveResourceLimits({ maxDepth: 32 }) }, expectedLimits);
});

test("invalid overrides throw RangeError for every resource limit", () => {
  for (const [key, defaultValue] of Object.entries(expectedLimits)) {
    for (const value of [null, undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, defaultValue + 1]) {
      assert.throws(
        () => resolveResourceLimits({ [key]: value }),
        RangeError,
        `${key} accepted ${value}`,
      );
    }
  }
});

test("invalid overrides fail before document or interaction input access", () => {
  const inaccessible = new Proxy({}, {
    get() {
      throw new Error("input was accessed before override validation");
    },
  });
  const input = {
    source: "resource_request",
    encoding: "utf8-json",
    bytes: inaccessible,
  };

  assert.throws(() => inspectDocument(input, { maxDepth: 0 }), RangeError);
  assert.throws(() => inspectInteraction(inaccessible, { maxFindings: 0 }), RangeError);
  for (const key of Object.keys(expectedLimits)) {
    for (const value of [null, undefined]) {
      assert.throws(
        () => inspectDocument(input, { [key]: value }),
        RangeError,
        `inspectDocument accessed input or accepted ${key}=${value}`,
      );
      assert.throws(
        () => inspectInteraction(inaccessible, { [key]: value }),
        RangeError,
        `inspectInteraction accessed input or accepted ${key}=${value}`,
      );
    }
  }
});

test("public result types expose the Stage 1 contract and no overall verdict", async () => {
  const { API } = await import("typescript/unstable/sync");
  const fixtureSource = `
    import {
      inspectDocument,
      inspectInteraction,
      type Classification,
      type DocumentInspection,
      type EvidenceRef,
      type Finding,
      type InputDocument,
      type InteractionInspection,
      type JsonValue,
      type MechanismClassification,
      type ResourceLimits,
    } from "../dist/index.js";

    const limits: ResourceLimits = {
      maxDocuments: 6,
      maxEncodedBytesPerDocument: 1048576,
      maxDecodedBytesPerDocument: 1048576,
      maxTotalEncodedBytes: 2097152,
      maxTotalDecodedBytes: 2097152,
      maxDepth: 32,
      maxArrayItems: 10000,
      maxStringBytes: 65536,
      maxFindings: 1000,
    };
    const candidate: JsonValue = { amount: "1", nested: [null, true, "2"] };
    const evidence: EvidenceRef = { source: "payment_authorisation", pointer: "/accepted" };
    const mechanism: MechanismClassification = {
      pointer: "/accepted",
      state: "supported",
      scheme: "exact",
      networkFamily: "eip155",
      assetTransferMethod: "eip3009",
      paymentFlow: "authorization",
    };
    const finding: Finding = {
      ruleId: "APO-CLS-010",
      messageKey: "extension_uninterpreted",
      phase: "classify",
      source: "payment_authorisation",
      pointer: null,
      effect: "informational",
    };
    const classification: Classification = {
      state: "supported",
      kind: "x402.payment_payload",
      declaredVersion: 2,
      shapeVersion: 2,
      mechanisms: [mechanism],
      evidence: [evidence],
    };
    const document: DocumentInspection = {
      profileId: "apo.x402.v2.http.exact.evm.eip3009",
      profileRevision: "1.0.0",
      ruleVersion: "apo-stage1-rules:1.0.0",
      source: "payment_authorisation",
      parseStatus: "parsed",
      candidate,
      classification,
      findings: [finding],
      resolvedLimits: limits,
    };
    const interaction: InteractionInspection = {
      profileId: "apo.x402.v2.http.exact.evm.eip3009",
      profileRevision: "1.0.0",
      ruleVersion: "apo-stage1-rules:1.0.0",
      documents: [document],
      findings: [finding],
      resolvedLimits: limits,
    };
    const input: InputDocument = {
      source: "payment_authorisation",
      encoding: "base64-json",
      bytes: new Uint8Array([123, 125]),
      header: "PAYMENT-SIGNATURE",
    };
    const documentResult: DocumentInspection = inspectDocument(input);
    const interactionResult: InteractionInspection = inspectInteraction([input]);
    void documentResult;
    void interactionResult;

    const documentWithInvalidState = { ...document, parseStatus: "valid" };
    // @ts-expect-error parseStatus rejects values outside its literal union.
    const invalidDocumentState: DocumentInspection = documentWithInvalidState;
    const documentWithInvalidProfile = { ...document, profileId: "other" };
    // @ts-expect-error profileId is the exact pinned literal.
    const invalidDocumentProfile: DocumentInspection = documentWithInvalidProfile;
    const documentWithInvalidCandidate = { ...document, candidate: 1 };
    // @ts-expect-error native numbers are not JsonValue members.
    const invalidDocumentCandidate: DocumentInspection = documentWithInvalidCandidate;
    const documentWithInvalidClassification = { ...document, classification: null };
    // @ts-expect-error classification must be a Classification, not null.
    const invalidDocumentClassification: DocumentInspection = documentWithInvalidClassification;
    const documentWithInvalidLimits = { ...document, resolvedLimits: { ...limits, maxDepth: "32" } };
    // @ts-expect-error resolvedLimits retains numeric ResourceLimits fields.
    const invalidDocumentLimits: DocumentInspection = documentWithInvalidLimits;
    const interactionWithInvalidDocuments = { ...interaction, documents: document };
    // @ts-expect-error documents is a readonly DocumentInspection array.
    const invalidInteractionDocuments: InteractionInspection = interactionWithInvalidDocuments;
    const interactionWithInvalidRuleVersion = { ...interaction, ruleVersion: "other" };
    // @ts-expect-error ruleVersion is the exact pinned literal.
    const invalidInteractionRuleVersion: InteractionInspection = interactionWithInvalidRuleVersion;
    const classificationWithInvalidVersion = { ...classification, declaredVersion: 3 };
    // @ts-expect-error declaredVersion rejects numeric versions outside the contract.
    const invalidClassificationVersion: Classification = classificationWithInvalidVersion;
    // @ts-expect-error inspectDocument returns DocumentInspection, not InteractionInspection.
    const invalidDocumentResult: InteractionInspection = inspectDocument(input);
    // @ts-expect-error inspectInteraction returns InteractionInspection, not DocumentInspection.
    const invalidInteractionResult: DocumentInspection = inspectInteraction([input]);

    // @ts-expect-error Stage 1 documents have no overall verdict.
    document.verdict;
    // @ts-expect-error Stage 1 interactions have no overall verdict.
    interaction.verdict;
    // @ts-expect-error VALID is not a Stage 1 result property.
    document.VALID;
    // @ts-expect-error CANNOT_DETERMINE is not a Stage 1 result property.
    interaction.CANNOT_DETERMINE;
  `;
  const fixtureFilename = path.resolve("packages/core/src/compile-time-contract.fixture.ts");
  const api = new API({
    fs: {
      fileExists: (name) => path.resolve(name) === fixtureFilename ? true : undefined,
      readFile: (name) => path.resolve(name) === fixtureFilename ? fixtureSource : undefined,
    },
  });
  try {
    const filename = path.resolve("packages/core/src/contracts.ts");
    const snapshot = api.updateSnapshot({ openFiles: [filename, fixtureFilename] });
    const project = snapshot.getDefaultProjectForFile(filename);
    assert.ok(project);
    assert.equal(project.program.getProgramDiagnostics().length, 0);
    assert.equal(project.program.getSemanticDiagnostics().length, 0);
    const source = project.program.getSourceFile(filename);
    assert.ok(source);

    const expectedProperties = {
      DocumentInspection: [
        "candidate",
        "classification",
        "findings",
        "parseStatus",
        "profileId",
        "profileRevision",
        "resolvedLimits",
        "ruleVersion",
        "source",
      ],
      InteractionInspection: [
        "documents",
        "findings",
        "profileId",
        "profileRevision",
        "resolvedLimits",
        "ruleVersion",
      ],
    };

    for (const [name, expected] of Object.entries(expectedProperties)) {
      const marker = `export interface ${name}`;
      const position = source.text.indexOf(marker) + "export interface ".length;
      assert.notEqual(position, "export interface ".length - 1);
      const symbol = project.checker.getSymbolAtPosition(filename, position);
      assert.ok(symbol);
      const type = project.checker.getDeclaredTypeOfSymbol(symbol);
      const properties = project.checker.getPropertiesOfType(type).map((property) => property.name).sort();
      assert.deepEqual(properties, expected);
    }

    const fixtureProject = snapshot.getDefaultProjectForFile(fixtureFilename);
    assert.ok(fixtureProject, "typed fixture was not loaded into a compiler project");
    assert.ok(fixtureProject.program.getSourceFile(fixtureFilename), "typed fixture source is absent");
    assert.deepEqual(fixtureProject.program.getSyntacticDiagnostics(fixtureFilename), []);
    assert.deepEqual(fixtureProject.program.getSemanticDiagnostics(fixtureFilename), []);
  } finally {
    api.close();
  }
});

const textEncoder = new TextEncoder();
const supportedRequirement = {
  scheme: "exact",
  network: "eip155:8453",
  amount: "1000",
  asset: "0x0000000000000000000000000000000000000001",
  payTo: "0x0000000000000000000000000000000000000002",
  maxTimeoutSeconds: 60,
};

function rawInput(source, value) {
  return {
    source,
    encoding: "utf8-json",
    bytes: textEncoder.encode(typeof value === "string" ? value : JSON.stringify(value)),
  };
}

function asciiInput(source, value, header) {
  return {
    source,
    encoding: "base64-json",
    bytes: Uint8Array.from([...value].map((character) => character.charCodeAt(0))),
    ...(header === undefined ? {} : { header }),
  };
}

function paddedRawInput(source, length) {
  return rawInput(source, `{}${" ".repeat(length - 2)}`);
}

function supportedInput(source) {
  switch (source) {
    case "resource_request":
      return rawInput(source, { method: "GET", url: "https://example.test/data" });
    case "payment_requirements":
      return rawInput(source, supportedRequirement);
    case "payment_authorisation":
      return rawInput(source, { x402Version: 2, accepted: supportedRequirement, payload: {} });
    case "facilitator_response":
      return rawInput(source, { isValid: true, payer: "0xtest" });
    case "settlement_response":
      return rawInput(source, { success: true, transaction: "0xtest", network: "eip155:8453" });
    case "fulfilment_response":
      return rawInput(source, { body: "synthetic fulfilment" });
    default:
      throw new Error(`unexpected test source: ${source}`);
  }
}

function notRunClassification() {
  return {
    state: "not_run",
    kind: "unknown",
    declaredVersion: null,
    shapeVersion: null,
    mechanisms: [],
    evidence: [],
  };
}

function staticFinding(source, ruleId, messageKey, phase, pointer, effect) {
  return { ruleId, messageKey, phase, source, pointer, effect };
}

function assertDocumentNoVerdict(document) {
  const expectedKeys = ["classification", "findings", "parseStatus", "profileId", "profileRevision", "resolvedLimits", "ruleVersion", "source"];
  if (Object.hasOwn(document, "candidate")) expectedKeys.push("candidate");
  assert.deepEqual(Object.keys(document).sort(), expectedKeys.sort());
  assert.deepEqual(Object.keys(document.classification).sort(), [
    "declaredVersion",
    "evidence",
    "kind",
    "mechanisms",
    "shapeVersion",
    "state",
  ]);
  for (const key of ["verdict", "VALID", "INVALID", "CANNOT_DETERMINE", "result"]) {
    assert.equal(Object.hasOwn(document, key), false, `document exposed ${key}`);
    assert.equal(Object.hasOwn(document.classification, key), false, `classification exposed ${key}`);
  }
}

function assertNoVerdict(result) {
  assert.deepEqual(Object.keys(result).sort(), [
    "documents",
    "findings",
    "profileId",
    "profileRevision",
    "resolvedLimits",
    "ruleVersion",
  ]);
  for (const key of ["verdict", "VALID", "INVALID", "CANNOT_DETERMINE", "result"]) {
    assert.equal(Object.hasOwn(result, key), false, `interaction exposed ${key}`);
  }
  for (const document of result.documents) assertDocumentNoVerdict(document);
}

function assertDeepFrozen(value, seen = new Set()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, "result contains a mutable object");
  for (const child of Object.values(value)) assertDeepFrozen(child, seen);
}

function normaliseForSerialization(value) {
  if (value === null || typeof value !== "object") return value;
  if (value.constructor?.name === "LosslessNumber") return `lossless:${value.toString()}`;
  if (Array.isArray(value)) return value.map(normaliseForSerialization);
  const normalised = Object.create(null);
  for (const key of Object.keys(value).sort()) {
    normalised[key] = normaliseForSerialization(value[key]);
  }
  return normalised;
}

function normalisedSerialization(result) {
  return JSON.stringify(normaliseForSerialization(result));
}

function unsupportedRequirementsInput(source, entryCount) {
  return rawInput(source, {
    x402Version: 2,
    resource: {},
    accepts: Array.from({ length: entryCount }, () => ({ ...supportedRequirement, scheme: "other" })),
  });
}

function expectedUnsupportedFindings(source, entryCount) {
  const pointers = Array.from({ length: entryCount }, (_, index) => `/accepts/${index}/scheme`)
    .sort((left, right) => left < right ? -1 : left > right ? 1 : 0);
  return [
    staticFinding(source, "APO-CLS-012", "no_supported_mechanism", "classify", null, "unsupported"),
    ...pointers.map((pointer) => staticFinding(source, "APO-CLS-004", "unsupported_scheme", "classify", pointer, "unsupported")),
  ];
}

function capFinding(source) {
  return staticFinding(source, "APO-OUT-001", "finding_limit_exceeded", "output", null, "stop");
}

test("public inspection returns the exact frozen result contract without an overall verdict", () => {
  const interaction = inspectInteraction([supportedInput("resource_request")]);
  const document = inspectDocument(supportedInput("resource_request"));
  assertNoVerdict(interaction);
  assertDocumentNoVerdict(document);
  assert.equal(interaction.profileId, PROFILE_ID);
  assert.equal(interaction.profileRevision, PROFILE_REVISION);
  assert.equal(interaction.ruleVersion, RULE_VERSION);
  assert.deepEqual({ ...interaction.resolvedLimits }, expectedLimits);
  assert.equal(document.parseStatus, "parsed");
  assert.equal(document.classification.state, "supported");
  assert.equal(document.classification.kind, "local.resource_request");
  assertDeepFrozen(interaction);
  assertDeepFrozen(document);
});

test("six unique fixed labels inspect independently in input order", () => {
  const inputs = SOURCE_LABELS.map(supportedInput);
  const result = inspectInteraction(inputs);
  assert.deepEqual(result.documents.map((document) => document.source), [...SOURCE_LABELS]);
  assert.deepEqual(result.documents.map((document) => document.classification.kind), [
    "local.resource_request",
    "x402.payment_requirements",
    "x402.payment_payload",
    "x402.verify_response",
    "x402.settlement_response",
    "local.fulfilment_response",
  ]);
  assert.deepEqual(result.documents.map((document) => document.classification.state), Array(6).fill("supported"));
  assert.deepEqual(result.findings, []);
  assertNoVerdict(result);
});

test("six documents pass and a seventh stops for count before duplicate-label handling", () => {
  const inputs = SOURCE_LABELS.map(supportedInput);
  const six = inspectInteraction(inputs);
  assert.equal(six.documents.length, 6);
  assert.ok(six.documents.every((document) => document.parseStatus === "parsed"));

  const seven = inspectInteraction([...inputs, rawInput("resource_request", {})]);
  assert.equal(seven.documents.length, 7);
  assert.equal(seven.documents[6].parseStatus, "limit_exceeded");
  assert.deepEqual(seven.documents[6].classification, notRunClassification());
  assert.deepEqual(seven.documents[6].findings, [
    staticFinding("resource_request", "APO-ENV-005", "document_count_exceeded", "envelope", null, "stop"),
  ]);
});

test("a duplicate label stops only the offending document", () => {
  const result = inspectInteraction([
    supportedInput("resource_request"),
    rawInput("resource_request", {}),
    supportedInput("fulfilment_response"),
  ]);
  assert.equal(result.documents[0].parseStatus, "parsed");
  assert.equal(result.documents[1].parseStatus, "not_run");
  assert.deepEqual(result.documents[1].classification, notRunClassification());
  assert.deepEqual(result.documents[1].findings, [
    staticFinding("resource_request", "APO-ENV-006", "duplicate_source_label", "envelope", null, "stop"),
  ]);
  assert.equal(result.documents[2].parseStatus, "parsed");
  assert.deepEqual(result.findings, result.documents.flatMap((document) => [...document.findings]));
});

test("aggregate encoded bytes pass at 2 MiB and stop the first document at 2 MiB plus one", () => {
  const atLimit = [
    paddedRawInput("resource_request", 1_048_576),
    paddedRawInput("payment_requirements", 1_048_574),
    paddedRawInput("facilitator_response", 2),
  ];
  assert.equal(atLimit.reduce((total, input) => total + input.bytes.length, 0), 2_097_152);
  const accepted = inspectInteraction(atLimit);
  assert.ok(accepted.documents.every((document) => document.parseStatus === "parsed"));

  const overLimit = [...atLimit.slice(0, 2), paddedRawInput("facilitator_response", 3)];
  assert.equal(overLimit.reduce((total, input) => total + input.bytes.length, 0), 2_097_153);
  const rejected = inspectInteraction(overLimit);
  assert.equal(rejected.documents[2].parseStatus, "limit_exceeded");
  assert.deepEqual(rejected.documents[2].findings, [
    staticFinding("facilitator_response", "APO-ENV-003", "total_encoded_bytes_exceeded", "envelope", null, "stop"),
  ]);
});

test("aggregate decoded bytes pass at 2 MiB and enforce the plus-one and isolated decoded limits", () => {
  const atLimit = [
    paddedRawInput("resource_request", 1_048_576),
    paddedRawInput("payment_requirements", 1_048_574),
    paddedRawInput("facilitator_response", 2),
  ];
  const accepted = inspectInteraction(atLimit);
  assert.ok(accepted.documents.every((document) => document.parseStatus === "parsed"));

  const overDefault = inspectInteraction([...atLimit.slice(0, 2), paddedRawInput("facilitator_response", 3)]);
  assert.equal(overDefault.documents[2].findings[0].ruleId, "APO-ENV-003");

  const exactTighter = inspectInteraction(
    [rawInput("resource_request", "{}"), rawInput("payment_requirements", "{}")],
    { maxTotalDecodedBytes: 4 },
  );
  assert.ok(exactTighter.documents.every((document) => document.parseStatus === "parsed"));
  const overTighter = inspectInteraction(
    [rawInput("resource_request", "{}"), rawInput("payment_requirements", "{ }")],
    { maxTotalDecodedBytes: 4 },
  );
  assert.deepEqual(overTighter.documents[1].findings, [
    staticFinding("payment_requirements", "APO-ENV-004", "total_decoded_bytes_exceeded", "envelope", null, "stop"),
  ]);
});

test("aggregate decoded bytes include raw UTF-8 BOM bytes and stop at the first crossing document", () => {
  const inputs = ["resource_request", "payment_requirements"].map((source) => ({
    source,
    encoding: "utf8-json",
    bytes: Uint8Array.from([0xef, 0xbb, 0xbf, 0x7b, 0x7d]),
  }));
  assert.deepEqual(inspectDocument(inputs[0], { maxDecodedBytesPerDocument: 4 }).findings, [
    staticFinding("resource_request", "APO-ENV-002", "decoded_document_bytes_exceeded", "envelope", null, "stop"),
  ]);

  const atLimit = inspectInteraction(inputs, { maxTotalDecodedBytes: 10 });
  assert.ok(atLimit.documents.every((document) => document.parseStatus === "parsed"));

  const overLimit = inspectInteraction(inputs, { maxTotalDecodedBytes: 9 });
  assert.equal(overLimit.documents[0].parseStatus, "parsed");
  assert.equal(overLimit.documents[1].parseStatus, "limit_exceeded");
  assert.deepEqual(overLimit.documents[1].classification, notRunClassification());
  assert.deepEqual(overLimit.documents[1].findings, [
    staticFinding("payment_requirements", "APO-ENV-004", "total_decoded_bytes_exceeded", "envelope", null, "stop"),
  ]);
});

test("aggregate decoded bytes include base64-decoded UTF-8 BOM bytes and stop at the first crossing document", () => {
  const inputs = [
    asciiInput("resource_request", "77u/e30=", "PAYMENT-REQUIRED"),
    asciiInput("payment_requirements", "77u/e30=", "PAYMENT-REQUIRED"),
  ];
  assert.deepEqual(inspectDocument(inputs[0], { maxDecodedBytesPerDocument: 4 }).findings, [
    staticFinding("resource_request", "APO-ENV-002", "decoded_document_bytes_exceeded", "envelope", null, "stop"),
  ]);

  const atLimit = inspectInteraction(inputs, { maxTotalDecodedBytes: 10 });
  assert.ok(atLimit.documents.every((document) => document.parseStatus === "parsed"));

  const overLimit = inspectInteraction(inputs, { maxTotalDecodedBytes: 9 });
  assert.equal(overLimit.documents[0].parseStatus, "parsed");
  assert.equal(overLimit.documents[1].parseStatus, "limit_exceeded");
  assert.deepEqual(overLimit.documents[1].classification, notRunClassification());
  assert.deepEqual(overLimit.documents[1].findings, [
    staticFinding("payment_requirements", "APO-ENV-004", "total_decoded_bytes_exceeded", "envelope", null, "stop"),
  ]);
});

test("base64 without a declared header is recognised unsupported through both public inspection entry points", () => {
  const input = asciiInput("payment_authorisation", "e30=");
  const document = inspectDocument(input);
  const interaction = inspectInteraction([input]);

  for (const result of [document, interaction.documents[0]]) {
    assert.equal(result.parseStatus, "not_run");
    assert.deepEqual(result.classification, {
      state: "recognised_unsupported",
      kind: "unknown",
      declaredVersion: null,
      shapeVersion: null,
      mechanisms: [],
      evidence: [],
    });
    assert.deepEqual(result.findings, [
      staticFinding("payment_authorisation", "APO-ENV-007", "header_required_for_base64", "envelope", null, "unsupported"),
    ]);
  }
  assert.deepEqual(interaction.findings, document.findings);
});

test("document failures are independent and later valid documents still parse", () => {
  const result = inspectInteraction([
    rawInput("payment_requirements", "{"),
    supportedInput("fulfilment_response"),
    asciiInput("settlement_response", "!!!!", "PAYMENT-RESPONSE"),
  ]);
  assert.equal(result.documents[0].parseStatus, "malformed");
  assert.deepEqual(result.documents[0].classification, notRunClassification());
  assert.equal(result.documents[0].findings[0].ruleId, "APO-PRS-003");
  assert.equal(result.documents[1].parseStatus, "parsed");
  assert.equal(result.documents[1].classification.kind, "local.fulfilment_response");
  assert.equal(result.documents[2].parseStatus, "malformed");
  assert.equal(result.documents[2].findings[0].ruleId, "APO-PRS-001");
  assert.deepEqual(result.findings, [
    ...result.documents[0].findings,
    ...result.documents[1].findings,
    ...result.documents[2].findings,
  ]);
});

test("document and finding order is input order then phase pointer and rule order", () => {
  const requirementText = JSON.stringify({
    x402Version: 2,
    resource: {},
    accepts: [{
      ...supportedRequirement,
      scheme: "other",
      network: "solana:mainnet",
      extra: { assetTransferMethod: "permit2", paymentFlow: "escrow" },
    }],
  }).replace('"maxTimeoutSeconds":60', '"maxTimeoutSeconds":9007199254740993');
  const result = inspectInteraction([
    rawInput("payment_requirements", requirementText),
    rawInput("settlement_response", "{"),
  ]);
  const expectedFirst = [
    staticFinding("payment_requirements", "APO-CLS-012", "no_supported_mechanism", "classify", null, "unsupported"),
    staticFinding("payment_requirements", "APO-CLS-006", "unsupported_asset_transfer_method", "classify", "/accepts/0/extra/assetTransferMethod", "unsupported"),
    staticFinding("payment_requirements", "APO-CLS-007", "unsupported_payment_flow", "classify", "/accepts/0/extra/paymentFlow", "unsupported"),
    staticFinding("payment_requirements", "APO-CLS-011", "unsafe_understood_number", "classify", "/accepts/0/maxTimeoutSeconds", "unsupported"),
    staticFinding("payment_requirements", "APO-CLS-005", "unsupported_network_family", "classify", "/accepts/0/network", "unsupported"),
    staticFinding("payment_requirements", "APO-CLS-004", "unsupported_scheme", "classify", "/accepts/0/scheme", "unsupported"),
  ];
  assert.deepEqual(result.documents[0].findings, expectedFirst);
  assert.deepEqual(result.findings, [...expectedFirst, ...result.documents[1].findings]);
  assert.equal(result.findings.at(-1).source, "settlement_response");
  assert.equal(result.findings.at(-1).phase, "parse");
});

test("imported slash and tilde keys cannot inject unescaped JSON Pointer segments", () => {
  const result = inspectDocument(rawInput("payment_requirements", {
    x402Version: 2,
    resource: { "a/b": true, "m~n": true },
    accepts: [{
      ...supportedRequirement,
      "a/b": "inert",
      "m~n": "inert",
      extra: { assetTransferMethod: "permit2", "a/b": "inert", "m~n": "inert" },
    }],
  }));
  assert.deepEqual(result.findings, [
    staticFinding("payment_requirements", "APO-CLS-012", "no_supported_mechanism", "classify", null, "unsupported"),
    staticFinding("payment_requirements", "APO-CLS-006", "unsupported_asset_transfer_method", "classify", "/accepts/0/extra/assetTransferMethod", "unsupported"),
  ]);
  assert.equal(result.candidate.resource["a/b"], true);
  assert.equal(result.candidate.accepts[0]["m~n"], "inert");
  assert.equal(JSON.stringify(result.findings).includes("a/b"), false);
  assert.equal(JSON.stringify(result.findings).includes("m~n"), false);
});

test("internal JSON Pointer child segments escape tildes and slashes at runtime", async () => {
  const { childPointer } = await import("../dist/profiles/x402-v2.js");
  assert.equal(childPointer("/accepts/0", "a/b~c"), "/accepts/0/a~1b~0c");
});

test("different payload values are not compared across documents", () => {
  const result = inspectInteraction([
    rawInput("payment_requirements", supportedRequirement),
    rawInput("payment_authorisation", {
      x402Version: 2,
      accepted: { ...supportedRequirement, amount: "999999", network: "eip155:1", payTo: "0xdifferent" },
      payload: { signature: "unverified", authorization: { nonce: "different" } },
    }),
    rawInput("settlement_response", { success: false, transaction: "different", network: "eip155:137" }),
  ]);
  assert.deepEqual(result.documents.map((document) => document.classification.state), [
    "supported",
    "supported",
    "supported",
  ]);
  assert.deepEqual(result.findings, []);
  assert.equal(result.documents[0].candidate.amount, "1000");
  assert.equal(result.documents[1].candidate.accepted.amount, "999999");
});

test("repeated runs and shuffled object keys are byte-equivalent after normalised serialization", () => {
  const first = rawInput("payment_requirements", '{"scheme":"exact","network":"eip155:8453","amount":"1000","asset":"0x1","payTo":"0x2","maxTimeoutSeconds":60}');
  const shuffled = rawInput("payment_requirements", '{"maxTimeoutSeconds":60,"payTo":"0x2","asset":"0x1","amount":"1000","network":"eip155:8453","scheme":"exact"}');
  const fixedInputs = [supportedInput("resource_request"), first, supportedInput("fulfilment_response")];
  const baseline = normalisedSerialization(inspectInteraction(fixedInputs));
  assert.equal(normalisedSerialization(inspectInteraction(fixedInputs)), baseline);
  assert.equal(normalisedSerialization(inspectInteraction([supportedInput("resource_request"), shuffled, supportedInput("fulfilment_response")])), baseline);
  assert.deepEqual(inspectInteraction(fixedInputs).documents.map((document) => document.source), [
    "resource_request",
    "payment_requirements",
    "fulfilment_response",
  ]);
});

test("runtime locale and timezone changes do not affect normalized result bytes", () => {
  const keys = ["LANG", "LC_ALL", "TZ"];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const input = supportedInput("settlement_response");
  try {
    process.env.LANG = "en_US.UTF-8";
    process.env.LC_ALL = "en_US.UTF-8";
    process.env.TZ = "UTC";
    const expected = normalisedSerialization(inspectInteraction([input]));
    process.env.LANG = "tr_TR.UTF-8";
    process.env.LC_ALL = "tr_TR.UTF-8";
    process.env.TZ = "Pacific/Kiritimati";
    assert.equal(normalisedSerialization(inspectInteraction([input])), expected);
  } finally {
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key];
      else process.env[key] = before[key];
    }
  }
});

test("raw and base64 input bytes remain unchanged after inspection", () => {
  const inputs = [
    rawInput("resource_request", '{"method":"POST","url":"https://example.test"}'),
    asciiInput("payment_requirements", "e30=", "PAYMENT-REQUIRED"),
    asciiInput("settlement_response", "ww==", "PAYMENT-RESPONSE"),
  ];
  const before = inputs.map((input) => input.bytes.slice());
  inspectInteraction(inputs);
  for (let index = 0; index < inputs.length; index += 1) {
    assert.deepEqual(inputs[index].bytes, before[index]);
    assert.equal(Object.isFrozen(inputs[index].bytes), false);
  }
});

test("one document with exactly 1,000 findings retains the exact ordered set without a cap", () => {
  const result = inspectDocument(unsupportedRequirementsInput("payment_requirements", 999));
  const expected = expectedUnsupportedFindings("payment_requirements", 999);
  assert.equal(expected.length, 1_000);
  assert.deepEqual(result.findings, expected);
  assert.equal(result.findings.some((finding) => finding.ruleId === "APO-OUT-001"), false);
  assertNoVerdict(inspectInteraction([unsupportedRequirementsInput("payment_requirements", 999)]));
});

test("one document with 1,001 findings retains 999 and exposes only the reserved cap as item 1,000", () => {
  const result = inspectDocument(unsupportedRequirementsInput("payment_requirements", 1_000));
  const uncapped = expectedUnsupportedFindings("payment_requirements", 1_000);
  assert.equal(uncapped.length, 1_001);
  const expected = [...uncapped.slice(0, 999), capFinding("payment_requirements")];
  assert.deepEqual(result.findings, expected);
  assert.equal(result.findings.length, 1_000);
  assert.deepEqual(result.findings.at(-1), capFinding("payment_requirements"));
  assert.equal(result.findings.includes(uncapped[999]), false);
  assert.equal(result.findings.includes(uncapped[1_000]), false);
  assert.equal(result.classification.state, "recognised_unsupported");
  assert.equal(Object.hasOwn(result, "verdict"), false);
});

test("multiple documents with exactly 1,000 findings retain exact per-document and flattened sets", () => {
  const result = inspectInteraction([
    unsupportedRequirementsInput("payment_requirements", 998),
    rawInput("facilitator_response", {}),
  ]);
  const expectedFirst = expectedUnsupportedFindings("payment_requirements", 998);
  const expectedSecond = [staticFinding("facilitator_response", "APO-CLS-001", "unknown_shape", "classify", null, "unknown")];
  assert.equal(expectedFirst.length + expectedSecond.length, 1_000);
  assert.deepEqual(result.documents[0].findings, expectedFirst);
  assert.deepEqual(result.documents[1].findings, expectedSecond);
  assert.deepEqual(result.findings, [...expectedFirst, ...expectedSecond]);
  assert.equal(result.findings.some((finding) => finding.ruleId === "APO-OUT-001"), false);
  assertNoVerdict(result);
});

test("multiple documents with 1,001 findings cap at the triggering source and expose no later finding", () => {
  const result = inspectInteraction([
    unsupportedRequirementsInput("payment_requirements", 999),
    rawInput("facilitator_response", {}),
  ]);
  const first = expectedUnsupportedFindings("payment_requirements", 999);
  assert.equal(first.length + 1, 1_001);
  const retainedFirst = first.slice(0, 999);
  assert.deepEqual(result.documents[0].findings, retainedFirst);
  assert.deepEqual(result.documents[1].findings, [capFinding("facilitator_response")]);
  assert.deepEqual(result.findings, [...retainedFirst, capFinding("facilitator_response")]);
  assert.equal(result.findings.length, 1_000);
  assert.equal(result.findings.some((finding) => finding.ruleId === "APO-CLS-001"), false);
  assert.equal(result.findings.at(-1).source, "facilitator_response");
  assert.equal(result.documents[0].classification.state, "recognised_unsupported");
  assert.equal(result.documents[1].classification.state, "unknown");
  assertNoVerdict(result);
  assertDeepFrozen(result);
});
