import type { JsonValue } from "@congruency-project/agent-payment-inspector-core";
import { isLosslessNumber } from "lossless-json";

type NormalisedValue = null | boolean | string | number | readonly NormalisedValue[] | { readonly [key: string]: NormalisedValue };

function normalise(value: JsonValue): NormalisedValue {
  if (isLosslessNumber(value)) return { $losslessNumber: value.toString() };
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(normalise);
  const result: { [key: string]: NormalisedValue } = Object.create(null) as { [key: string]: NormalisedValue };
  const object = value as { readonly [key: string]: JsonValue };
  for (const key of Object.keys(object).sort()) result[key] = normalise(object[key] as JsonValue);
  return result;
}

export function canonicalJson(value: JsonValue): string {
  return JSON.stringify(normalise(value));
}
