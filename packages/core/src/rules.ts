import type { Finding } from "./contracts.js";

export const PROFILE_ID = "apo.x402.v2.http.exact.evm.eip3009" as const;
export const PROFILE_REVISION = "1.0.0" as const;
export const RULE_VERSION = "apo-stage1-rules:1.0.0" as const;

export interface RuleDefinition {
  readonly ruleId: string;
  readonly messageKey: string;
  readonly phase: Finding["phase"];
  readonly effect: Finding["effect"];
}

function rule(
  ruleId: string,
  messageKey: string,
  phase: Finding["phase"],
  effect: Finding["effect"],
): RuleDefinition {
  return Object.freeze({ ruleId, messageKey, phase, effect });
}

export const RULES: readonly RuleDefinition[] = Object.freeze([
  rule("APO-ENV-001", "encoded_document_bytes_exceeded", "envelope", "stop"),
  rule("APO-ENV-002", "decoded_document_bytes_exceeded", "envelope", "stop"),
  rule("APO-ENV-003", "total_encoded_bytes_exceeded", "envelope", "stop"),
  rule("APO-ENV-004", "total_decoded_bytes_exceeded", "envelope", "stop"),
  rule("APO-ENV-005", "document_count_exceeded", "envelope", "stop"),
  rule("APO-ENV-006", "duplicate_source_label", "envelope", "stop"),
  rule("APO-ENV-007", "header_required_for_base64", "envelope", "unsupported"),
  rule("APO-BND-001", "depth_exceeded", "bounds", "stop"),
  rule("APO-BND-002", "array_items_exceeded", "bounds", "stop"),
  rule("APO-BND-003", "string_bytes_exceeded", "bounds", "stop"),
  rule("APO-PRS-001", "invalid_base64", "parse", "stop"),
  rule("APO-PRS-002", "invalid_utf8", "parse", "stop"),
  rule("APO-PRS-003", "malformed_json", "parse", "stop"),
  rule("APO-PRS-004", "duplicate_key", "parse", "stop"),
  rule("APO-CLS-001", "unknown_shape", "classify", "unknown"),
  rule("APO-CLS-002", "ambiguous_shape", "classify", "unknown"),
  rule("APO-CLS-003", "unsupported_version", "classify", "unsupported"),
  rule("APO-CLS-004", "unsupported_scheme", "classify", "unsupported"),
  rule("APO-CLS-005", "unsupported_network_family", "classify", "unsupported"),
  rule("APO-CLS-006", "unsupported_asset_transfer_method", "classify", "unsupported"),
  rule("APO-CLS-007", "unsupported_payment_flow", "classify", "unsupported"),
  rule("APO-CLS-008", "source_kind_conflict", "classify", "unknown"),
  rule("APO-CLS-009", "header_kind_conflict", "classify", "unknown"),
  rule("APO-CLS-010", "extension_uninterpreted", "classify", "informational"),
  rule("APO-CLS-011", "unsafe_understood_number", "classify", "unsupported"),
  rule("APO-CLS-012", "no_supported_mechanism", "classify", "unsupported"),
  rule("APO-CLS-013", "unsupported_requirements_shape", "classify", "unsupported"),
  rule("APO-OUT-001", "finding_limit_exceeded", "output", "stop"),
]);
