import { parse, parseLosslessNumber } from "lossless-json";
import type { Finding, JsonValue, SourceLabel } from "./contracts.js";

export type JsonParseResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly finding: Finding };

interface ObjectFrame {
  readonly kind: "object";
  readonly keys: Set<string>;
  expectKey: boolean;
}

interface ArrayFrame {
  readonly kind: "array";
}

function finding(source: SourceLabel, ruleId: string, messageKey: string): Finding {
  return { ruleId, messageKey, phase: "parse", source, pointer: null, effect: "stop" };
}

function isValueDelimiter(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 44 || code === 93 || code === 125;
}

function containsEqualValueDuplicate(text: string): boolean {
  const stack: Array<ObjectFrame | ArrayFrame> = [];
  let index = 0;

  while (index < text.length) {
    const code = text.charCodeAt(index);
    if (code === 32 || code === 9 || code === 10 || code === 13) {
      index += 1;
      continue;
    }
    if (code === 123) {
      stack.push({ kind: "object", keys: new Set(), expectKey: true });
      index += 1;
      continue;
    }
    if (code === 91) {
      stack.push({ kind: "array" });
      index += 1;
      continue;
    }
    if (code === 125 || code === 93) {
      stack.pop();
      index += 1;
      continue;
    }
    if (code === 44) {
      const parent = stack[stack.length - 1];
      if (parent?.kind === "object") parent.expectKey = true;
      index += 1;
      continue;
    }
    if (code === 58) {
      index += 1;
      continue;
    }
    if (code === 34) {
      const start = index;
      index += 1;
      while (index < text.length) {
        const stringCode = text.charCodeAt(index);
        if (stringCode === 92) {
          index += 2;
        } else if (stringCode === 34) {
          index += 1;
          break;
        } else {
          index += 1;
        }
      }

      const parent = stack[stack.length - 1];
      if (parent?.kind === "object" && parent.expectKey) {
        const key = JSON.parse(text.slice(start, index)) as string;
        if (parent.keys.has(key)) return true;
        parent.keys.add(key);
        parent.expectKey = false;
      }
      continue;
    }

    while (index < text.length && !isValueDelimiter(text.charCodeAt(index))) index += 1;
  }

  return false;
}

export function parseJson(text: string, source: SourceLabel): JsonParseResult {
  let duplicate = false;
  let value: JsonValue;

  try {
    value = parse(text, null, {
      parseNumber: parseLosslessNumber,
      onDuplicateKey: () => {
        duplicate = true;
        throw new SyntaxError();
      },
    }) as JsonValue;
  } catch {
    return {
      ok: false,
      finding: duplicate
        ? finding(source, "APO-PRS-004", "duplicate_key")
        : finding(source, "APO-PRS-003", "malformed_json"),
    };
  }

  if (containsEqualValueDuplicate(text)) {
    return { ok: false, finding: finding(source, "APO-PRS-004", "duplicate_key") };
  }

  return { ok: true, value };
}
