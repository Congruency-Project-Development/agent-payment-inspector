import { PROFILE_ID, PROFILE_REVISION, RULES } from "@congruency-project/agent-payment-inspector-core";
import type { DiagnosticExport, MissingEvidence, Stage2Finding, Stage2ValidationResult, ValidationCheck } from "./contracts.js";
import { parseRfc3339, resolveStage2ResourceLimits } from "./lexemes.js";
import {
  EXPORT_SCHEMA_VERSION,
  REDACTION_POLICY_VERSION,
  SCHEMA_VERSION,
  STAGE2_VECTOR_REVISION,
  VALIDATION_RULE_VERSION,
  VALIDATION_SCOPE,
  VALIDATOR_CONTRACT_VERSION,
} from "./versions.js";

const encoder = new TextEncoder();
const sources = new Set([
  "resource_request",
  "payment_requirements",
  "payment_authorisation",
  "facilitator_response",
  "settlement_response",
  "fulfilment_response",
]);
const headers = new Set(["PAYMENT-REQUIRED", "PAYMENT-SIGNATURE", "PAYMENT-RESPONSE", "X-PAYMENT", "X-PAYMENT-RESPONSE"]);
const states = new Set(["supported", "partially_supported", "recognised_unsupported", "unknown", "ambiguous", "not_run"]);
const kinds = new Set([
  "x402.payment_required",
  "x402.payment_requirements",
  "x402.payment_payload",
  "x402.verify_response",
  "x402.settlement_response",
  "local.resource_request",
  "local.fulfilment_response",
  "unknown",
]);
const checkCategories: Readonly<Record<string, ValidationCheck["category"]>> = Object.freeze({
  schema_validation: "schema",
  accepted_requirement: "resource",
  resource_consistency: "resource",
  amount_consistency: "amount",
  asset_consistency: "asset",
  network_consistency: "network",
  recipient_consistency: "recipient",
  payer_consistency: "recipient",
  signature_consistency: "signature",
  authorization_window: "expiry",
  evaluation_time: "expiry",
  declared_responses: "declared_response",
  replay_scope: "replay",
});
const missingCategories = new Set([
  "required_document",
  "required_candidate",
  "evaluation_time",
  "comparison_operand",
  "verification_evidence",
  "settlement_evidence",
  "fulfilment_evidence",
  "server_resource",
]);
const messageKeys: ReadonlySet<string> = new Set([
  // Every inspection rule has a fixed key, so the export can always give the reason for a result.
  ...RULES.map((rule) => rule.messageKey),
  "required_property_missing",
  "wrong_json_type",
  "noncanonical_decimal",
  "evm_encoding_invalid",
  "http_resource_invalid",
  "timestamp_invalid",
  "empty_accepts",
  "required_eip3009_extra_missing",
  "extension_uninterpreted",
  "unknown_property_uninterpreted",
  "response_shape_inconsistent",
  "signature_form_unsupported",
  "accepted_not_offered",
  "resource_mismatch",
  "amount_mismatch",
  "asset_mismatch",
  "network_mismatch",
  "recipient_mismatch",
  "payer_mismatch",
  "authorization_window_invalid",
  "authorization_window_exceeds_timeout",
  "authorization_not_yet_valid",
  "authorization_expired",
  "verify_declared_invalid",
  "settlement_declared_failed",
  "settlement_pending",
  "required_document_missing",
  "required_candidate_unavailable",
  "evaluation_time_missing",
  "evaluation_time_unusable",
  "comparison_operand_missing",
  "zero_address_rejected",
  "signature_signer_mismatch",
  "signature_not_canonical",
  "signature_recovery_id_converted",
  "known_extension_not_checked",
  "verification_evidence_absent",
  "settlement_evidence_absent",
  "fulfilment_evidence_absent",
  "server_resource_not_supplied",
  "exact_duplicate_requirement",
  "exact_duplicate_candidate",
  "historical_replay_not_evaluated",
  "requirement_entry_limit_exceeded",
  "validation_finding_limit_exceeded",
  "timeline_limit_exceeded",
]);
const staticLimitations = new Set([
  ...messageKeys,
  "evidence_consistency_only",
  "signature_not_verified",
  "signature_checked_offline_only",
  "other_offers_not_checked",
  "declared_outcomes_are_supplied_claims",
  "pointer_redacted",
]);
const exactPointers = new Set([
  "",
  "/accepts",
  "/accepted",
  "/payload",
  "/payload/signature",
  "/payload/authorization",
  "/resource",
  "/url",
  "/method",
  "/timestamp",
  "/x402Version",
  "/error",
  "/extensions",
  "/extensions/bazaar",
  "/extensions/builder-code",
  "/extensions/offer-receipt",
  "/extensions/payment-identifier",
  "/isValid",
  "/reason",
  "/message",
  "/payer",
  "/extra",
  "/success",
  "/transaction",
  "/network",
  "/errorReason",
  "/amount",
  "/scheme",
  "/asset",
  "/payTo",
  "/maxTimeoutSeconds",
  "/extra/name",
  "/extra/version",
]);
const index = "(?:0|[1-9][0-9]{0,3})";
const pointerPatterns = [
  new RegExp(`^/accepts/${index}(?:/(?:scheme|network|amount|asset|payTo|maxTimeoutSeconds|extra(?:/(?:name|version|assetTransferMethod|paymentFlow))?))?$`),
  new RegExp(`^/accepted/(?:scheme|network|amount|asset|payTo|maxTimeoutSeconds|extra(?:/(?:name|version))?)$`),
  new RegExp(`^/payload/authorization/(?:from|to|value|validAfter|validBefore|nonce)$`),
  new RegExp(`^/resource/(?:url|description|mimeType|serviceName|tags(?:/${index})?|iconUrl)$`),
];
const sealed = new WeakMap<object, { readonly maxExportBytes: number }>();

function knownPointer(pointer: string | null): string | null {
  if (pointer === null || exactPointers.has(pointer)) return pointer;
  if (pointer.length > 256 || /%(?:[0-9a-fA-F]{2})?|__proto__|prototype|constructor/.test(pointer)) return null;
  return pointerPatterns.some((pattern) => pattern.test(pointer)) ? pointer : null;
}

function reconstructedEvidenceId(evidence: MissingEvidence): string | null {
  const idPrefix = /^evidence-(interaction|resource_request|payment_requirements|payment_authorisation|facilitator_response|settlement_response|fulfilment_response)-/.exec(evidence.evidenceId);
  if (idPrefix === null || !missingCategories.has(evidence.category) || !messageKeys.has(evidence.consequence)) return null;
  const affectedCheckIds = evidence.affectedCheckIds.filter((checkId) => Object.hasOwn(checkCategories, checkId));
  const expectedId = `evidence-${idPrefix[1]}-${evidence.category}${evidence.consequence === "comparison_operand_missing" ? `-${affectedCheckIds.join("-")}` : ""}`;
  return evidence.evidenceId === expectedId ? expectedId : null;
}

function safeFindingId(finding: Stage2Finding, safeEvidenceIds: ReadonlySet<string>): boolean {
  const pointer = finding.pointer ?? "null";
  if (knownPointer(finding.pointer) !== finding.pointer) return false;
  if (finding.findingId === "conclusion-interaction-APO-LIM-002-null" || finding.findingId === "conclusion-interaction-APO-LIM-003-null") return true;
  if (finding.findingId.startsWith("evidence-")) return safeEvidenceIds.has(finding.findingId);
  if (finding.source === null) return false;
  return finding.findingId === `stage1-${finding.source}-${finding.ruleId}-${pointer}`
    || finding.findingId === `schema-${finding.source}-${finding.ruleId}-${pointer}`
    || finding.findingId === `relationship-${finding.source}-${finding.ruleId}-${pointer}`
    || finding.findingId === `replay-${finding.source}-${finding.ruleId}-${pointer}`;
}

function canonical(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value) as string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non_finite_export_number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object") {
    const object = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(object).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  throw new TypeError("unsupported_export_value");
}

function freeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

async function sha256(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoder.encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createRedactedExport(result: Stage2ValidationResult): Promise<DiagnosticExport> {
  const limits = resolveStage2ResourceLimits(result.resolvedLimits);
  if (result.contractVersion !== VALIDATOR_CONTRACT_VERSION
    || result.profileId !== PROFILE_ID
    || result.profileRevision !== PROFILE_REVISION
    || result.schemaVersion !== SCHEMA_VERSION
    || result.ruleVersion !== VALIDATION_RULE_VERSION
    || result.vectorRevision !== STAGE2_VECTOR_REVISION
    || result.scope !== VALIDATION_SCOPE) {
    throw new TypeError("invalid_export_scalar");
  }

  const suppliedEvaluationTime = result.evaluationTime;
  let evaluationTime: Stage2ValidationResult["evaluationTime"];
  if (suppliedEvaluationTime.kind === "supplied") {
    const parsed = parseRfc3339(suppliedEvaluationTime.rfc3339);
    if (parsed === null
      || parsed.rfc3339 !== suppliedEvaluationTime.rfc3339
      || parsed.unixSeconds.toString() !== suppliedEvaluationTime.unixSeconds) {
      throw new TypeError("invalid_evaluation_time");
    }
    evaluationTime = {
      kind: "supplied",
      rfc3339: parsed.rfc3339,
      unixSeconds: parsed.unixSeconds.toString(),
    };
  } else if (suppliedEvaluationTime.kind === "invalid") {
    evaluationTime = { kind: "invalid" };
  } else if (suppliedEvaluationTime.kind === "missing") {
    evaluationTime = { kind: "missing" };
  } else {
    throw new TypeError("invalid_evaluation_time");
  }

  const missingEvidence: DiagnosticExport["missingEvidence"][number][] = [];
  const safeEvidenceIds = new Set<string>();
  for (const evidence of result.missingEvidence) {
    const expectedId = reconstructedEvidenceId(evidence);
    if (expectedId === null) continue;
    const affectedCheckIds = evidence.affectedCheckIds.filter((checkId) => Object.hasOwn(checkCategories, checkId));
    safeEvidenceIds.add(expectedId);
    missingEvidence.push({
      evidenceId: expectedId,
      category: evidence.category,
      affectedCheckIds,
      blocksValid: evidence.blocksValid === true,
      consequence: evidence.consequence,
    });
  }

  let pointerRedacted = false;
  const safeFindingIds = new Set<string>();
  const findings: DiagnosticExport["findings"][number][] = [];
  for (const finding of result.findings) {
    if (!/^APO-(?:ENV|BND|PRS|CLS|OUT|SCH|REL|EVD|DUP|REP|LIM)-[0-9]{3}$/.test(finding.ruleId)
      || !messageKeys.has(finding.messageKey)
      || !["INVALID", "CANNOT_DETERMINE", "NONE"].includes(finding.effect)
      || (finding.source !== null && !sources.has(finding.source))) continue;
    const pointer = knownPointer(finding.pointer);
    if (pointer !== finding.pointer) pointerRedacted = true;
    if (safeFindingId(finding, safeEvidenceIds)) safeFindingIds.add(finding.findingId);
    findings.push({
      origin: finding.findingId.startsWith("stage1-") ? "stage1" : "stage2",
      ruleId: finding.ruleId,
      messageKey: finding.messageKey,
      effect: finding.effect,
      source: finding.source,
      pointer,
    });
  }

  const checks: DiagnosticExport["checks"][number][] = [];
  for (const check of result.checks) {
    const category = checkCategories[check.checkId];
    if (category === undefined || check.category !== category) continue;
    checks.push({
      checkId: check.checkId,
      category,
      status: ["PASS", "FAIL", "UNKNOWN"].includes(check.status) ? check.status : "UNKNOWN",
      findingIds: check.findingIds.filter((findingId) => safeFindingIds.has(findingId)),
    });
  }

  const inputs: DiagnosticExport["inputs"][number][] = [];
  for (const input of result.inputDigests) {
    if (!sources.has(input.source) || !["utf8-json", "base64-json"].includes(input.encoding) || !/^[0-9a-f]{64}$/.test(input.suppliedSha256)) continue;
    inputs.push({
      source: input.source,
      encoding: input.encoding,
      ...(input.header !== undefined && headers.has(input.header) ? { header: input.header } : {}),
      suppliedSha256: input.suppliedSha256,
    });
  }

  const classifications: DiagnosticExport["classifications"][number][] = [];
  for (const document of result.stage1.documents) {
    const source = document.source;
    const classification = document.classification;
    const state = classification.state;
    const kind = classification.kind;
    const declaredVersion = classification.declaredVersion;
    const shapeVersion = classification.shapeVersion;
    if (!sources.has(source) || !states.has(state) || !kinds.has(kind)
      || ![1, 2, "other", null].includes(declaredVersion)
      || ![1, 2, null].includes(shapeVersion)) continue;
    classifications.push({ source, state, kind, declaredVersion, shapeVersion });
  }

  const replayIndicators: DiagnosticExport["replayIndicators"][number][] = [];
  for (const indicator of result.replayIndicators) {
    if (!["exact_duplicate_requirement", "exact_duplicate_candidate", "historical_replay_not_evaluated"].includes(indicator.kind)
      || !["supplied_interaction_only", "historical_unavailable"].includes(indicator.scope)
      || !["PRESENT", "UNKNOWN"].includes(indicator.status)) continue;
    replayIndicators.push({ kind: indicator.kind, scope: indicator.scope, status: indicator.status });
  }

  const timeline: DiagnosticExport["timeline"][number][] = [];
  for (const entry of result.timeline) {
    if (!sources.has(entry.source) || !["evidence_supplied", "validity_boundary", "local_observation"].includes(entry.category)
      || !["timestamp", "unknown"].includes(entry.order.kind)) continue;
    timeline.push({
      source: entry.source,
      category: entry.category,
      orderKind: entry.order.kind,
      timestampState: entry.unixSeconds !== null ? "known" : "unknown",
    });
  }

  const limitations = result.limitations.filter((limitation) => staticLimitations.has(limitation));
  if (pointerRedacted && !limitations.includes("pointer_redacted")) limitations.push("pointer_redacted");

  const unsealed = freeze({
    exportSchemaVersion: EXPORT_SCHEMA_VERSION,
    redactionPolicyVersion: REDACTION_POLICY_VERSION,
    validatorContractVersion: result.contractVersion,
    profileId: result.profileId,
    profileRevision: result.profileRevision,
    schemaVersion: result.schemaVersion,
    ruleVersion: result.ruleVersion,
    vectorRevision: result.vectorRevision,
    scope: result.scope,
    conclusion: ["VALID", "INVALID", "CANNOT_DETERMINE"].includes(result.conclusion) ? result.conclusion : "CANNOT_DETERMINE",
    inputs,
    checks,
    classifications,
    findings,
    missingEvidence,
    replayIndicators,
    evaluationTime,
    timeline,
    limitations,
  });
  const exportSha256 = await sha256(`${canonical(unsealed)}\n`);
  const diagnostic = freeze({ ...unsealed, exportSha256 }) as DiagnosticExport;
  sealed.set(diagnostic, { maxExportBytes: limits.maxExportBytes });
  return diagnostic;
}

export function serializeDiagnosticExport(value: DiagnosticExport): string {
  const metadata = sealed.get(value);
  if (metadata === undefined) throw new TypeError("sealed_diagnostic_export_required");
  const serialized = `${canonical(value)}\n`;
  if (encoder.encode(serialized).length > metadata.maxExportBytes) throw new RangeError("export_size_limit_exceeded");
  return serialized;
}
