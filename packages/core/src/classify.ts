import { isLosslessNumber } from "lossless-json";
import type {
  Classification,
  EvidenceRef,
  Finding,
  HttpPaymentHeader,
  JsonValue,
  MechanismClassification,
  SourceLabel,
} from "./contracts.js";
import {
  classifyRequirement,
  collectX402Shapes,
  hasOwn,
  isPlainObject,
  numericValue,
  type FindingHint,
  type X402ShapeMatch,
} from "./profiles/x402-v2.js";
import { RULES } from "./rules.js";

export interface ClassificationResult {
  readonly classification: Classification;
  readonly findings: readonly Finding[];
}

type ClassificationRuleId =
  | "APO-CLS-001"
  | "APO-CLS-002"
  | "APO-CLS-003"
  | "APO-CLS-008"
  | "APO-CLS-009"
  | "APO-CLS-010"
  | "APO-CLS-012"
  | FindingHint["ruleId"];

const expectedSourceKinds: Readonly<Record<SourceLabel, readonly Classification["kind"][]>> = {
  resource_request: ["local.resource_request"],
  payment_requirements: ["x402.payment_required", "x402.payment_requirements"],
  payment_authorisation: ["x402.payment_payload"],
  facilitator_response: ["x402.verify_response"],
  settlement_response: ["x402.settlement_response"],
  fulfilment_response: ["local.fulfilment_response"],
};

function makeFinding(source: SourceLabel, ruleId: ClassificationRuleId, pointer: string | null): Finding {
  const definition = RULES.find((rule) => rule.ruleId === ruleId);
  if (definition === undefined) throw new Error("Unknown classification rule");
  return {
    ruleId: definition.ruleId,
    messageKey: definition.messageKey,
    phase: definition.phase,
    source,
    pointer,
    effect: definition.effect,
  };
}

function declaredNumericVersion(candidate: JsonValue): 1 | 2 | "other" | null {
  if (!isPlainObject(candidate) || !hasOwn(candidate, "x402Version") || !isLosslessNumber(candidate.x402Version)) {
    return null;
  }
  const value = numericValue(candidate.x402Version);
  return value === 1 || value === 2 ? value : "other";
}

function commonVersion<T extends 1 | 2 | null>(matches: readonly X402ShapeMatch[], select: (match: X402ShapeMatch) => T): T | null {
  const first = select(matches[0] as X402ShapeMatch);
  return matches.every((match) => select(match) === first) ? first : null;
}

function evidenceFor(source: SourceLabel, matches: readonly X402ShapeMatch[]): readonly EvidenceRef[] {
  const pointers: string[] = [];
  for (const match of matches) {
    for (const pointer of match.evidence) {
      if (!pointers.includes(pointer)) pointers.push(pointer);
    }
  }
  return pointers.map((pointer) => ({ source, pointer }));
}

function headerMatchesKind(header: HttpPaymentHeader, match: X402ShapeMatch): boolean {
  switch (header) {
    case "PAYMENT-REQUIRED":
      return match.kind === "x402.payment_required" && match.shapeVersion === 2;
    case "PAYMENT-SIGNATURE":
      return match.kind === "x402.payment_payload" && match.shapeVersion === 2;
    case "PAYMENT-RESPONSE":
      return match.kind === "x402.settlement_response";
    case "X-PAYMENT":
      return match.kind === "x402.payment_payload" && match.shapeVersion === 1;
    case "X-PAYMENT-RESPONSE":
      return match.kind === "x402.settlement_response";
  }
}

function compareFindings(left: Finding, right: Finding): number {
  if (left.pointer === null && right.pointer !== null) return -1;
  if (left.pointer !== null && right.pointer === null) return 1;
  if (left.pointer !== null && right.pointer !== null && left.pointer !== right.pointer) {
    return left.pointer < right.pointer ? -1 : 1;
  }
  return left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0;
}

function sortAndDeduplicate(findings: readonly Finding[]): readonly Finding[] {
  const unique = new Map<string, Finding>();
  for (const finding of findings) {
    const key = JSON.stringify([finding.ruleId, finding.pointer]);
    if (!unique.has(key)) unique.set(key, finding);
  }
  return [...unique.values()].sort(compareFindings);
}

export function classifyCandidate(
  candidate: JsonValue,
  source: SourceLabel,
  header?: HttpPaymentHeader,
): ClassificationResult {
  const matches = collectX402Shapes(candidate);
  const findings: Finding[] = [];
  const legacyTransport = header === "X-PAYMENT" || header === "X-PAYMENT-RESPONSE";
  let classification: Classification;
  let selected: X402ShapeMatch | undefined;

  if (matches.length > 1) {
    classification = {
      state: "ambiguous",
      kind: "unknown",
      declaredVersion: commonVersion(matches, (match) => match.declaredVersion),
      shapeVersion: commonVersion(matches, (match) => match.shapeVersion),
      mechanisms: [],
      evidence: evidenceFor(source, matches),
    };
    findings.push(makeFinding(source, "APO-CLS-002", null));
  } else if (matches.length === 1) {
    selected = matches[0] as X402ShapeMatch;
    const mechanisms: MechanismClassification[] = [];
    if (selected.requirements !== undefined) {
      for (const entry of selected.requirements.entries) {
        const result = classifyRequirement(entry.value, entry.pointer, selected.requirements.requirementVersion);
        mechanisms.push(result.mechanism);
        for (const hint of result.findings) findings.push(makeFinding(source, hint.ruleId, hint.pointer));
      }
    }

    const supportedCount = mechanisms.filter((entry) => entry.state === "supported").length;
    let state: Classification["state"];
    if (selected.requirements === undefined) {
      state = selected.shapeVersion === 1 ? "recognised_unsupported" : "supported";
    } else if (supportedCount === mechanisms.length && mechanisms.length > 0) {
      state = "supported";
    } else if (supportedCount > 0) {
      state = "partially_supported";
    } else {
      state = "recognised_unsupported";
    }

    if (selected.requirements?.aggregateNoSupport === true && supportedCount === 0) {
      findings.push(makeFinding(source, "APO-CLS-012", null));
    }
    if (selected.shapeVersion === 1) {
      findings.push(makeFinding(
        source,
        "APO-CLS-003",
        selected.kind === "x402.payment_requirements" ? "" : "/x402Version",
      ));
    }

    classification = {
      state,
      kind: selected.kind,
      declaredVersion: selected.declaredVersion,
      shapeVersion: selected.shapeVersion,
      mechanisms,
      evidence: evidenceFor(source, [selected]),
    };
  } else if (source === "resource_request" || source === "fulfilment_response") {
    classification = {
      state: "supported",
      kind: source === "resource_request" ? "local.resource_request" : "local.fulfilment_response",
      declaredVersion: null,
      shapeVersion: null,
      mechanisms: [],
      evidence: [{ source, pointer: "" }],
    };
  } else {
    const declaredVersion = declaredNumericVersion(candidate);
    const unsupportedVersion = declaredVersion === 1 || declaredVersion === "other";
    classification = {
      state: unsupportedVersion || legacyTransport ? "recognised_unsupported" : "unknown",
      kind: "unknown",
      declaredVersion,
      shapeVersion: null,
      mechanisms: [],
      evidence: [],
    };
    if (unsupportedVersion) findings.push(makeFinding(source, "APO-CLS-003", "/x402Version"));
    else if (!legacyTransport) findings.push(makeFinding(source, "APO-CLS-001", null));
  }

  if (selected !== undefined) {
    if (!expectedSourceKinds[source].includes(selected.kind)) {
      findings.push(makeFinding(source, "APO-CLS-008", null));
    }
    if (header !== undefined && !headerMatchesKind(header, selected)) {
      findings.push(makeFinding(source, "APO-CLS-009", null));
    }
  }

  if (legacyTransport) {
    classification = { ...classification, state: "recognised_unsupported" };
    if (selected?.shapeVersion !== 1) findings.push(makeFinding(source, "APO-CLS-003", null));
  }

  if (isPlainObject(candidate) && hasOwn(candidate, "extensions") && matches.length > 0) {
    findings.push(makeFinding(source, "APO-CLS-010", "/extensions"));
  }

  return { classification, findings: sortAndDeduplicate(findings) };
}
