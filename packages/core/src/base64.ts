export type Base64DecodeError = "invalid_base64" | "decoded_document_bytes_exceeded";

export type Base64DecodeResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly error: Base64DecodeError };

function sextet(byte: number): number {
  if (byte >= 65 && byte <= 90) return byte - 65;
  if (byte >= 97 && byte <= 122) return byte - 71;
  if (byte >= 48 && byte <= 57) return byte + 4;
  if (byte === 43) return 62;
  if (byte === 47) return 63;
  return -1;
}

export function decodeBase64(input: Uint8Array, maxDecodedBytes: number): Base64DecodeResult {
  if (input.length % 4 !== 0) {
    return { ok: false, error: "invalid_base64" };
  }

  let padding = 0;
  if (input.length > 0 && input[input.length - 1] === 61) padding += 1;
  if (input.length > 1 && input[input.length - 2] === 61) padding += 1;

  const contentLength = input.length - padding;
  for (let index = 0; index < contentLength; index += 1) {
    if (sextet(input[index]!) < 0) {
      return { ok: false, error: "invalid_base64" };
    }
  }
  for (let index = contentLength; index < input.length; index += 1) {
    if (input[index] !== 61) {
      return { ok: false, error: "invalid_base64" };
    }
  }

  if (padding === 2 && (sextet(input[input.length - 3]!) & 0x0f) !== 0) {
    return { ok: false, error: "invalid_base64" };
  }
  if (padding === 1 && (sextet(input[input.length - 2]!) & 0x03) !== 0) {
    return { ok: false, error: "invalid_base64" };
  }

  const decodedLength = (input.length / 4) * 3 - padding;
  if (decodedLength > maxDecodedBytes) {
    return { ok: false, error: "decoded_document_bytes_exceeded" };
  }

  const bytes = new Uint8Array(decodedLength);
  let outputIndex = 0;
  for (let index = 0; index < input.length; index += 4) {
    const first = sextet(input[index]!);
    const second = sextet(input[index + 1]!);
    const third = input[index + 2] === 61 ? 0 : sextet(input[index + 2]!);
    const fourth = input[index + 3] === 61 ? 0 : sextet(input[index + 3]!);

    if (outputIndex < decodedLength) bytes[outputIndex++] = (first << 2) | (second >> 4);
    if (outputIndex < decodedLength) bytes[outputIndex++] = ((second & 0x0f) << 4) | (third >> 2);
    if (outputIndex < decodedLength) bytes[outputIndex++] = ((third & 0x03) << 6) | fourth;
  }

  return { ok: true, bytes };
}
