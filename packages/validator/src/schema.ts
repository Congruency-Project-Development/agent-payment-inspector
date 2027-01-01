import type {
  DocumentInspection,
  InteractionInspection,
} from "@congruency-project/agent-payment-inspector-core";
import { PROFILE_ID, PROFILE_REVISION } from "@congruency-project/agent-payment-inspector-core";
import type {
  InputDescriptor,
  SchemaOutcome,
  Stage2Finding,
  Stage2ValidationResult,
  ValidationOptions,
} from "./contracts.js";
import { resolveStage2ResourceLimits, parseRfc3339 } from "./lexemes.js";
import { evaluateEvidence } from "./conclusion.js";
import { mapStage1Findings } from "./stage1-mapping.js";
import { validateClassifiedDocument } from "./schema-x402-v2.js";
import {
  SCHEMA_VERSION,
  STAGE2_VECTOR_REVISION,
  VALIDATION_RULE_VERSION,
  VALIDATION_SCOPE,
  VALIDATOR_CONTRACT_VERSION,
} from "./versions.js";

function compareFindings(left: Stage2Finding, right: Stage2Finding): number {
  const leftPointer = left.pointer ?? "";
  const rightPointer = right.pointer ?? "";
  if (leftPointer !== rightPointer) return leftPointer < rightPointer ? -1 : 1;
  return left.ruleId < right.ruleId ? -1 : left.ruleId > right.ruleId ? 1 : 0;
}

function sourceDocuments(inspection: DocumentInspection | InteractionInspection): readonly DocumentInspection[] {
  return "documents" in inspection ? inspection.documents : [inspection];
}

export function validateSchemas(inspection: DocumentInspection | InteractionInspection): SchemaOutcome {
  const findings: Stage2Finding[] = [];
  const limitations = new Set<string>();
  const documents = sourceDocuments(inspection).map((document) => {
    const candidate = document.candidate;
    if (candidate !== undefined) {
      const validated = validateClassifiedDocument(document);
      // One document can hold more findings than a call accepts as arguments.
      for (const finding of validated.findings) findings.push(finding);
      for (const limitation of validated.limitations) limitations.add(limitation);
    }
    return {
      source: document.source,
      kind: document.classification.kind,
      ...(candidate === undefined ? {} : { candidate }),
    };
  });
  findings.sort(compareFindings);
  return { documents, findings, limitations: [...limitations].sort() };
}

export function createStage2ResultSkeleton(
  inspection: InteractionInspection,
  descriptors: readonly InputDescriptor[],
  options: ValidationOptions = {},
): Stage2ValidationResult {
  const resolvedLimits = resolveStage2ResourceLimits(options.limits);
  const schema = validateSchemas(inspection);
  const evaluationTime = options.evaluationTime === undefined
    ? { kind: "missing" } as const
    : (() => {
        const parsed = parseRfc3339(options.evaluationTime);
        return parsed === null
          ? { kind: "invalid" } as const
          : { kind: "supplied" as const, rfc3339: parsed.rfc3339, unixSeconds: parsed.unixSeconds.toString() };
      })();
  return {
    contractVersion: VALIDATOR_CONTRACT_VERSION,
    profileId: inspection.profileId ?? PROFILE_ID,
    profileRevision: inspection.profileRevision ?? PROFILE_REVISION,
    schemaVersion: SCHEMA_VERSION,
    ruleVersion: VALIDATION_RULE_VERSION,
    vectorRevision: STAGE2_VECTOR_REVISION,
    scope: VALIDATION_SCOPE,
    conclusion: "CANNOT_DETERMINE",
    inputDigests: descriptors,
    evaluationTime,
    stage1: inspection,
    checks: [],
    findings: [...mapStage1Findings(inspection.findings), ...schema.findings],
    missingEvidence: [],
    replayIndicators: [],
    timeline: [],
    limitations: schema.limitations,
    resolvedLimits,
  };
}

export function createStage2EvidenceResult(
  inspection: InteractionInspection,
  descriptors: readonly InputDescriptor[],
  options: ValidationOptions = {},
): Stage2ValidationResult {
  const base = createStage2ResultSkeleton(inspection, descriptors, options);
  const resolvedLimits = base.resolvedLimits;
  const schema = validateSchemas(inspection);
  const evaluated = evaluateEvidence(
    inspection,
    schema,
    base.evaluationTime,
    resolvedLimits,
    [...mapStage1Findings(inspection.findings), ...schema.findings],
  );
  return {
    ...base,
    conclusion: evaluated.conclusion,
    checks: evaluated.checks,
    findings: evaluated.findings,
    missingEvidence: evaluated.missingEvidence,
    replayIndicators: evaluated.replayIndicators,
    timeline: evaluated.timeline,
    limitations: evaluated.limitations,
  };
}
