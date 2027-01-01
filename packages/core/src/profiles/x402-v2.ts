import { isLosslessNumber } from "lossless-json";
import type { JsonValue, MechanismClassification, PayloadKind } from "../contracts.js";

export type X402PayloadKind = Exclude<
  PayloadKind,
  "local.resource_request" | "local.fulfilment_response" | "unknown"
>;

export interface RequirementEntry {
  readonly value: JsonValue;
  readonly pointer: string;
}

export interface RequirementSet {
  readonly entries: readonly RequirementEntry[];
  readonly requirementVersion: 1 | 2;
  readonly aggregateNoSupport: boolean;
}

export interface X402ShapeMatch {
  readonly kind: X402PayloadKind;
  readonly declaredVersion: 1 | 2 | null;
  readonly shapeVersion: 1 | 2 | null;
  readonly evidence: readonly string[];
  readonly requirements?: RequirementSet;
}

export interface FindingHint {
  readonly ruleId:
    | "APO-CLS-004"
    | "APO-CLS-005"
    | "APO-CLS-006"
    | "APO-CLS-007"
    | "APO-CLS-011"
    | "APO-CLS-013";
  readonly pointer: string | null;
}

export interface RequirementClassification {
  readonly mechanism: MechanismClassification;
  readonly findings: readonly FindingHint[];
}

type JsonObject = { readonly [key: string]: JsonValue };

export function isPlainObject(value: JsonValue | undefined): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function hasOwn(object: JsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

export function numericValue(value: JsonValue | undefined): number | null {
  if (value === undefined || !isLosslessNumber(value)) return null;
  const match = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value.toString());
  if (match === null) return null;
  const integerPart = match[2];
  if (integerPart === undefined) return null;

  const fractionalPart = match[3] ?? "";
  let digits = `${integerPart}${fractionalPart}`.replace(/^0+/, "");
  if (digits === "") return 0;

  const exponentText = match[4] ?? "0";
  const exponentDigits = exponentText.replace(/^[+-]/, "").replace(/^0+/, "") || "0";
  if (exponentDigits.length > 6) return null;
  const exponent = (exponentText.startsWith("-") ? -1 : 1) * Number(exponentDigits);
  const scale = exponent - fractionalPart.length;

  if (scale < 0) {
    const discardedCount = -scale;
    if (discardedCount > digits.length) return null;
    const cut = digits.length - discardedCount;
    if (/[1-9]/.test(digits.slice(cut))) return null;
    digits = digits.slice(0, cut).replace(/^0+/, "");
    if (digits === "") return 0;
  } else if (scale > 0) {
    if (digits.length + scale > 16) return null;
    digits = `${digits}${"0".repeat(scale)}`;
  }

  const maximum = "9007199254740991";
  if (digits.length > 16 || (digits.length === maximum.length && digits > maximum)) return null;
  return (match[1] === "-" ? -1 : 1) * Number(digits);
}

function isNumericVersion(object: JsonObject, version: 1 | 2): boolean {
  return hasOwn(object, "x402Version") && numericValue(object.x402Version) === version;
}

function requirementShape(object: JsonObject, version: 1 | 2): boolean {
  const amountKey = version === 2 ? "amount" : "maxAmountRequired";
  return hasOwn(object, "scheme") && typeof object.scheme === "string"
    && hasOwn(object, "network") && typeof object.network === "string"
    && hasOwn(object, amountKey) && typeof object[amountKey] === "string"
    && hasOwn(object, "asset") && typeof object.asset === "string"
    && hasOwn(object, "payTo") && typeof object.payTo === "string"
    && hasOwn(object, "maxTimeoutSeconds") && isLosslessNumber(object.maxTimeoutSeconds);
}

const requirementEvidence = (version: 1 | 2): readonly string[] => [
  "/scheme",
  "/network",
  version === 2 ? "/amount" : "/maxAmountRequired",
  "/asset",
  "/payTo",
  "/maxTimeoutSeconds",
];

export function collectX402Shapes(candidate: JsonValue): readonly X402ShapeMatch[] {
  if (!isPlainObject(candidate)) return [];
  const matches: X402ShapeMatch[] = [];

  if (
    isNumericVersion(candidate, 2)
    && hasOwn(candidate, "resource") && isPlainObject(candidate.resource)
    && hasOwn(candidate, "accepts") && Array.isArray(candidate.accepts)
  ) {
    matches.push({
      kind: "x402.payment_required",
      declaredVersion: 2,
      shapeVersion: 2,
      evidence: ["/x402Version", "/resource", "/accepts"],
      requirements: {
        entries: candidate.accepts.map((value, index) => ({ value, pointer: `/accepts/${index}` })),
        requirementVersion: 2,
        aggregateNoSupport: true,
      },
    });
  }

  if (
    isNumericVersion(candidate, 2)
    && hasOwn(candidate, "accepted") && isPlainObject(candidate.accepted)
    && hasOwn(candidate, "payload") && isPlainObject(candidate.payload)
  ) {
    matches.push({
      kind: "x402.payment_payload",
      declaredVersion: 2,
      shapeVersion: 2,
      evidence: ["/x402Version", "/accepted", "/payload"],
      requirements: {
        entries: [{ value: candidate.accepted, pointer: "/accepted" }],
        requirementVersion: 2,
        aggregateNoSupport: true,
      },
    });
  }

  if (requirementShape(candidate, 2)) {
    matches.push({
      kind: "x402.payment_requirements",
      declaredVersion: null,
      shapeVersion: 2,
      evidence: requirementEvidence(2),
      requirements: {
        entries: [{ value: candidate, pointer: "" }],
        requirementVersion: 2,
        aggregateNoSupport: false,
      },
    });
  }

  if (
    hasOwn(candidate, "isValid") && typeof candidate.isValid === "boolean"
    && !(hasOwn(candidate, "success") && typeof candidate.success === "boolean")
  ) {
    matches.push({
      kind: "x402.verify_response",
      declaredVersion: null,
      shapeVersion: null,
      evidence: ["/isValid"],
    });
  }

  if (
    hasOwn(candidate, "success") && typeof candidate.success === "boolean"
    && hasOwn(candidate, "transaction") && typeof candidate.transaction === "string"
    && hasOwn(candidate, "network") && typeof candidate.network === "string"
  ) {
    matches.push({
      kind: "x402.settlement_response",
      declaredVersion: null,
      shapeVersion: null,
      evidence: ["/success", "/transaction", "/network"],
    });
  }

  if (isNumericVersion(candidate, 1) && hasOwn(candidate, "accepts") && Array.isArray(candidate.accepts)) {
    matches.push({
      kind: "x402.payment_required",
      declaredVersion: 1,
      shapeVersion: 1,
      evidence: ["/x402Version", "/accepts"],
      requirements: {
        entries: candidate.accepts.map((value, index) => ({ value, pointer: `/accepts/${index}` })),
        requirementVersion: 1,
        aggregateNoSupport: true,
      },
    });
  }

  if (
    isNumericVersion(candidate, 1)
    && hasOwn(candidate, "scheme") && typeof candidate.scheme === "string"
    && hasOwn(candidate, "network") && typeof candidate.network === "string"
    && hasOwn(candidate, "payload") && isPlainObject(candidate.payload)
  ) {
    matches.push({
      kind: "x402.payment_payload",
      declaredVersion: 1,
      shapeVersion: 1,
      evidence: ["/x402Version", "/scheme", "/network", "/payload"],
    });
  }

  if (requirementShape(candidate, 1)) {
    matches.push({
      kind: "x402.payment_requirements",
      declaredVersion: null,
      shapeVersion: 1,
      evidence: requirementEvidence(1),
      requirements: {
        entries: [{ value: candidate, pointer: "" }],
        requirementVersion: 1,
        aggregateNoSupport: false,
      },
    });
  }

  return matches;
}

export function childPointer(pointer: string, key: string): string {
  return `${pointer}/${key.replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function requirementPrimitives(object: JsonObject, version: 1 | 2): boolean {
  const amountKey = version === 2 ? "amount" : "maxAmountRequired";
  const otherAmountKey = version === 2 ? "maxAmountRequired" : "amount";
  return hasOwn(object, "scheme") && typeof object.scheme === "string"
    && hasOwn(object, "network") && typeof object.network === "string"
    && hasOwn(object, amountKey) && typeof object[amountKey] === "string"
    && !hasOwn(object, otherAmountKey)
    && hasOwn(object, "asset") && typeof object.asset === "string"
    && hasOwn(object, "payTo") && typeof object.payTo === "string"
    && hasOwn(object, "maxTimeoutSeconds") && isLosslessNumber(object.maxTimeoutSeconds);
}

export function classifyRequirement(
  value: JsonValue,
  pointer: string,
  requirementVersion: 1 | 2,
): RequirementClassification {
  if (!isPlainObject(value)) {
    return {
      mechanism: {
        pointer,
        state: "recognised_unsupported",
        scheme: null,
        networkFamily: null,
        assetTransferMethod: null,
        paymentFlow: null,
      },
      findings: [{ ruleId: "APO-CLS-013", pointer }],
    };
  }

  const findings: FindingHint[] = [];
  const scheme = hasOwn(value, "scheme") && typeof value.scheme === "string"
    ? value.scheme === "exact" ? "exact" : "other"
    : null;
  const networkFamily = hasOwn(value, "network") && typeof value.network === "string"
    ? /^eip155:[^:]+$/.test(value.network) ? "eip155" : "other"
    : null;

  let extra: JsonObject | null = null;
  let invalidExtra = false;
  if (hasOwn(value, "extra")) {
    if (isPlainObject(value.extra)) extra = value.extra;
    else invalidExtra = true;
  }

  const assetTransferMethod = invalidExtra
    ? null
    : extra !== null && hasOwn(extra, "assetTransferMethod")
      ? extra.assetTransferMethod === "eip3009" ? "eip3009" : "other"
      : "eip3009";
  const paymentFlow = invalidExtra
    ? null
    : extra !== null && hasOwn(extra, "paymentFlow")
      ? extra.paymentFlow === "authorization" ? "authorization" : "other"
      : "authorization";

  if (scheme === "other") findings.push({ ruleId: "APO-CLS-004", pointer: childPointer(pointer, "scheme") });
  if (networkFamily === "other") findings.push({ ruleId: "APO-CLS-005", pointer: childPointer(pointer, "network") });
  if (assetTransferMethod === "other") {
    findings.push({ ruleId: "APO-CLS-006", pointer: childPointer(childPointer(pointer, "extra"), "assetTransferMethod") });
  }
  if (paymentFlow === "other") {
    findings.push({ ruleId: "APO-CLS-007", pointer: childPointer(childPointer(pointer, "extra"), "paymentFlow") });
  }

  const validPrimitives = requirementPrimitives(value, requirementVersion) && !invalidExtra;
  if (!validPrimitives) findings.push({ ruleId: "APO-CLS-013", pointer });
  if (hasOwn(value, "maxTimeoutSeconds") && isLosslessNumber(value.maxTimeoutSeconds)) {
    if (numericValue(value.maxTimeoutSeconds) === null) {
      findings.push({ ruleId: "APO-CLS-011", pointer: childPointer(pointer, "maxTimeoutSeconds") });
    }
  }

  const supported = requirementVersion === 2
    && validPrimitives
    && numericValue(value.maxTimeoutSeconds) !== null
    && scheme === "exact"
    && networkFamily === "eip155"
    && assetTransferMethod === "eip3009"
    && paymentFlow === "authorization";

  return {
    mechanism: {
      pointer,
      state: supported ? "supported" : "recognised_unsupported",
      scheme,
      networkFamily,
      assetTransferMethod,
      paymentFlow,
    },
    findings,
  };
}
