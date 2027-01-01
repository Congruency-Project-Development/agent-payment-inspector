import { classifyCandidate } from "./classify.js";
import type {
  Classification,
  DocumentInspection,
  Finding,
  InputDocument,
  InteractionInspection,
  JsonValue,
  ResourceLimits,
  SourceLabel,
} from "./contracts.js";
import { decodeInputDocument } from "./input.js";
import { preflightJson } from "./json-bounds.js";
import { parseJson } from "./json-parse.js";
import { resolveResourceLimits } from "./limits.js";
import { PROFILE_ID, PROFILE_REVISION, RULE_VERSION, RULES } from "./rules.js";

interface AggregateState {
  readonly sources: Set<SourceLabel>;
  encodedBytes: number;
  decodedBytes: number;
}

const phases: Readonly<Record<Finding["phase"], number>> = {
  envelope: 0,
  bounds: 1,
  parse: 2,
  classify: 3,
  output: 4,
};

function finding(source: SourceLabel, ruleId: string): Finding {
  const definition = RULES.find((rule) => rule.ruleId === ruleId);
  if (definition === undefined) throw new Error("Unknown inspection rule");
  return {
    ruleId: definition.ruleId,
    messageKey: definition.messageKey,
    phase: definition.phase,
    source,
    pointer: null,
    effect: definition.effect,
  };
}

function notRunClassification(): Classification {
  return {
    state: "not_run",
    kind: "unknown",
    declaredVersion: null,
    shapeVersion: null,
    mechanisms: [],
    evidence: [],
  };
}

function compareFindings(left: Finding, right: Finding): number {
  const phaseDifference = phases[left.phase] - phases[right.phase];
  if (phaseDifference !== 0) return phaseDifference;
  if (left.pointer === null && right.pointer !== null) return -1;
  if (left.pointer !== null && right.pointer === null) return 1;
  if (left.pointer !== null && right.pointer !== null && left.pointer !== right.pointer) {
    return left.pointer < right.pointer ? -1 : 1;
  }
  return left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0;
}

function unsuccessfulDocument(
  input: InputDocument,
  limits: ResourceLimits,
  parseStatus: DocumentInspection["parseStatus"],
  failure: Finding,
): DocumentInspection {
  return {
    profileId: PROFILE_ID,
    profileRevision: PROFILE_REVISION,
    ruleVersion: RULE_VERSION,
    source: input.source,
    parseStatus,
    classification: failure.effect === "unsupported"
      ? { ...notRunClassification(), state: "recognised_unsupported" }
      : notRunClassification(),
    findings: [failure],
    resolvedLimits: limits,
  };
}

function parsedDocument(
  input: InputDocument,
  limits: ResourceLimits,
  candidate: JsonValue,
  classification: Classification,
  findings: readonly Finding[],
): DocumentInspection {
  return {
    profileId: PROFILE_ID,
    profileRevision: PROFILE_REVISION,
    ruleVersion: RULE_VERSION,
    source: input.source,
    parseStatus: "parsed",
    candidate,
    classification,
    findings: [...findings].sort(compareFindings),
    resolvedLimits: limits,
  };
}

function decodeFailureStatus(ruleId: string): DocumentInspection["parseStatus"] {
  if (ruleId === "APO-ENV-001" || ruleId === "APO-ENV-002") return "limit_exceeded";
  if (ruleId === "APO-ENV-007") return "not_run";
  return "malformed";
}

function inspectOne(
  input: InputDocument,
  limits: ResourceLimits,
  index: number,
  aggregate?: AggregateState,
): DocumentInspection {
  if (aggregate !== undefined) {
    if (index >= limits.maxDocuments) {
      return unsuccessfulDocument(input, limits, "limit_exceeded", finding(input.source, "APO-ENV-005"));
    }
    if (aggregate.sources.has(input.source)) {
      return unsuccessfulDocument(input, limits, "not_run", finding(input.source, "APO-ENV-006"));
    }
    aggregate.sources.add(input.source);
    aggregate.encodedBytes += input.bytes.length;
    if (aggregate.encodedBytes > limits.maxTotalEncodedBytes) {
      return unsuccessfulDocument(input, limits, "limit_exceeded", finding(input.source, "APO-ENV-003"));
    }
  }

  const decoded = decodeInputDocument(input, limits);
  if (!decoded.ok) {
    return unsuccessfulDocument(input, limits, decodeFailureStatus(decoded.finding.ruleId), decoded.finding);
  }

  if (aggregate !== undefined) {
    aggregate.decodedBytes += decoded.decodedBytes;
    if (aggregate.decodedBytes > limits.maxTotalDecodedBytes) {
      return unsuccessfulDocument(input, limits, "limit_exceeded", finding(input.source, "APO-ENV-004"));
    }
  }

  const boundsFailure = preflightJson(decoded.text, input.source, limits);
  if (boundsFailure !== null) {
    const status = boundsFailure.phase === "bounds" ? "limit_exceeded" : "malformed";
    return unsuccessfulDocument(input, limits, status, boundsFailure);
  }

  const parsed = parseJson(decoded.text, input.source);
  if (!parsed.ok) return unsuccessfulDocument(input, limits, "malformed", parsed.finding);

  const classified = classifyCandidate(parsed.value, input.source, input.header);
  return parsedDocument(input, limits, parsed.value, classified.classification, classified.findings);
}

function applyFindingCap(
  documents: readonly DocumentInspection[],
  maximum: number,
): readonly DocumentInspection[] {
  const total = documents.reduce((sum, document) => sum + document.findings.length, 0);
  if (total <= maximum) return documents;

  let cumulative = 0;
  const triggeringIndex = documents.findIndex((document) => {
    cumulative += document.findings.length;
    return cumulative > maximum;
  });
  let remaining = maximum - 1;
  return documents.map((document, index) => {
    if (index > triggeringIndex) return { ...document, findings: [] };
    const retained = [...document.findings.slice(0, remaining)];
    remaining -= retained.length;
    if (index === triggeringIndex) retained.push(finding(document.source, "APO-OUT-001"));
    return { ...document, findings: retained };
  });
}

function deepFreeze<T>(value: T, seen = new Set<object>()): T {
  if (value === null || typeof value !== "object") return value;
  const object = value as object;
  if (seen.has(object)) return value;
  seen.add(object);
  for (const child of Object.values(object)) deepFreeze(child, seen);
  return Object.freeze(value);
}

export function inspectDocument(
  input: InputDocument,
  overrides?: Partial<ResourceLimits>,
): DocumentInspection {
  const limits = resolveResourceLimits(overrides);
  const [document] = applyFindingCap([inspectOne(input, limits, 0)], limits.maxFindings);
  return deepFreeze(document as DocumentInspection);
}

export function inspectInteraction(
  inputs: readonly InputDocument[],
  overrides?: Partial<ResourceLimits>,
): InteractionInspection {
  const limits = resolveResourceLimits(overrides);
  const aggregate: AggregateState = { sources: new Set(), encodedBytes: 0, decodedBytes: 0 };
  const inspected = Array.from(inputs, (input, index) => inspectOne(input, limits, index, aggregate));
  const documents = applyFindingCap(inspected, limits.maxFindings);
  return deepFreeze({
    profileId: PROFILE_ID,
    profileRevision: PROFILE_REVISION,
    ruleVersion: RULE_VERSION,
    documents,
    findings: documents.flatMap((document) => [...document.findings]),
    resolvedLimits: limits,
  });
}
