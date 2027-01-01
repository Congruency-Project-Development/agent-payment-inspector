import type { FindingEffect } from "./contracts.js";

export interface SchemaRuleDefinition {
  readonly ruleId: string;
  readonly messageKey: string;
  readonly effect: FindingEffect;
}

function rule(ruleId: string, messageKey: string, effect: FindingEffect): SchemaRuleDefinition {
  return Object.freeze({ ruleId, messageKey, effect });
}

export const SCHEMA_RULES: readonly SchemaRuleDefinition[] = Object.freeze([
  rule("APO-SCH-001", "required_property_missing", "INVALID"),
  rule("APO-SCH-002", "wrong_json_type", "INVALID"),
  rule("APO-SCH-003", "noncanonical_decimal", "INVALID"),
  rule("APO-SCH-004", "evm_encoding_invalid", "INVALID"),
  rule("APO-SCH-005", "http_resource_invalid", "INVALID"),
  rule("APO-SCH-006", "timestamp_invalid", "INVALID"),
  rule("APO-SCH-007", "empty_accepts", "INVALID"),
  rule("APO-SCH-008", "required_eip3009_extra_missing", "INVALID"),
  rule("APO-SCH-009", "extension_uninterpreted", "CANNOT_DETERMINE"),
  rule("APO-SCH-010", "unknown_property_uninterpreted", "NONE"),
  rule("APO-SCH-011", "response_shape_inconsistent", "INVALID"),
  rule("APO-SCH-012", "signature_form_unsupported", "CANNOT_DETERMINE"),
  rule("APO-SCH-013", "known_extension_not_checked", "NONE"),
]);
