import type * as Stage1 from "@congruency-project/agent-payment-inspector-core";

export type OverallConclusion = "VALID" | "INVALID" | "CANNOT_DETERMINE";
export type CheckStatus = "PASS" | "FAIL" | "UNKNOWN";
export type FindingEffect = "INVALID" | "CANNOT_DETERMINE" | "NONE";

export interface Stage2ResourceLimits {
  readonly maxRequirementEntries: number;
  readonly maxValidationFindings: number;
  readonly maxTimelineEntries: number;
  readonly maxExportBytes: number;
}

export interface ValidationOptions {
  readonly evaluationTime?: string;
  readonly stage1Limits?: Partial<Stage1.ResourceLimits>;
  readonly limits?: Partial<Stage2ResourceLimits>;
}

export interface DocumentSchemaResult {
  readonly source: Stage1.SourceLabel;
  readonly kind: Stage1.PayloadKind;
  readonly candidate?: Stage1.JsonValue;
}

export interface SchemaOutcome {
  readonly documents: readonly DocumentSchemaResult[];
  readonly findings: readonly Stage2Finding[];
  readonly limitations: readonly string[];
}

export interface InputDescriptor {
  readonly source: Stage1.SourceLabel;
  readonly encoding: "utf8-json" | "base64-json";
  readonly header?: Stage1.HttpPaymentHeader;
  readonly suppliedSha256: string;
}

export interface ValidationCheck {
  readonly checkId: string;
  readonly category: "schema" | "resource" | "amount" | "asset" | "network" | "recipient" | "signature" | "expiry" | "declared_response" | "replay";
  readonly status: CheckStatus;
  readonly findingIds: readonly string[];
}

export interface Stage2Finding {
  readonly findingId: string;
  readonly ruleId: string;
  readonly messageKey: string;
  readonly effect: FindingEffect;
  readonly source: Stage1.SourceLabel | null;
  readonly pointer: string | null;
  readonly evidence: readonly Stage1.EvidenceRef[];
}

export interface MissingEvidence {
  readonly evidenceId: string;
  readonly category: string;
  readonly affectedCheckIds: readonly string[];
  readonly blocksValid: boolean;
  readonly consequence: string;
}

export interface ReplayIndicator {
  readonly kind: "exact_duplicate_requirement" | "exact_duplicate_candidate" | "historical_replay_not_evaluated";
  readonly scope: "supplied_interaction_only" | "historical_unavailable";
  readonly status: "PRESENT" | "UNKNOWN";
  readonly evidence: readonly Stage1.EvidenceRef[];
}

export interface TimelineEntry {
  readonly eventId: string;
  readonly source: Stage1.SourceLabel;
  readonly category: "evidence_supplied" | "validity_boundary" | "local_observation";
  readonly evidence: Stage1.EvidenceRef;
  readonly timestamp: string | null;
  readonly unixSeconds: string | null;
  readonly order: { readonly kind: "timestamp"; readonly tieBreaker: string } | { readonly kind: "unknown"; readonly inputIndex: number };
}

export interface Stage2ValidationResult {
  readonly contractVersion: string;
  readonly profileId: string;
  readonly profileRevision: string;
  readonly schemaVersion: string;
  readonly ruleVersion: string;
  readonly vectorRevision: string;
  readonly scope: string;
  readonly conclusion: OverallConclusion;
  readonly inputDigests: readonly InputDescriptor[];
  readonly evaluationTime: { readonly kind: "missing" } | { readonly kind: "invalid" } | { readonly kind: "supplied"; readonly rfc3339: string; readonly unixSeconds: string };
  readonly stage1: Stage1.InteractionInspection;
  readonly checks: readonly ValidationCheck[];
  readonly findings: readonly Stage2Finding[];
  readonly missingEvidence: readonly MissingEvidence[];
  readonly replayIndicators: readonly ReplayIndicator[];
  readonly timeline: readonly TimelineEntry[];
  readonly limitations: readonly string[];
  readonly resolvedLimits: Stage2ResourceLimits;
}

export interface DiagnosticExport {
  readonly exportSchemaVersion: string;
  readonly redactionPolicyVersion: string;
  readonly validatorContractVersion: string;
  readonly profileId: string;
  readonly profileRevision: string;
  readonly schemaVersion: string;
  readonly ruleVersion: string;
  readonly vectorRevision: string;
  readonly scope: string;
  readonly conclusion: OverallConclusion;
  readonly inputs: readonly InputDescriptor[];
  readonly checks: readonly ValidationCheck[];
  readonly classifications: readonly {
    readonly source: Stage1.SourceLabel;
    readonly state: Stage1.Classification["state"];
    readonly kind: Stage1.PayloadKind;
    readonly declaredVersion: Stage1.Classification["declaredVersion"];
    readonly shapeVersion: Stage1.Classification["shapeVersion"];
  }[];
  readonly findings: readonly {
    readonly origin: "stage1" | "stage2";
    readonly ruleId: string;
    readonly messageKey: string;
    readonly effect: string;
    readonly source: Stage1.SourceLabel | null;
    readonly pointer: string | null;
  }[];
  readonly missingEvidence: readonly MissingEvidence[];
  readonly replayIndicators: readonly {
    readonly kind: ReplayIndicator["kind"];
    readonly scope: ReplayIndicator["scope"];
    readonly status: ReplayIndicator["status"];
  }[];
  readonly evaluationTime: Stage2ValidationResult["evaluationTime"];
  readonly timeline: readonly {
    readonly source: Stage1.SourceLabel;
    readonly category: TimelineEntry["category"];
    readonly orderKind: TimelineEntry["order"]["kind"];
    readonly timestampState: "known" | "unknown";
  }[];
  readonly limitations: readonly string[];
  readonly exportSha256: string;
}

export interface ParsedIntegerLexeme {
  readonly lexeme: string;
  readonly value: bigint;
}

export interface ParsedRfc3339 {
  readonly rfc3339: string;
  readonly unixSeconds: bigint;
}
