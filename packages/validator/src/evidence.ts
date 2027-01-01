import type { DocumentInspection, InteractionInspection } from "@congruency-project/agent-payment-inspector-core";
import type {
  MissingEvidence,
  Stage2Finding,
  Stage2ValidationResult,
} from "./contracts.js";

export type FindingCheckMap = Readonly<Record<string, readonly string[]>>;

export interface EvidenceEvaluation {
  readonly findings: readonly Stage2Finding[];
  readonly findingChecks: FindingCheckMap;
  readonly limitations: readonly string[];
  readonly missingEvidence: readonly MissingEvidence[];
}

type MutableEvaluation = {
  findings: Stage2Finding[];
  findingChecks: Record<string, string[]>;
  limitations: Set<string>;
  missingEvidence: MissingEvidence[];
};

export function addFinding(
  evaluation: { findings: Stage2Finding[]; findingChecks: Record<string, string[]> },
  checkIds: readonly string[],
  finding: Stage2Finding,
): void {
  evaluation.findings.push(finding);
  for (const checkId of checkIds) {
    (evaluation.findingChecks[checkId] ??= []).push(finding.findingId);
  }
}

function requiredSourceAffected(source: string): readonly string[] {
  switch (source) {
    case "resource_request":
      return ["schema_validation", "resource_consistency"];
    case "payment_requirements":
      return ["schema_validation", "accepted_requirement", "amount_consistency", "asset_consistency", "network_consistency", "recipient_consistency"];
    case "payment_authorisation":
      return ["schema_validation", "accepted_requirement", "amount_consistency", "asset_consistency", "network_consistency", "recipient_consistency", "payer_consistency", "authorization_window"];
    default:
      return ["schema_validation"];
  }
}

function hasUsableCandidate(document: DocumentInspection | undefined, kind: DocumentInspection["classification"]["kind"]): boolean {
  return document?.candidate !== undefined
    && document.classification.kind === kind
    && (document.classification.state === "supported" || document.classification.state === "partially_supported");
}

function missing(
  evaluation: MutableEvaluation,
  ruleId: string,
  messageKey: string,
  effect: Stage2Finding["effect"],
  source: Stage2Finding["source"],
  category: string,
  affectedCheckIds: readonly string[],
  blocksValid: boolean,
): void {
  const evidenceId = `evidence-${source ?? "interaction"}-${category}${ruleId === "APO-EVD-005" ? `-${affectedCheckIds.join("-")}` : ""}`;
  const finding: Stage2Finding = {
    findingId: evidenceId,
    ruleId,
    messageKey,
    effect,
    source,
    pointer: null,
    evidence: [],
  };
  addFinding(evaluation, affectedCheckIds, finding);
  evaluation.missingEvidence.push({
    evidenceId,
    category,
    affectedCheckIds,
    blocksValid,
    consequence: messageKey,
  });
  evaluation.limitations.add(messageKey);
}

export function evaluateMissingEvidence(
  inspection: InteractionInspection,
  evaluationTime: Stage2ValidationResult["evaluationTime"],
): EvidenceEvaluation {
  const evaluation: MutableEvaluation = {
    findings: [],
    findingChecks: {},
    limitations: new Set<string>(),
    missingEvidence: [],
  };
  const required = [
    ["resource_request", "local.resource_request"],
    ["payment_requirements", "x402.payment_required"],
    ["payment_authorisation", "x402.payment_payload"],
  ] as const;
  for (const [source, kind] of required) {
    const document = inspection.documents.find((entry) => entry.source === source);
    if (document === undefined) {
      missing(evaluation, "APO-EVD-001", "required_document_missing", "CANNOT_DETERMINE", source, "required_document", requiredSourceAffected(source), true);
      continue;
    }
    const alternatives = source === "payment_requirements"
      ? document.classification.kind === "x402.payment_requirements"
      : false;
    if (!hasUsableCandidate(document, kind) && !alternatives) {
      missing(evaluation, "APO-EVD-002", "required_candidate_unavailable", "CANNOT_DETERMINE", source, "required_candidate", requiredSourceAffected(source), true);
    }
  }
  const requirements = inspection.documents.find((entry) => entry.source === "payment_requirements");
  if (hasUsableCandidate(requirements, "x402.payment_requirements")) {
    // A standalone offer names no resource, so a mismatch with the server's own resource would stay invisible.
    missing(evaluation, "APO-EVD-009", "server_resource_not_supplied", "NONE", "payment_requirements", "server_resource", ["resource_consistency"], false);
  }
  if (evaluationTime.kind === "missing") {
    missing(evaluation, "APO-EVD-003", "evaluation_time_missing", "CANNOT_DETERMINE", null, "evaluation_time", ["evaluation_time", "authorization_window"], true);
  } else if (evaluationTime.kind === "invalid") {
    missing(evaluation, "APO-EVD-004", "evaluation_time_unusable", "CANNOT_DETERMINE", null, "evaluation_time", ["evaluation_time", "authorization_window"], true);
  }

  const optional = [
    ["facilitator_response", "x402.verify_response", "APO-EVD-006", "verification_evidence_absent", "verification_evidence"],
    ["settlement_response", "x402.settlement_response", "APO-EVD-007", "settlement_evidence_absent", "settlement_evidence"],
    ["fulfilment_response", "local.fulfilment_response", "APO-EVD-008", "fulfilment_evidence_absent", "fulfilment_evidence"],
  ] as const;
  for (const [source, kind, ruleId, messageKey, category] of optional) {
    const document = inspection.documents.find((entry) => entry.source === source);
    if (!hasUsableCandidate(document, kind)) {
      missing(evaluation, ruleId, messageKey, "NONE", source, category, ["declared_responses"], false);
    }
  }
  return { ...evaluation, limitations: [...evaluation.limitations].sort() };
}

export function missingComparisonOperand(
  evaluation: {
    findings: Stage2Finding[];
    findingChecks: Record<string, string[]>;
    limitations: Set<string>;
    missingEvidence: MissingEvidence[];
  },
  source: Stage2Finding["source"],
  category: string,
  affectedCheckIds: readonly string[],
): void {
  missing(evaluation, "APO-EVD-005", "comparison_operand_missing", "CANNOT_DETERMINE", source, category, affectedCheckIds, true);
}
