import type {
  DocumentInspection,
  InteractionInspection,
  JsonValue,
  SourceLabel,
} from "@congruency-project/agent-payment-inspector-core";
import { isLosslessNumber } from "lossless-json";
import type { MissingEvidence, Stage2Finding, Stage2ValidationResult } from "./contracts.js";
import { addFinding, missingComparisonOperand } from "./evidence.js";
import { isZeroAddress, parseTimeoutSeconds, parseUint256 } from "./lexemes.js";
import { checkTransferSignature, type SignatureOutcome } from "./signature.js";

interface RelationshipEvaluation {
  readonly findings: readonly Stage2Finding[];
  readonly findingChecks: Readonly<Record<string, readonly string[]>>;
  readonly limitations: readonly string[];
  readonly missingEvidence: readonly MissingEvidence[];
  readonly signature: SignatureOutcome;
  /** The accepted offer equals an offer that the server made and that is inside the supported scope. */
  readonly acceptedOfferMatched: boolean;
}

type MutableEvaluation = {
  findings: Stage2Finding[];
  findingChecks: Record<string, string[]>;
  limitations: Set<string>;
  missingEvidence: MissingEvidence[];
};

type JsonObject = { readonly [key: string]: JsonValue };

interface Offer {
  readonly source: SourceLabel;
  readonly pointer: string;
  readonly value: JsonObject;
}

function isPlainObject(value: JsonValue | undefined): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function supported(document: DocumentInspection | undefined, kind: DocumentInspection["classification"]["kind"]): boolean {
  return document?.classification.kind === kind
    && (document.classification.state === "supported" || document.classification.state === "partially_supported");
}

function object(value: JsonValue | undefined): JsonObject | undefined {
  return isPlainObject(value) ? value : undefined;
}

function documentFor(
  inspection: InteractionInspection,
  source: SourceLabel,
  kind: DocumentInspection["classification"]["kind"],
): DocumentInspection | undefined {
  const document = inspection.documents.find((entry) => entry.source === source);
  return supported(document, kind) ? document : undefined;
}

type ComparisonValue =
  | readonly ["null"]
  | readonly ["boolean", boolean]
  | readonly ["number", string]
  | readonly ["string", string]
  | readonly ["array", readonly ComparisonValue[]]
  | readonly ["object", readonly (readonly [string, ComparisonValue])[]];

function comparisonValue(value: JsonValue): ComparisonValue {
  if (isLosslessNumber(value)) return ["number", value.toString()];
  if (value === null) return ["null"];
  if (Array.isArray(value)) return ["array", value.map(comparisonValue)];
  if (typeof value === "object") {
    const object = value as JsonObject;
    return ["object", Object.keys(object).sort().map((key) => [key, comparisonValue(object[key] as JsonValue)] as const)];
  }
  if (typeof value === "string") return ["string", value];
  if (typeof value === "boolean") return ["boolean", value];
  return ["number", Object.is(value, -0) ? "-0" : String(value)];
}

export function comparisonJson(value: JsonValue): string {
  return JSON.stringify(comparisonValue(value));
}

function timeoutValue(value: JsonValue | undefined): bigint | null {
  return parseTimeoutSeconds(value)?.value ?? null;
}

function uint256Value(value: JsonValue | undefined): bigint | null {
  return typeof value === "string" ? parseUint256(value) : null;
}

/** Two requirements are equal exactly when both have a key and the keys match. */
export function requirementKey(value: JsonObject): string | null {
  const amount = uint256Value(value.amount);
  const timeout = timeoutValue(value.maxTimeoutSeconds);
  if (typeof value.scheme !== "string" || typeof value.network !== "string"
    || typeof value.asset !== "string" || typeof value.payTo !== "string"
    || amount === null || timeout === null) return null;
  return JSON.stringify([
    value.scheme,
    value.network,
    amount.toString(),
    value.asset.toLowerCase(),
    value.payTo.toLowerCase(),
    timeout.toString(),
    comparisonJson(value.extra ?? null),
  ]);
}

export function supportedOffers(document: DocumentInspection | undefined): readonly Offer[] {
  const candidate = object(document?.candidate);
  if (document === undefined || candidate === undefined || !Array.isArray(candidate.accepts)) return [];
  const states = new Map(document.classification.mechanisms.map((entry) => [entry.pointer, entry.state]));
  return candidate.accepts.flatMap((entry: JsonValue, index: number) => {
    const pointer = `/accepts/${index}`;
    const value = object(entry);
    return states.get(pointer) === "supported" && value !== undefined ? [{ source: document.source, pointer, value }] : [];
  });
}

function offersFor(inspection: InteractionInspection): readonly Offer[] {
  const standalone = documentFor(inspection, "payment_requirements", "x402.payment_requirements");
  const value = object(standalone?.candidate);
  if (value !== undefined) return [{ source: "payment_requirements", pointer: "", value }];
  return supportedOffers(documentFor(inspection, "payment_requirements", "x402.payment_required"));
}

function finding(
  evaluation: MutableEvaluation,
  checkIds: readonly string[],
  ruleId: string,
  messageKey: string,
  effect: Stage2Finding["effect"],
  source: SourceLabel,
  pointer: string,
): void {
  addFinding(evaluation, checkIds, {
    findingId: `relationship-${source}-${ruleId}-${pointer}`,
    ruleId,
    messageKey,
    effect,
    source,
    pointer,
    evidence: [{ source, pointer }],
  });
}

function missing(evaluation: MutableEvaluation, source: SourceLabel, checkIds: readonly string[]): void {
  missingComparisonOperand(evaluation, source, "comparison_operand", checkIds);
}

function compareResources(evaluation: MutableEvaluation, inspection: InteractionInspection): void {
  const values: { source: SourceLabel; pointer: string; value: string }[] = [];
  const local = object(documentFor(inspection, "resource_request", "local.resource_request")?.candidate);
  const required = object(documentFor(inspection, "payment_requirements", "x402.payment_required")?.candidate);
  const payload = object(documentFor(inspection, "payment_authorisation", "x402.payment_payload")?.candidate);
  const requiredResource = object(required?.resource);
  if (typeof requiredResource?.url === "string") values.push({ source: "payment_requirements", pointer: "/resource/url", value: requiredResource.url });
  if (typeof local?.url === "string") values.push({ source: "resource_request", pointer: "/url", value: local.url });
  const payloadResource = object(payload?.resource);
  if (typeof payloadResource?.url === "string") values.push({ source: "payment_authorisation", pointer: "/resource/url", value: payloadResource.url });
  // A standalone PaymentRequirements names no resource, so the payment's own resource is compared with the request.
  const standalone = documentFor(inspection, "payment_requirements", "x402.payment_requirements") !== undefined;
  const counterpart = standalone ? payloadResource?.url : requiredResource?.url;
  if (local?.url === undefined || counterpart === undefined) {
    missing(evaluation, "resource_request", ["resource_consistency"]);
  }
  const first = values[0];
  if (first === undefined) return;
  for (const value of values.slice(1)) {
    if (value.value !== first.value) {
      finding(evaluation, ["resource_consistency"], "APO-REL-002", "resource_mismatch", "INVALID", value.source, value.pointer);
    }
  }
}

function compareAccepted(
  evaluation: MutableEvaluation,
  accepted: JsonObject | undefined,
  offers: readonly Offer[],
): boolean {
  if (accepted === undefined || offers.length === 0) {
    missing(evaluation, "payment_authorisation", ["accepted_requirement"]);
    return false;
  }
  const key = requirementKey(accepted);
  const matched = key !== null && offers.some((offer) => requirementKey(offer.value) === key);
  if (!matched) {
    finding(evaluation, ["accepted_requirement"], "APO-REL-001", "accepted_not_offered", "INVALID", "payment_authorisation", "/accepted");
    const first = offers[0] as Offer;
    const acceptedAmount = uint256Value(accepted.amount);
    const offeredAmount = uint256Value(first.value.amount);
    if (acceptedAmount !== null && offeredAmount !== null && acceptedAmount !== offeredAmount) {
      finding(evaluation, ["amount_consistency"], "APO-REL-003", "amount_mismatch", "INVALID", "payment_authorisation", "/accepted/amount");
    }
    if (typeof accepted.asset === "string" && typeof first.value.asset === "string" && accepted.asset.toLowerCase() !== first.value.asset.toLowerCase()) {
      finding(evaluation, ["asset_consistency"], "APO-REL-004", "asset_mismatch", "INVALID", "payment_authorisation", "/accepted/asset");
    }
    if (accepted.network !== first.value.network) {
      finding(evaluation, ["network_consistency"], "APO-REL-005", "network_mismatch", "INVALID", "payment_authorisation", "/accepted/network");
    }
    if (typeof accepted.payTo === "string" && typeof first.value.payTo === "string" && accepted.payTo.toLowerCase() !== first.value.payTo.toLowerCase()) {
      finding(evaluation, ["recipient_consistency"], "APO-REL-006", "recipient_mismatch", "INVALID", "payment_authorisation", "/accepted/payTo");
    }
  }
  return matched;
}

function compareAmountAndRecipient(evaluation: MutableEvaluation, accepted: JsonObject | undefined, authorization: JsonObject | undefined): void {
  if (accepted === undefined) {
    missing(evaluation, "payment_authorisation", ["amount_consistency", "asset_consistency", "network_consistency", "recipient_consistency", "payer_consistency"]);
    return;
  }
  if (authorization === undefined) {
    missing(evaluation, "payment_authorisation", ["amount_consistency", "recipient_consistency", "payer_consistency"]);
    return;
  }
  const acceptedAmount = uint256Value(accepted.amount);
  const authorizationAmount = uint256Value(authorization.value);
  if (acceptedAmount === null || authorizationAmount === null) {
    missing(evaluation, "payment_authorisation", ["amount_consistency"]);
  } else if (acceptedAmount !== authorizationAmount) {
    finding(evaluation, ["amount_consistency"], "APO-REL-003", "amount_mismatch", "INVALID", "payment_authorisation", "/payload/authorization/value");
  }
  if (typeof accepted.payTo !== "string" || typeof authorization.to !== "string") {
    missing(evaluation, "payment_authorisation", ["recipient_consistency"]);
  } else if (accepted.payTo.toLowerCase() !== authorization.to.toLowerCase()) {
    finding(evaluation, ["recipient_consistency"], "APO-REL-006", "recipient_mismatch", "INVALID", "payment_authorisation", "/payload/authorization/to");
  }
}

// No token contract exists at the zero address, and ERC-3009 requires a zero signer to be refused. ERC-3009 does not
// forbid a zero recipient. Rejecting it is a product rule, because widely used token contracts refuse that transfer.
function rejectZeroAddresses(evaluation: MutableEvaluation, accepted: JsonObject, authorization: JsonObject | undefined): void {
  for (const [checkId, value, pointer] of [
    ["asset_consistency", accepted.asset, "/accepted/asset"],
    ["recipient_consistency", accepted.payTo, "/accepted/payTo"],
    ["recipient_consistency", authorization?.to, "/payload/authorization/to"],
    ["payer_consistency", authorization?.from, "/payload/authorization/from"],
  ] as const) {
    if (typeof value === "string" && isZeroAddress(value)) {
      finding(evaluation, [checkId], "APO-REL-015", "zero_address_rejected", "INVALID", "payment_authorisation", pointer);
    }
  }
}

function compareNetworkAndPayer(evaluation: MutableEvaluation, inspection: InteractionInspection, accepted: JsonObject | undefined, authorization: JsonObject | undefined): void {
  const settlement = object(documentFor(inspection, "settlement_response", "x402.settlement_response")?.candidate);
  if (typeof settlement?.network === "string" && typeof accepted?.network === "string" && settlement.network !== accepted.network) {
    finding(evaluation, ["network_consistency"], "APO-REL-005", "network_mismatch", "INVALID", "settlement_response", "/network");
  }
  const verify = object(documentFor(inspection, "facilitator_response", "x402.verify_response")?.candidate);
  for (const [source, candidate] of [["facilitator_response", verify], ["settlement_response", settlement]] as const) {
    if (typeof candidate?.payer !== "string") continue;
    if (typeof authorization?.from !== "string") {
      missing(evaluation, source, ["payer_consistency"]);
    } else if (candidate.payer.toLowerCase() !== authorization.from.toLowerCase()) {
      finding(evaluation, ["payer_consistency"], "APO-REL-007", "payer_mismatch", "INVALID", source, "/payer");
    }
  }
  if (typeof settlement?.amount === "string" && typeof accepted?.amount === "string") {
    const settled = uint256Value(settlement.amount);
    const required = uint256Value(accepted.amount);
    if (settled !== null && required !== null && settled !== required) {
      finding(evaluation, ["amount_consistency"], "APO-REL-003", "amount_mismatch", "INVALID", "settlement_response", "/amount");
    }
  }
}

function compareWindow(
  evaluation: MutableEvaluation,
  accepted: JsonObject | undefined,
  authorization: JsonObject | undefined,
  evaluationTime: Stage2ValidationResult["evaluationTime"],
): void {
  if (accepted === undefined || authorization === undefined) {
    missing(evaluation, "payment_authorisation", ["authorization_window"]);
    return;
  }
  const after = uint256Value(authorization.validAfter);
  const before = uint256Value(authorization.validBefore);
  const timeout = timeoutValue(accepted.maxTimeoutSeconds);
  if (after === null || before === null || timeout === null) {
    missing(evaluation, "payment_authorisation", ["authorization_window"]);
    return;
  }
  if (after >= before) {
    finding(evaluation, ["authorization_window"], "APO-REL-008", "authorization_window_invalid", "INVALID", "payment_authorisation", "/payload/authorization/validAfter");
  }
  // x402 v2 does not bound the signed window by maxTimeoutSeconds; the official client signs validAfter 0.
  if (before - after > timeout) {
    finding(evaluation, ["authorization_window"], "APO-REL-009", "authorization_window_exceeds_timeout", "NONE", "payment_authorisation", "/payload/authorization/validBefore");
  }
  if (evaluationTime.kind !== "supplied") return;
  const time = BigInt(evaluationTime.unixSeconds);
  // ERC-3009 requires validAfter < time < validBefore, so both exact boundaries are rejected.
  if (time <= after) {
    finding(evaluation, ["authorization_window"], "APO-REL-010", "authorization_not_yet_valid", "INVALID", "payment_authorisation", "/payload/authorization/validAfter");
  }
  if (time >= before) {
    finding(evaluation, ["authorization_window"], "APO-REL-011", "authorization_expired", "INVALID", "payment_authorisation", "/payload/authorization/validBefore");
  }
}

function compareSigner(evaluation: MutableEvaluation, accepted: JsonObject | undefined, payment: JsonObject | undefined): SignatureOutcome {
  const authorization = object(payment?.authorization);
  const extra = object(accepted?.extra);
  const transfer = {
    network: accepted?.network, asset: accepted?.asset, name: extra?.name, version: extra?.version,
    from: authorization?.from, to: authorization?.to, value: authorization?.value,
    validAfter: authorization?.validAfter, validBefore: authorization?.validBefore, nonce: authorization?.nonce,
  };
  const complete = (value: typeof transfer): value is { [Key in keyof typeof transfer]: string } => (
    Object.values(value).every((entry) => typeof entry === "string")
  );
  const outcome = typeof payment?.signature === "string" && complete(transfer)
    ? checkTransferSignature(transfer, payment.signature)
    : "not_evaluated";
  const report = (ruleId: string, messageKey: string, effect: Stage2Finding["effect"]): void => (
    finding(evaluation, ["signature_consistency"], ruleId, messageKey, effect, "payment_authorisation", "/payload/signature")
  );
  // A contract wallet can accept a signature that fails here, and only the chain shows whether the payer is one.
  if (outcome === "signer_mismatch") report("APO-REL-016", "signature_signer_mismatch", "CANNOT_DETERMINE");
  if (outcome === "not_canonical") report("APO-REL-017", "signature_not_canonical", "CANNOT_DETERMINE");
  if (outcome === "matched_after_conversion") report("APO-REL-018", "signature_recovery_id_converted", "NONE");
  const matched = outcome === "matched" || outcome === "matched_after_conversion";
  evaluation.limitations.add(matched ? "signature_checked_offline_only" : "signature_not_verified");
  return outcome;
}

function compareDeclaredResponses(evaluation: MutableEvaluation, inspection: InteractionInspection): void {
  const verify = object(documentFor(inspection, "facilitator_response", "x402.verify_response")?.candidate);
  if (verify?.isValid === false) {
    finding(evaluation, ["declared_responses"], "APO-REL-012", "verify_declared_invalid", "INVALID", "facilitator_response", "/isValid");
  }
  const settlement = object(documentFor(inspection, "settlement_response", "x402.settlement_response")?.candidate);
  if (settlement?.success === false) {
    if (settlement.errorReason === "settlement_pending") {
      finding(evaluation, ["declared_responses"], "APO-REL-014", "settlement_pending", "CANNOT_DETERMINE", "settlement_response", "/errorReason");
    } else {
      finding(evaluation, ["declared_responses"], "APO-REL-013", "settlement_declared_failed", "INVALID", "settlement_response", "/success");
    }
  }
  if (verify !== undefined || settlement !== undefined) evaluation.limitations.add("declared_outcomes_are_supplied_claims");
}

export function evaluateRelationships(
  inspection: InteractionInspection,
  evaluationTime: Stage2ValidationResult["evaluationTime"],
  limits: { readonly maxRequirementEntries: number },
): RelationshipEvaluation {
  const evaluation: MutableEvaluation = {
    findings: [],
    findingChecks: {},
    limitations: new Set<string>(),
    missingEvidence: [],
  };
  const payload = object(documentFor(inspection, "payment_authorisation", "x402.payment_payload")?.candidate);
  const accepted = object(payload?.accepted);
  const payment = object(payload?.payload);
  const authorizationObject = object(payment?.authorization);
  const offers = offersFor(inspection);
  if (offers.length > limits.maxRequirementEntries) {
    finding(evaluation, ["accepted_requirement"], "APO-LIM-001", "requirement_entry_limit_exceeded", "CANNOT_DETERMINE", "payment_requirements", "/accepts");
    evaluation.limitations.add("requirement_entry_limit_exceeded");
  }
  let acceptedOfferMatched = false;
  if (accepted !== undefined) {
    acceptedOfferMatched = compareAccepted(evaluation, accepted, offers);
    compareAmountAndRecipient(evaluation, accepted, authorizationObject);
    rejectZeroAddresses(evaluation, accepted, authorizationObject);
    compareNetworkAndPayer(evaluation, inspection, accepted, authorizationObject);
    compareWindow(evaluation, accepted, authorizationObject, evaluationTime);
  } else if (offers.length === 0) {
    compareAccepted(evaluation, accepted, offers);
  }
  const signature = compareSigner(evaluation, accepted, payment);
  compareResources(evaluation, inspection);
  compareDeclaredResponses(evaluation, inspection);
  return { ...evaluation, signature, acceptedOfferMatched, limitations: [...evaluation.limitations].sort() };
}
