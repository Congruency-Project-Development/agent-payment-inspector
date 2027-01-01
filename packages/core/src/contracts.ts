import type { LosslessNumber } from "lossless-json";

export type SourceLabel =
  | "resource_request"
  | "payment_requirements"
  | "payment_authorisation"
  | "facilitator_response"
  | "settlement_response"
  | "fulfilment_response";

export type HttpPaymentHeader =
  | "PAYMENT-REQUIRED"
  | "PAYMENT-SIGNATURE"
  | "PAYMENT-RESPONSE"
  | "X-PAYMENT"
  | "X-PAYMENT-RESPONSE";

export interface InputDocument {
  readonly source: SourceLabel;
  readonly encoding: "utf8-json" | "base64-json";
  readonly bytes: Uint8Array;
  readonly header?: HttpPaymentHeader;
}

export type JsonValue =
  | null
  | boolean
  | string
  | LosslessNumber
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface EvidenceRef {
  readonly source: SourceLabel;
  readonly pointer: string;
}

export interface ResourceLimits {
  readonly maxDocuments: number;
  readonly maxEncodedBytesPerDocument: number;
  readonly maxDecodedBytesPerDocument: number;
  readonly maxTotalEncodedBytes: number;
  readonly maxTotalDecodedBytes: number;
  readonly maxDepth: number;
  readonly maxArrayItems: number;
  readonly maxStringBytes: number;
  readonly maxFindings: number;
}

export type PayloadKind =
  | "x402.payment_required"
  | "x402.payment_requirements"
  | "x402.payment_payload"
  | "x402.verify_response"
  | "x402.settlement_response"
  | "local.resource_request"
  | "local.fulfilment_response"
  | "unknown";

export interface MechanismClassification {
  readonly pointer: string;
  readonly state: "supported" | "recognised_unsupported";
  readonly scheme: "exact" | "other" | null;
  readonly networkFamily: "eip155" | "other" | null;
  readonly assetTransferMethod: "eip3009" | "other" | null;
  readonly paymentFlow: "authorization" | "other" | null;
}

export interface Classification {
  readonly state: "supported" | "partially_supported" | "recognised_unsupported" | "unknown" | "ambiguous" | "not_run";
  readonly kind: PayloadKind;
  readonly declaredVersion: 1 | 2 | "other" | null;
  readonly shapeVersion: 1 | 2 | null;
  readonly mechanisms: readonly MechanismClassification[];
  readonly evidence: readonly EvidenceRef[];
}

export interface Finding {
  readonly ruleId: string;
  readonly messageKey: string;
  readonly phase: "envelope" | "bounds" | "parse" | "classify" | "output";
  readonly source: SourceLabel;
  readonly pointer: string | null;
  readonly effect: "informational" | "unsupported" | "unknown" | "stop";
}

export interface DocumentInspection {
  readonly profileId: "apo.x402.v2.http.exact.evm.eip3009";
  readonly profileRevision: "1.0.0";
  readonly ruleVersion: "apo-stage1-rules:1.0.0";
  readonly source: SourceLabel;
  readonly parseStatus: "parsed" | "malformed" | "limit_exceeded" | "not_run";
  readonly candidate?: JsonValue;
  readonly classification: Classification;
  readonly findings: readonly Finding[];
  readonly resolvedLimits: ResourceLimits;
}

export interface InteractionInspection {
  readonly profileId: "apo.x402.v2.http.exact.evm.eip3009";
  readonly profileRevision: "1.0.0";
  readonly ruleVersion: "apo-stage1-rules:1.0.0";
  readonly documents: readonly DocumentInspection[];
  readonly findings: readonly Finding[];
  readonly resolvedLimits: ResourceLimits;
}
