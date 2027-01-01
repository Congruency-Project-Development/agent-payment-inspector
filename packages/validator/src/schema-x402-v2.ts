import type {
  DocumentInspection,
  JsonValue,
  MechanismClassification,
  SourceLabel,
} from "@congruency-project/agent-payment-inspector-core";
import { isLosslessNumber } from "lossless-json";
import type { Stage2Finding } from "./contracts.js";
import {
  isEvmAddress,
  isEvmNetwork,
  isEvmNonce,
  isEvmSignature,
  isHexBytes,
  isHttpToken,
  isHttpUrl,
  isPrintableAscii,
  isTransactionHash,
  parseRfc3339,
  parseTimeoutSeconds,
  parseUint256,
} from "./lexemes.js";
import { SCHEMA_RULES } from "./rules.js";

type JsonObject = { readonly [key: string]: JsonValue };

interface ValidationContext {
  readonly source: SourceLabel;
  readonly findings: Stage2Finding[];
  readonly limitations: Set<string>;
}

export interface DocumentValidation {
  readonly findings: readonly Stage2Finding[];
  readonly limitations: readonly string[];
}

function hasOwn(object: JsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function isPlainObject(value: JsonValue | undefined): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function childPointer(pointer: string, key: string): string {
  return `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function add(context: ValidationContext, ruleId: string, pointer: string): void {
  const definition = SCHEMA_RULES.find((rule) => rule.ruleId === ruleId);
  if (definition === undefined) throw new Error("Unknown schema rule");
  context.findings.push({
    findingId: `schema-${context.source}-${ruleId}-${pointer}`,
    ruleId,
    messageKey: definition.messageKey,
    effect: definition.effect,
    source: context.source,
    pointer,
    evidence: [{ source: context.source, pointer }],
  });
}

function required(context: ValidationContext, object: JsonObject, pointer: string, key: string): JsonValue | undefined {
  if (!hasOwn(object, key)) {
    add(context, "APO-SCH-001", childPointer(pointer, key));
    return undefined;
  }
  return object[key];
}

function optional(object: JsonObject, key: string): JsonValue | undefined {
  return hasOwn(object, key) ? object[key] : undefined;
}

// The official x402 schemas read null as absent in these optional fields. Other fields, such as an offer's `extra`, must not use this.
function optionalOrNull(object: JsonObject, key: string): JsonValue | undefined {
  return optional(object, key) ?? undefined;
}

function stringValue(context: ValidationContext, value: JsonValue | undefined, pointer: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") {
    add(context, "APO-SCH-002", pointer);
    return undefined;
  }
  return value;
}

function objectValue(context: ValidationContext, value: JsonValue | undefined, pointer: string): JsonObject | undefined {
  if (value === undefined) return undefined;
  if (!isPlainObject(value)) {
    add(context, "APO-SCH-002", pointer);
    return undefined;
  }
  return value;
}

function booleanValue(context: ValidationContext, value: JsonValue | undefined, pointer: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    add(context, "APO-SCH-002", pointer);
    return undefined;
  }
  return value;
}

function unknownFields(context: ValidationContext, object: JsonObject, pointer: string, allowed: readonly string[]): void {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      add(context, "APO-SCH-010", childPointer(pointer, key));
      context.limitations.add("unknown_property_uninterpreted");
    }
  }
}

// Published x402 extensions that describe, attribute or record a payment. None changes the amount, token, recipient or
// signed message. Extensions that add a signature or a token approval are left out on purpose.
const informationExtensions: ReadonlySet<string> = new Set(["bazaar", "builder-code", "offer-receipt", "payment-identifier"]);

function validateExtensions(context: ValidationContext, object: JsonObject, pointer: string): void {
  const value = objectValue(context, optionalOrNull(object, "extensions"), childPointer(pointer, "extensions"));
  if (value === undefined) return;
  const names = Object.keys(value);
  for (const name of names.filter((entry) => informationExtensions.has(entry)).sort()) {
    add(context, "APO-SCH-013", childPointer(childPointer(pointer, "extensions"), name));
    context.limitations.add("known_extension_not_checked");
  }
  // The name of any other extension is untrusted text, so the finding does not repeat it.
  if (names.some((entry) => !informationExtensions.has(entry))) {
    add(context, "APO-SCH-009", childPointer(pointer, "extensions"));
    context.limitations.add("extension_uninterpreted");
  }
}

function validateVersion(context: ValidationContext, object: JsonObject): void {
  const value = required(context, object, "", "x402Version");
  if (value !== undefined && !isLosslessNumber(value)) add(context, "APO-SCH-002", "/x402Version");
}

function validateResourceInfo(context: ValidationContext, object: JsonObject, pointer: string): void {
  unknownFields(context, object, pointer, ["url", "description", "mimeType", "serviceName", "tags", "iconUrl"]);
  const url = stringValue(context, required(context, object, pointer, "url"), childPointer(pointer, "url"));
  if (url !== undefined && !isHttpUrl(url)) add(context, "APO-SCH-005", childPointer(pointer, "url"));
  for (const key of ["description", "mimeType"] as const) {
    stringValue(context, optionalOrNull(object, key), childPointer(pointer, key));
  }
  const serviceName = stringValue(context, optionalOrNull(object, "serviceName"), childPointer(pointer, "serviceName"));
  if (serviceName !== undefined && (serviceName === "" || !isPrintableAscii(serviceName))) {
    add(context, "APO-SCH-005", childPointer(pointer, "serviceName"));
  }
  const iconUrl = stringValue(context, optionalOrNull(object, "iconUrl"), childPointer(pointer, "iconUrl"));
  if (iconUrl !== undefined && !isHttpUrl(iconUrl)) add(context, "APO-SCH-005", childPointer(pointer, "iconUrl"));

  const tagsValue = optionalOrNull(object, "tags");
  if (tagsValue !== undefined && !Array.isArray(tagsValue)) {
    add(context, "APO-SCH-002", childPointer(pointer, "tags"));
  } else if (Array.isArray(tagsValue)) {
    if (tagsValue.length > 5) add(context, "APO-SCH-005", childPointer(pointer, "tags"));
    tagsValue.forEach((tag, index) => {
      const tagPointer = `${childPointer(pointer, "tags")}/${index}`;
      const value = stringValue(context, tag, tagPointer);
      if (value !== undefined && (value === "" || !isPrintableAscii(value))) add(context, "APO-SCH-005", tagPointer);
    });
  }
}

function validateExtra(context: ValidationContext, object: JsonObject, pointer: string): void {
  unknownFields(context, object, pointer, ["name", "version", "assetTransferMethod", "paymentFlow"]);
  const transferMethod = stringValue(context, optional(object, "assetTransferMethod"), childPointer(pointer, "assetTransferMethod"));
  stringValue(context, optional(object, "paymentFlow"), childPointer(pointer, "paymentFlow"));
  if (transferMethod !== undefined && transferMethod !== "eip3009") return;
  for (const key of ["name", "version"] as const) {
    const fieldPointer = childPointer(pointer, key);
    if (!hasOwn(object, key)) {
      add(context, "APO-SCH-008", fieldPointer);
      continue;
    }
    const value = stringValue(context, object[key], fieldPointer);
    if (value !== undefined && value.length === 0) add(context, "APO-SCH-008", fieldPointer);
  }
}

function validateRequirement(context: ValidationContext, object: JsonObject, pointer: string): void {
  unknownFields(context, object, pointer, ["scheme", "network", "amount", "asset", "payTo", "maxTimeoutSeconds", "extra"]);
  stringValue(context, required(context, object, pointer, "scheme"), childPointer(pointer, "scheme"));
  const network = stringValue(context, required(context, object, pointer, "network"), childPointer(pointer, "network"));
  if (network !== undefined && network.startsWith("eip155:") && !isEvmNetwork(network)) {
    add(context, "APO-SCH-004", childPointer(pointer, "network"));
  }
  const amount = stringValue(context, required(context, object, pointer, "amount"), childPointer(pointer, "amount"));
  if (amount !== undefined && parseUint256(amount) === null) add(context, "APO-SCH-003", childPointer(pointer, "amount"));
  const asset = stringValue(context, required(context, object, pointer, "asset"), childPointer(pointer, "asset"));
  if (asset !== undefined && !isEvmAddress(asset)) add(context, "APO-SCH-004", childPointer(pointer, "asset"));
  const payTo = stringValue(context, required(context, object, pointer, "payTo"), childPointer(pointer, "payTo"));
  if (payTo !== undefined && !isEvmAddress(payTo)) add(context, "APO-SCH-004", childPointer(pointer, "payTo"));

  const timeoutPointer = childPointer(pointer, "maxTimeoutSeconds");
  const timeout = required(context, object, pointer, "maxTimeoutSeconds");
  if (timeout !== undefined && !isLosslessNumber(timeout)) add(context, "APO-SCH-002", timeoutPointer);
  else if (timeout !== undefined && parseTimeoutSeconds(timeout) === null) add(context, "APO-SCH-003", timeoutPointer);

  const extraPointer = childPointer(pointer, "extra");
  const extraValue = optional(object, "extra");
  if (extraValue === undefined) {
    validateExtra(context, {}, extraPointer);
  } else {
    const extra = objectValue(context, extraValue, extraPointer);
    if (extra !== undefined) validateExtra(context, extra, extraPointer);
  }
}

function validatePaymentRequired(
  context: ValidationContext,
  object: JsonObject,
  mechanisms: readonly MechanismClassification[],
): void {
  unknownFields(context, object, "", ["x402Version", "error", "resource", "accepts", "extensions"]);
  validateVersion(context, object);
  stringValue(context, optionalOrNull(object, "error"), "/error");
  const resource = objectValue(context, required(context, object, "", "resource"), "/resource");
  if (resource !== undefined) validateResourceInfo(context, resource, "/resource");
  const acceptsValue = required(context, object, "", "accepts");
  if (acceptsValue !== undefined && !Array.isArray(acceptsValue)) {
    add(context, "APO-SCH-002", "/accepts");
  } else if (Array.isArray(acceptsValue)) {
    if (acceptsValue.length === 0) add(context, "APO-SCH-007", "/accepts");
    const states = new Map(mechanisms.map((entry) => [entry.pointer, entry.state]));
    acceptsValue.forEach((entry, index) => {
      const pointer = `/accepts/${index}`;
      if (states.get(pointer) === "recognised_unsupported") return;
      const requirement = objectValue(context, entry, pointer);
      if (requirement !== undefined) validateRequirement(context, requirement, pointer);
    });
  }
  validateExtensions(context, object, "");
}

function validateAuthorization(context: ValidationContext, object: JsonObject, pointer: string): void {
  unknownFields(context, object, pointer, ["from", "to", "value", "validAfter", "validBefore", "nonce"]);
  for (const key of ["from", "to"] as const) {
    const fieldPointer = childPointer(pointer, key);
    const value = stringValue(context, required(context, object, pointer, key), fieldPointer);
    if (value !== undefined && !isEvmAddress(value)) add(context, "APO-SCH-004", fieldPointer);
  }
  const amount = stringValue(context, required(context, object, pointer, "value"), childPointer(pointer, "value"));
  if (amount !== undefined && parseUint256(amount) === null) add(context, "APO-SCH-003", childPointer(pointer, "value"));
  for (const key of ["validAfter", "validBefore"] as const) {
    const fieldPointer = childPointer(pointer, key);
    const value = stringValue(context, required(context, object, pointer, key), fieldPointer);
    if (value !== undefined && parseUint256(value) === null) add(context, "APO-SCH-003", fieldPointer);
  }
  const nonce = stringValue(context, required(context, object, pointer, "nonce"), childPointer(pointer, "nonce"));
  if (nonce !== undefined && !isEvmNonce(nonce)) add(context, "APO-SCH-004", childPointer(pointer, "nonce"));
}

function validatePaymentPayload(context: ValidationContext, object: JsonObject): void {
  unknownFields(context, object, "", ["x402Version", "resource", "accepted", "payload", "extensions"]);
  validateVersion(context, object);
  const resource = objectValue(context, optionalOrNull(object, "resource"), "/resource");
  if (resource !== undefined) validateResourceInfo(context, resource, "/resource");
  const accepted = objectValue(context, required(context, object, "", "accepted"), "/accepted");
  if (accepted !== undefined) validateRequirement(context, accepted, "/accepted");
  const payload = objectValue(context, required(context, object, "", "payload"), "/payload");
  if (payload !== undefined) {
    unknownFields(context, payload, "/payload", ["signature", "authorization"]);
    const signature = stringValue(context, required(context, payload, "/payload", "signature"), "/payload/signature");
    if (signature !== undefined && !isHexBytes(signature)) add(context, "APO-SCH-004", "/payload/signature");
    else if (signature !== undefined && !isEvmSignature(signature)) {
      // A contract wallet defines its own signature format. Only the chain shows whether the payer is one.
      add(context, "APO-SCH-012", "/payload/signature");
      context.limitations.add("signature_form_unsupported");
    }
    const authorization = objectValue(context, required(context, payload, "/payload", "authorization"), "/payload/authorization");
    if (authorization !== undefined) validateAuthorization(context, authorization, "/payload/authorization");
  }
  validateExtensions(context, object, "");
}

function validateVerifyResponse(context: ValidationContext, object: JsonObject): void {
  unknownFields(context, object, "", ["isValid", "invalidReason", "invalidMessage", "payer", "extra", "extensions"]);
  const isValid = booleanValue(context, required(context, object, "", "isValid"), "/isValid");
  for (const key of ["invalidReason", "invalidMessage"] as const) {
    stringValue(context, optionalOrNull(object, key), childPointer("", key));
  }
  const payer = stringValue(context, optionalOrNull(object, "payer"), "/payer");
  if (payer !== undefined && !isEvmAddress(payer)) add(context, "APO-SCH-004", "/payer");
  objectValue(context, optionalOrNull(object, "extra"), "/extra");
  validateExtensions(context, object, "");
  if (isValid === true && typeof object.invalidReason === "string") add(context, "APO-SCH-011", "/invalidReason");
}

function validateSettlementResponse(context: ValidationContext, object: JsonObject): void {
  unknownFields(context, object, "", ["success", "errorReason", "errorMessage", "payer", "transaction", "network", "amount", "extra", "extensions"]);
  const success = booleanValue(context, required(context, object, "", "success"), "/success");
  const errorReason = stringValue(context, optionalOrNull(object, "errorReason"), "/errorReason");
  const errorMessage = optionalOrNull(object, "errorMessage");
  stringValue(context, errorMessage, "/errorMessage");
  const payer = stringValue(context, optionalOrNull(object, "payer"), "/payer");
  if (payer !== undefined && !isEvmAddress(payer)) add(context, "APO-SCH-004", "/payer");
  const transaction = stringValue(context, required(context, object, "", "transaction"), "/transaction");
  const network = stringValue(context, required(context, object, "", "network"), "/network");
  if (network !== undefined && network.startsWith("eip155:") && !isEvmNetwork(network)) add(context, "APO-SCH-004", "/network");
  const amount = stringValue(context, optionalOrNull(object, "amount"), "/amount");
  if (amount !== undefined && parseUint256(amount) === null) add(context, "APO-SCH-003", "/amount");
  objectValue(context, optionalOrNull(object, "extra"), "/extra");
  validateExtensions(context, object, "");

  if (transaction !== undefined && transaction.length > 0 && !isTransactionHash(transaction)) add(context, "APO-SCH-004", "/transaction");
  if (success === true && transaction === "") add(context, "APO-SCH-011", "/transaction");
  if (errorReason === "settlement_pending" && transaction === "") add(context, "APO-SCH-011", "/transaction");
  if (success === true && errorReason !== undefined) add(context, "APO-SCH-011", "/errorReason");
  if (success === true && errorMessage !== undefined) add(context, "APO-SCH-011", "/errorMessage");
}

function validateLocalResourceRequest(context: ValidationContext, object: JsonObject): void {
  unknownFields(context, object, "", ["url", "method", "timestamp"]);
  const url = stringValue(context, required(context, object, "", "url"), "/url");
  if (url !== undefined && !isHttpUrl(url)) add(context, "APO-SCH-005", "/url");
  const method = stringValue(context, optional(object, "method"), "/method");
  if (method !== undefined && !isHttpToken(method)) add(context, "APO-SCH-005", "/method");
  const timestamp = stringValue(context, optional(object, "timestamp"), "/timestamp");
  if (timestamp !== undefined && parseRfc3339(timestamp) === null) add(context, "APO-SCH-006", "/timestamp");
}

function validateLocalFulfilment(context: ValidationContext, object: JsonObject): void {
  const timestamp = stringValue(context, optional(object, "timestamp"), "/timestamp");
  if (timestamp !== undefined && parseRfc3339(timestamp) === null) add(context, "APO-SCH-006", "/timestamp");
}

export function validateClassifiedDocument(document: DocumentInspection): DocumentValidation {
  const { source, candidate, classification } = document;
  const context: ValidationContext = { source, findings: [], limitations: new Set<string>() };
  if (candidate === undefined || document.findings.some((finding) => (
    finding.ruleId === "APO-CLS-008" || finding.ruleId === "APO-CLS-009"
  ))) {
    return { findings: [], limitations: [] };
  }
  if (classification.kind === "unknown" && classification.state !== "unknown") {
    return { findings: [], limitations: [] };
  }
  const isV2PaymentRequired = classification.kind === "x402.payment_required"
    && classification.declaredVersion === 2 && classification.shapeVersion === 2;
  if (classification.kind !== "unknown" && classification.state !== "supported"
    && classification.state !== "partially_supported" && !isV2PaymentRequired) {
    return { findings: [], limitations: [] };
  }
  const object = objectValue(context, candidate, "");
  if (object !== undefined) {
    switch (classification.kind) {
      case "x402.payment_required":
        validatePaymentRequired(context, object, classification.mechanisms);
        break;
      case "x402.payment_requirements":
        if (classification.mechanisms.some((mechanism) => mechanism.pointer === "" && mechanism.state === "supported")) {
          validateRequirement(context, object, "");
        }
        break;
      case "x402.payment_payload":
        if (classification.mechanisms.some((mechanism) => mechanism.pointer === "/accepted" && mechanism.state === "supported")) {
          validatePaymentPayload(context, object);
        }
        break;
      case "x402.verify_response":
        validateVerifyResponse(context, object);
        break;
      case "x402.settlement_response":
        validateSettlementResponse(context, object);
        break;
      case "local.resource_request":
        validateLocalResourceRequest(context, object);
        break;
      case "local.fulfilment_response":
        validateLocalFulfilment(context, object);
        break;
      case "unknown":
        switch (source) {
          case "payment_requirements":
            validateRequirement(context, object, "");
            break;
          case "payment_authorisation":
            validatePaymentPayload(context, object);
            break;
          case "facilitator_response":
            validateVerifyResponse(context, object);
            break;
          case "settlement_response":
            validateSettlementResponse(context, object);
            break;
          case "resource_request":
            validateLocalResourceRequest(context, object);
            break;
          case "fulfilment_response":
            validateLocalFulfilment(context, object);
            break;
        }
        break;
    }
  }
  return { findings: context.findings, limitations: [...context.limitations].sort() };
}
