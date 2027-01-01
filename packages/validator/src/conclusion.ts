import type { InteractionInspection } from "@congruency-project/agent-payment-inspector-core";
import type {
  OverallConclusion,
  SchemaOutcome,
  Stage2Finding,
  Stage2ResourceLimits,
  Stage2ValidationResult,
  ValidationCheck,
} from "./contracts.js";
import { evaluateMissingEvidence } from "./evidence.js";
import { evaluateRelationships } from "./relationships.js";
import { evaluateReplay } from "./replay.js";
import { evaluateTimeline } from "./timeline.js";

export interface EvidenceEvaluationResult {
  readonly checks: readonly ValidationCheck[];
  readonly findings: readonly Stage2Finding[];
  readonly missingEvidence: readonly import("./contracts.js").MissingEvidence[];
  readonly replayIndicators: readonly import("./contracts.js").ReplayIndicator[];
  readonly timeline: readonly import("./contracts.js").TimelineEntry[];
  readonly limitations: readonly string[];
  readonly conclusion: OverallConclusion;
}

type MutableCheck = {
  readonly checkId: string;
  readonly category: ValidationCheck["category"];
  status: ValidationCheck["status"];
  findingIds: string[];
};

const definitions = [
  ["schema_validation", "schema"],
  ["accepted_requirement", "resource"],
  ["resource_consistency", "resource"],
  ["amount_consistency", "amount"],
  ["asset_consistency", "asset"],
  ["network_consistency", "network"],
  ["recipient_consistency", "recipient"],
  ["payer_consistency", "recipient"],
  ["signature_consistency", "signature"],
  ["authorization_window", "expiry"],
  ["evaluation_time", "expiry"],
  ["declared_responses", "declared_response"],
  ["replay_scope", "replay"],
] as const;

// A scheme, network, transfer method or payment flow that this tool does not support.
const unsupportedOfferRules: ReadonlySet<string> = new Set(["APO-CLS-004", "APO-CLS-005", "APO-CLS-006", "APO-CLS-007"]);

function effectRank(effect: Stage2Finding["effect"]): number {
  return effect === "INVALID" ? 0 : effect === "CANNOT_DETERMINE" ? 1 : 2;
}

export function evaluateEvidence(
  inspection: InteractionInspection,
  schema: SchemaOutcome,
  evaluationTime: Stage2ValidationResult["evaluationTime"],
  limits: Stage2ResourceLimits,
  suppliedFindings: readonly Stage2Finding[],
): EvidenceEvaluationResult {
  const missing = evaluateMissingEvidence(inspection, evaluationTime);
  const relationships = evaluateRelationships(inspection, evaluationTime, limits);
  const replay = evaluateReplay(inspection);
  const timeline = evaluateTimeline(inspection, limits);
  // Once the payment matches a supported offer, the server's other offers cannot change what was signed. They are
  // reported as not checked. Without that match they keep blocking, and so does an unsupported accepted offer.
  let otherOffers = false;
  const baseFindings = suppliedFindings.map((finding): Stage2Finding => {
    if (!relationships.acceptedOfferMatched || finding.source !== "payment_requirements"
      || !unsupportedOfferRules.has(finding.ruleId) || !finding.pointer?.startsWith("/accepts/")) return finding;
    otherOffers = true;
    return { ...finding, effect: "NONE" };
  });
  const findingChecks: Record<string, string[]> = {
    schema_validation: baseFindings.map((finding) => finding.findingId),
  };
  for (const part of [missing, relationships, replay, timeline]) {
    for (const [checkId, findingIds] of Object.entries(part.findingChecks)) {
      const target = (findingChecks[checkId] ??= []);
      for (const findingId of findingIds) target.push(findingId);
    }
  }
  const limitations = new Set<string>([
    "evidence_consistency_only",
    ...schema.limitations,
    ...missing.limitations,
    ...relationships.limitations,
    ...replay.limitations,
    ...timeline.limitations,
  ]);
  if (otherOffers) limitations.add("other_offers_not_checked");
  const allFindings = [
    ...baseFindings,
    ...missing.findings,
    ...relationships.findings,
    ...replay.findings,
    ...timeline.findings,
  ];
  let findings = allFindings;
  if (allFindings.length > limits.maxValidationFindings) {
    findings = [...allFindings].sort((left, right) => {
      const rank = effectRank(left.effect) - effectRank(right.effect);
      if (rank !== 0) return rank;
      return left.findingId < right.findingId ? -1 : left.findingId > right.findingId ? 1 : 0;
    });
    findings = [
      ...findings.slice(0, limits.maxValidationFindings - 1),
      {
        findingId: "conclusion-interaction-APO-LIM-002-null",
        ruleId: "APO-LIM-002",
        messageKey: "validation_finding_limit_exceeded",
        effect: "CANNOT_DETERMINE",
        source: null,
        pointer: null,
        evidence: [],
      },
    ];
    limitations.add("validation_finding_limit_exceeded");
  }
  const retained = new Set(findings.map((finding) => finding.findingId));
  const checks: MutableCheck[] = definitions.map(([checkId, category]) => ({
    checkId,
    category,
    status: "PASS",
    findingIds: (findingChecks[checkId] ?? []).filter((findingId) => retained.has(findingId)),
  }));
  const worstRanks = new Map<string, number>();
  for (const finding of allFindings) {
    const rank = effectRank(finding.effect);
    worstRanks.set(finding.findingId, Math.min(rank, worstRanks.get(finding.findingId) ?? rank));
  }
  for (const check of checks) {
    let worst = effectRank("NONE");
    for (const findingId of findingChecks[check.checkId] ?? []) worst = Math.min(worst, worstRanks.get(findingId) ?? worst);
    if (worst === effectRank("INVALID")) check.status = "FAIL";
    else if (worst === effectRank("CANNOT_DETERMINE")) check.status = "UNKNOWN";
  }
  const declared = checks.find((check) => check.checkId === "declared_responses") as MutableCheck;
  const hasDeclaredResponse = inspection.documents.some((document) => (
    (document.source === "facilitator_response" || document.source === "settlement_response")
    && document.candidate !== undefined
  ));
  if (declared.status === "PASS" && !hasDeclaredResponse) declared.status = "UNKNOWN";
  const signatureCheck = checks.find((check) => check.checkId === "signature_consistency") as MutableCheck;
  if (relationships.signature === "not_evaluated") signatureCheck.status = "UNKNOWN";
  const replayCheck = checks.find((check) => check.checkId === "replay_scope") as MutableCheck;
  replayCheck.status = "UNKNOWN";

  const conclusion: OverallConclusion = allFindings.some((finding) => finding.effect === "INVALID")
    ? "INVALID"
    // VALID always needs a signature that was checked and matched, whatever the other rules found.
    : signatureCheck.status !== "PASS" || findings.some((finding) => finding.effect === "CANNOT_DETERMINE")
      ? "CANNOT_DETERMINE"
      : "VALID";
  return {
    checks,
    findings,
    missingEvidence: [...missing.missingEvidence, ...relationships.missingEvidence],
    replayIndicators: replay.indicators,
    timeline: timeline.entries,
    limitations: [...limitations].sort(),
    conclusion,
  };
}
