import type { ResourceLimits } from "./contracts.js";

export const DEFAULT_RESOURCE_LIMITS: Readonly<ResourceLimits> = Object.freeze({
  maxDocuments: 6,
  maxEncodedBytesPerDocument: 1_048_576,
  maxDecodedBytesPerDocument: 1_048_576,
  maxTotalEncodedBytes: 2_097_152,
  maxTotalDecodedBytes: 2_097_152,
  maxDepth: 32,
  maxArrayItems: 10_000,
  maxStringBytes: 65_536,
  maxFindings: 1_000,
});

type LimitKey = keyof ResourceLimits;

function resolveLimit(key: LimitKey, overrides?: Partial<ResourceLimits>): number {
  const value: unknown = overrides !== undefined && Object.hasOwn(overrides, key)
    ? overrides[key]
    : DEFAULT_RESOURCE_LIMITS[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > DEFAULT_RESOURCE_LIMITS[key]) {
    throw new RangeError(`${key} must be a positive integer no greater than its default`);
  }
  return value;
}

export function resolveResourceLimits(overrides?: Partial<ResourceLimits>): ResourceLimits {
  return {
    maxDocuments: resolveLimit("maxDocuments", overrides),
    maxEncodedBytesPerDocument: resolveLimit("maxEncodedBytesPerDocument", overrides),
    maxDecodedBytesPerDocument: resolveLimit("maxDecodedBytesPerDocument", overrides),
    maxTotalEncodedBytes: resolveLimit("maxTotalEncodedBytes", overrides),
    maxTotalDecodedBytes: resolveLimit("maxTotalDecodedBytes", overrides),
    maxDepth: resolveLimit("maxDepth", overrides),
    maxArrayItems: resolveLimit("maxArrayItems", overrides),
    maxStringBytes: resolveLimit("maxStringBytes", overrides),
    maxFindings: resolveLimit("maxFindings", overrides),
  };
}
