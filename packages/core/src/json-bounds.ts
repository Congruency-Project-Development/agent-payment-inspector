import type { Finding, ResourceLimits, SourceLabel } from "./contracts.js";

type Expect =
  | "value"
  | "end"
  | "arrayFirstValueOrEnd"
  | "arrayValue"
  | "arrayCommaOrEnd"
  | "objectFirstKeyOrEnd"
  | "objectKey"
  | "objectColon"
  | "objectValue"
  | "objectCommaOrEnd";

interface Frame {
  readonly kind: "array" | "object";
  items: number;
}

type StringScanResult =
  | { readonly ok: true; readonly next: number }
  | { readonly ok: false; readonly finding: Finding };

function finding(
  source: SourceLabel,
  ruleId: string,
  messageKey: string,
  phase: Finding["phase"],
): Finding {
  return { ruleId, messageKey, phase, source, pointer: null, effect: "stop" };
}

function malformed(source: SourceLabel): Finding {
  return finding(source, "APO-PRS-003", "malformed_json", "parse");
}

function isValueExpectation(expect: Expect): boolean {
  return expect === "value" || expect === "arrayFirstValueOrEnd" || expect === "arrayValue" || expect === "objectValue";
}

function hexValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 48;
  if (code >= 65 && code <= 70) return code - 55;
  if (code >= 97 && code <= 102) return code - 87;
  return -1;
}

function readHex4(text: string, start: number): number {
  if (start + 4 > text.length) return -1;
  let value = 0;
  for (let index = start; index < start + 4; index += 1) {
    const digit = hexValue(text.charCodeAt(index));
    if (digit < 0) return -1;
    value = value * 16 + digit;
  }
  return value;
}

function scanString(
  text: string,
  start: number,
  source: SourceLabel,
  limits: ResourceLimits,
): StringScanResult {
  let byteLength = 0;
  let index = start + 1;

  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === 34) return { ok: true, next: index + 1 };
    if (code < 0x20) return { ok: false, finding: malformed(source) };

    let unitLength: number;
    if (code === 92) {
      if (index + 1 >= text.length) return { ok: false, finding: malformed(source) };
      const escape = text.charCodeAt(index + 1);
      if (escape === 117) {
        const first = readHex4(text, index + 2);
        if (first < 0) return { ok: false, finding: malformed(source) };
        index += 5;
        if (first >= 0xd800 && first <= 0xdbff && text.charCodeAt(index + 1) === 92 && text.charCodeAt(index + 2) === 117) {
          const second = readHex4(text, index + 3);
          if (second >= 0xdc00 && second <= 0xdfff) {
            unitLength = 4;
            index += 6;
          } else {
            unitLength = 3;
          }
        } else {
          unitLength = first <= 0x7f ? 1 : first <= 0x7ff ? 2 : 3;
        }
      } else if (
        escape === 34 || escape === 47 || escape === 92 || escape === 98 ||
        escape === 102 || escape === 110 || escape === 114 || escape === 116
      ) {
        unitLength = 1;
        index += 1;
      } else {
        return { ok: false, finding: malformed(source) };
      }
    } else {
      const codePoint = text.codePointAt(index)!;
      unitLength = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
      if (codePoint > 0xffff) index += 1;
    }

    byteLength += unitLength;
    if (byteLength > limits.maxStringBytes) {
      return { ok: false, finding: finding(source, "APO-BND-003", "string_bytes_exceeded", "bounds") };
    }
    index += 1;
  }

  return { ok: false, finding: malformed(source) };
}

function scanNumber(text: string, start: number): number {
  let index = start;
  if (text.charCodeAt(index) === 45) index += 1;
  if (index >= text.length) return -1;

  const integer = text.charCodeAt(index);
  if (integer === 48) {
    index += 1;
  } else if (integer >= 49 && integer <= 57) {
    do {
      index += 1;
    } while (text.charCodeAt(index) >= 48 && text.charCodeAt(index) <= 57);
  } else {
    return -1;
  }

  if (text.charCodeAt(index) === 46) {
    index += 1;
    if (!(text.charCodeAt(index) >= 48 && text.charCodeAt(index) <= 57)) return -1;
    do {
      index += 1;
    } while (text.charCodeAt(index) >= 48 && text.charCodeAt(index) <= 57);
  }

  const exponent = text.charCodeAt(index);
  if (exponent === 101 || exponent === 69) {
    index += 1;
    const sign = text.charCodeAt(index);
    if (sign === 43 || sign === 45) index += 1;
    if (!(text.charCodeAt(index) >= 48 && text.charCodeAt(index) <= 57)) return -1;
    do {
      index += 1;
    } while (text.charCodeAt(index) >= 48 && text.charCodeAt(index) <= 57);
  }

  return index;
}

export function preflightJson(text: string, source: SourceLabel, limits: ResourceLimits): Finding | null {
  const stack: Frame[] = [];
  let expect: Expect = "value";
  let index = 0;

  const completeValue = (): Expect => {
    if (stack.length === 0) return "end";
    const parent = stack[stack.length - 1]!;
    return parent.kind === "array" ? "arrayCommaOrEnd" : "objectCommaOrEnd";
  };

  const countArrayValue = (): Finding | null => {
    if (stack.length === 0) return null;
    const parent = stack[stack.length - 1]!;
    if (parent.kind !== "array" || (expect !== "arrayFirstValueOrEnd" && expect !== "arrayValue")) return null;
    parent.items += 1;
    return parent.items > limits.maxArrayItems
      ? finding(source, "APO-BND-002", "array_items_exceeded", "bounds")
      : null;
  };

  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === 32 || code === 9 || code === 10 || code === 13) {
      index += 1;
      continue;
    }

    if (code === 91 || code === 123) {
      if (!isValueExpectation(expect)) return malformed(source);
      const counted = countArrayValue();
      if (counted !== null) return counted;
      if (stack.length >= limits.maxDepth) {
        return finding(source, "APO-BND-001", "depth_exceeded", "bounds");
      }
      const kind = code === 91 ? "array" : "object";
      stack.push({ kind, items: 0 });
      expect = kind === "array" ? "arrayFirstValueOrEnd" : "objectFirstKeyOrEnd";
      index += 1;
      continue;
    }

    if (code === 93 || code === 125) {
      if (stack.length === 0) return malformed(source);
      const parent = stack[stack.length - 1]!;
      if (code === 93) {
        if (parent.kind !== "array" || (expect !== "arrayFirstValueOrEnd" && expect !== "arrayCommaOrEnd")) {
          return malformed(source);
        }
      } else if (parent.kind !== "object" || (expect !== "objectFirstKeyOrEnd" && expect !== "objectCommaOrEnd")) {
        return malformed(source);
      }
      stack.pop();
      expect = completeValue();
      index += 1;
      continue;
    }

    if (code === 44) {
      if (stack.length === 0) return malformed(source);
      const parent = stack[stack.length - 1]!;
      if (parent.kind === "array" && expect === "arrayCommaOrEnd") {
        expect = "arrayValue";
      } else if (parent.kind === "object" && expect === "objectCommaOrEnd") {
        expect = "objectKey";
      } else {
        return malformed(source);
      }
      index += 1;
      continue;
    }

    if (code === 58) {
      if (stack.length === 0 || stack[stack.length - 1]!.kind !== "object" || expect !== "objectColon") {
        return malformed(source);
      }
      expect = "objectValue";
      index += 1;
      continue;
    }

    if (code === 34) {
      const isKey = expect === "objectFirstKeyOrEnd" || expect === "objectKey";
      if (!isKey && !isValueExpectation(expect)) return malformed(source);
      if (!isKey) {
        const counted = countArrayValue();
        if (counted !== null) return counted;
      }
      const scanned = scanString(text, index, source, limits);
      if (!scanned.ok) return scanned.finding;
      index = scanned.next;
      if (isKey) {
        expect = "objectColon";
      } else {
        expect = completeValue();
      }
      continue;
    }

    if (isValueExpectation(expect)) {
      const counted = countArrayValue();
      if (counted !== null) return counted;

      if (code === 116 && text.slice(index, index + 4) === "true") {
        index += 4;
      } else if (code === 102 && text.slice(index, index + 5) === "false") {
        index += 5;
      } else if (code === 110 && text.slice(index, index + 4) === "null") {
        index += 4;
      } else {
        const next = scanNumber(text, index);
        if (next < 0) return malformed(source);
        index = next;
      }
      expect = completeValue();
      continue;
    }

    return malformed(source);
  }

  return expect === "end" && stack.length === 0 ? null : malformed(source);
}
