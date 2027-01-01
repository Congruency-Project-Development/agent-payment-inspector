import { decodeBase64 } from "./base64.js";
import type { Finding, InputDocument, ResourceLimits } from "./contracts.js";
import { HTTP_PAYMENT_HEADERS } from "./index.js";

export type InputDecodeResult =
  | { readonly ok: true; readonly text: string; readonly decodedBytes: number }
  | { readonly ok: false; readonly finding: Finding };

function failure(
  input: InputDocument,
  ruleId: string,
  messageKey: string,
  phase: Finding["phase"],
  effect: Finding["effect"],
): InputDecodeResult {
  return {
    ok: false,
    finding: { ruleId, messageKey, phase, source: input.source, pointer: null, effect },
  };
}

export function decodeInputDocument(input: InputDocument, limits: ResourceLimits): InputDecodeResult {
  if (input.bytes.length > limits.maxEncodedBytesPerDocument) {
    return failure(input, "APO-ENV-001", "encoded_document_bytes_exceeded", "envelope", "stop");
  }
  if (input.header !== undefined && !HTTP_PAYMENT_HEADERS.includes(input.header)) {
    return failure(input, "APO-ENV-007", "header_required_for_base64", "envelope", "unsupported");
  }

  let decoded: Uint8Array;
  if (input.encoding === "base64-json") {
    if (input.header === undefined) {
      return failure(input, "APO-ENV-007", "header_required_for_base64", "envelope", "unsupported");
    }
    const result = decodeBase64(input.bytes, limits.maxDecodedBytesPerDocument);
    if (!result.ok) {
      return result.error === "decoded_document_bytes_exceeded"
        ? failure(input, "APO-ENV-002", "decoded_document_bytes_exceeded", "envelope", "stop")
        : failure(input, "APO-PRS-001", "invalid_base64", "parse", "stop");
    }
    decoded = result.bytes;
  } else {
    decoded = input.bytes;
  }

  if (decoded.length > limits.maxDecodedBytesPerDocument) {
    return failure(input, "APO-ENV-002", "decoded_document_bytes_exceeded", "envelope", "stop");
  }

  try {
    return {
      ok: true,
      text: new TextDecoder("utf-8", { fatal: true }).decode(decoded),
      decodedBytes: decoded.length,
    };
  } catch {
    return failure(input, "APO-PRS-002", "invalid_utf8", "parse", "stop");
  }
}
