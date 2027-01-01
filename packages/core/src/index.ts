import type { HttpPaymentHeader, SourceLabel } from "./contracts.js";

export type {
  Classification,
  DocumentInspection,
  EvidenceRef,
  Finding,
  HttpPaymentHeader,
  InputDocument,
  InteractionInspection,
  JsonValue,
  MechanismClassification,
  PayloadKind,
  ResourceLimits,
  SourceLabel,
} from "./contracts.js";
export { inspectDocument, inspectInteraction } from "./interaction.js";
export { DEFAULT_RESOURCE_LIMITS, resolveResourceLimits } from "./limits.js";
export {
  PROFILE_ID,
  PROFILE_REVISION,
  RULE_VERSION,
  RULES,
  type RuleDefinition,
} from "./rules.js";

export const SOURCE_LABELS = Object.freeze([
  "resource_request",
  "payment_requirements",
  "payment_authorisation",
  "facilitator_response",
  "settlement_response",
  "fulfilment_response",
] as const satisfies readonly SourceLabel[]);

export const HTTP_PAYMENT_HEADERS = Object.freeze([
  "PAYMENT-REQUIRED",
  "PAYMENT-SIGNATURE",
  "PAYMENT-RESPONSE",
  "X-PAYMENT",
  "X-PAYMENT-RESPONSE",
] as const satisfies readonly HttpPaymentHeader[]);
