import type { JsonValue } from "@congruency-project/agent-payment-inspector-core";
import { isLosslessNumber } from "lossless-json";
import type { ParsedIntegerLexeme, ParsedRfc3339, Stage2ResourceLimits } from "./contracts.js";

const MAX_SAFE_INTEGER = 9_007_199_254_740_991n;
const MAX_UINT256 = (1n << 256n) - 1n;

export const DEFAULT_STAGE2_RESOURCE_LIMITS: Readonly<Stage2ResourceLimits> = Object.freeze({
  maxRequirementEntries: 128,
  maxValidationFindings: 1_000,
  maxTimelineEntries: 64,
  maxExportBytes: 1_048_576,
});

type LimitKey = keyof Stage2ResourceLimits;

function resolveLimit(key: LimitKey, overrides?: Partial<Stage2ResourceLimits>): number {
  const value: unknown = overrides !== undefined && Object.hasOwn(overrides, key)
    ? overrides[key]
    : DEFAULT_STAGE2_RESOURCE_LIMITS[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > DEFAULT_STAGE2_RESOURCE_LIMITS[key]) {
    throw new RangeError(`${key} must be a positive integer no greater than its default`);
  }
  return value;
}

export function resolveStage2ResourceLimits(overrides?: Partial<Stage2ResourceLimits>): Stage2ResourceLimits {
  return {
    maxRequirementEntries: resolveLimit("maxRequirementEntries", overrides),
    maxValidationFindings: resolveLimit("maxValidationFindings", overrides),
    maxTimelineEntries: resolveLimit("maxTimelineEntries", overrides),
    maxExportBytes: resolveLimit("maxExportBytes", overrides),
  };
}

export function parseUint256(value: string): bigint | null {
  if (!/^(?:0|[1-9][0-9]*)$/.test(value)) return null;
  const parsed = BigInt(value);
  return parsed <= MAX_UINT256 ? parsed : null;
}

export function parseTimeoutSeconds(value: JsonValue | undefined): ParsedIntegerLexeme | null {
  if (value === undefined || !isLosslessNumber(value)) return null;
  const lexeme = value.toString();
  const match = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/.exec(lexeme);
  if (match === null || match[1] === "-") return null;
  const integerPart = match[2];
  if (integerPart === undefined) return null;
  const fractionalPart = match[3] ?? "";
  let digits = `${integerPart}${fractionalPart}`.replace(/^0+/, "");
  if (digits === "") return null;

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
    if (digits === "") return null;
  } else if (scale > 0) {
    if (digits.length + scale > 16) return null;
    digits = `${digits}${"0".repeat(scale)}`;
  }
  if (digits.length > 16) return null;
  const parsed = BigInt(digits);
  return parsed > 0n && parsed <= MAX_SAFE_INTEGER ? { lexeme, value: parsed } : null;
}

function floorDiv(value: bigint, divisor: bigint): bigint {
  const quotient = value / divisor;
  return value % divisor !== 0n && value < 0n ? quotient - 1n : quotient;
}

function daysFromCivil(year: bigint, month: bigint, day: bigint): bigint {
  const adjustedYear = year - (month <= 2n ? 1n : 0n);
  const era = floorDiv(adjustedYear, 400n);
  const yearOfEra = adjustedYear - era * 400n;
  const adjustedMonth = month + (month > 2n ? -3n : 9n);
  const dayOfYear = (153n * adjustedMonth + 2n) / 5n + day - 1n;
  const dayOfEra = yearOfEra * 365n + yearOfEra / 4n - yearOfEra / 100n + dayOfYear;
  return era * 146_097n + dayOfEra - 719_468n;
}

function isLeapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

export function parseRfc3339(value: string): ParsedRfc3339 | null {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(Z|([+-])([0-9]{2}):([0-9]{2}))$/.exec(value);
  if (match === null) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (month === undefined || day === undefined || year === undefined || hour === undefined || minute === undefined || second === undefined) {
    return null;
  }
  const daysInMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maximumDay = daysInMonth[month - 1];
  if (month < 1 || month > 12 || maximumDay === undefined || day < 1 || day > maximumDay) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  let offsetSeconds = 0n;
  if (match[7] !== "Z") {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) return null;
    offsetSeconds = BigInt(offsetHour * 3_600 + offsetMinute * 60);
    if (match[8] === "-") offsetSeconds = -offsetSeconds;
  }
  const unixSeconds = daysFromCivil(BigInt(year), BigInt(month), BigInt(day)) * 86_400n
    + BigInt(hour * 3_600 + minute * 60 + second) - offsetSeconds;
  return { rfc3339: value, unixSeconds };
}

export function isEvmAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

export function isZeroAddress(value: string): boolean {
  return /^0x0{40}$/.test(value);
}

export function isEvmSignature(value: string): boolean {
  return /^0x[0-9a-fA-F]{130}$/.test(value);
}

export function isHexBytes(value: string): boolean {
  return value.length % 2 === 0 && /^0x[0-9a-fA-F]*$/.test(value);
}

export function isEvmNonce(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value);
}

export const isTransactionHash = isEvmNonce;

export function isEvmNetwork(value: string): boolean {
  // CAIP-2 allows at most 32 characters after the namespace.
  return /^eip155:[1-9][0-9]{0,31}$/.test(value);
}

export function isHttpUrl(value: string): boolean {
  if (new TextEncoder().encode(value).length > 2_048) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

export function isHttpToken(value: string): boolean {
  return /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(value);
}

export function isPrintableAscii(value: string, maximumLength = 32): boolean {
  return value.length <= maximumLength && /^[\x20-\x7e]*$/.test(value);
}
