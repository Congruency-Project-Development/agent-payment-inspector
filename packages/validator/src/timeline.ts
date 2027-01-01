import type { DocumentInspection, InteractionInspection, JsonValue, SourceLabel } from "@congruency-project/agent-payment-inspector-core";
import type { Stage2Finding, TimelineEntry } from "./contracts.js";
import { addFinding } from "./evidence.js";
import { parseRfc3339, parseUint256 } from "./lexemes.js";

export interface TimelineEvaluation {
  readonly entries: readonly TimelineEntry[];
  readonly findings: readonly Stage2Finding[];
  readonly findingChecks: Readonly<Record<string, readonly string[]>>;
  readonly limitations: readonly string[];
}

// 9999-12-31T23:59:59Z. RFC 3339 has no form for a later year, but ERC-3009 allows any uint256 second.
const MAX_RFC3339_SECONDS = 253_402_300_799n;

type JsonObject = { readonly [key: string]: JsonValue };

function isPlainObject(value: JsonValue | undefined): value is JsonObject {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function floorDiv(value: bigint, divisor: bigint): bigint {
  const quotient = value / divisor;
  return value % divisor !== 0n && value < 0n ? quotient - 1n : quotient;
}

function pad(value: bigint, length: number): string {
  return value.toString().padStart(length, "0");
}

function civilFromDays(days: bigint): readonly [bigint, bigint, bigint] {
  const shifted = days + 719_468n;
  const era = floorDiv(shifted, 146_097n);
  const dayOfEra = shifted - era * 146_097n;
  const yearOfEra = (dayOfEra - dayOfEra / 1_460n + dayOfEra / 36_524n - dayOfEra / 146_096n) / 365n;
  let year = yearOfEra + era * 400n;
  const dayOfYear = dayOfEra - (365n * yearOfEra + yearOfEra / 4n - yearOfEra / 100n);
  const monthPrime = (5n * dayOfYear + 2n) / 153n;
  const day = dayOfYear - (153n * monthPrime + 2n) / 5n + 1n;
  const month = monthPrime + (monthPrime < 10n ? 3n : -9n);
  if (month <= 2n) year += 1n;
  return [year, month, day];
}

export function formatUnixSeconds(seconds: bigint): string {
  const days = floorDiv(seconds, 86_400n);
  const secondsOfDay = seconds - days * 86_400n;
  const [year, month, day] = civilFromDays(days);
  const hour = secondsOfDay / 3_600n;
  const minute = (secondsOfDay % 3_600n) / 60n;
  const second = secondsOfDay % 60n;
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}Z`;
}

function unknownEntry(document: DocumentInspection, inputIndex: number): TimelineEntry {
  return {
    eventId: `timeline-${document.source}-evidence_supplied-`,
    source: document.source,
    category: "evidence_supplied",
    evidence: { source: document.source, pointer: "" },
    timestamp: null,
    unixSeconds: null,
    order: { kind: "unknown", inputIndex },
  };
}

function localEntry(document: DocumentInspection, inputIndex: number, object: JsonObject): TimelineEntry {
  if (typeof object.timestamp === "string") {
    const parsed = parseRfc3339(object.timestamp);
    if (parsed !== null) {
      const pointer = "/timestamp";
      return {
        eventId: `timeline-${document.source}-local_observation-${pointer}`,
        source: document.source,
        category: "local_observation",
        evidence: { source: document.source, pointer },
        timestamp: parsed.rfc3339,
        unixSeconds: parsed.unixSeconds.toString(),
        order: { kind: "timestamp", tieBreaker: `timeline-${document.source}-local_observation-${pointer}` },
      };
    }
  }
  return unknownEntry(document, inputIndex);
}

function boundaryEntry(source: SourceLabel, key: "validAfter" | "validBefore", seconds: bigint): TimelineEntry {
  const pointer = `/payload/authorization/${key}`;
  const eventId = `timeline-${source}-validity_boundary-${pointer}`;
  return {
    eventId,
    source,
    category: "validity_boundary",
    evidence: { source, pointer },
    timestamp: seconds <= MAX_RFC3339_SECONDS ? formatUnixSeconds(seconds) : null,
    unixSeconds: seconds.toString(),
    order: { kind: "timestamp", tieBreaker: eventId },
  };
}

export function evaluateTimeline(
  inspection: InteractionInspection,
  limits: { readonly maxTimelineEntries: number },
): TimelineEvaluation {
  const known: TimelineEntry[] = [];
  const unknown: TimelineEntry[] = [];
  const findings: Stage2Finding[] = [];
  const findingChecks: Record<string, string[]> = {};
  const limitations = new Set<string>();
  inspection.documents.forEach((document, inputIndex) => {
    const candidate = document.candidate;
    if (!isPlainObject(candidate)) return;
    if (document.classification.kind === "local.resource_request" || document.classification.kind === "local.fulfilment_response") {
      const entry = localEntry(document, inputIndex, candidate);
      if (entry.order.kind === "timestamp") known.push(entry);
      else unknown.push(entry);
      return;
    }
    unknown.push(unknownEntry(document, inputIndex));
    if (document.classification.kind === "x402.payment_payload") {
      const payload = isPlainObject(candidate.payload) ? candidate.payload : undefined;
      const authorization = isPlainObject(payload?.authorization) ? payload.authorization : undefined;
      if (authorization !== undefined) {
        for (const key of ["validAfter", "validBefore"] as const) {
          const seconds = typeof authorization[key] === "string" ? parseUint256(authorization[key]) : null;
          if (seconds !== null) known.push(boundaryEntry(document.source, key, seconds));
        }
      }
    }
  });
  known.sort((left, right) => {
    const leftSeconds = BigInt(left.unixSeconds as string);
    const rightSeconds = BigInt(right.unixSeconds as string);
    if (leftSeconds !== rightSeconds) return leftSeconds < rightSeconds ? -1 : 1;
    return left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0;
  });
  let entries = [...known, ...unknown];
  if (entries.length > limits.maxTimelineEntries) {
    entries = entries.slice(0, limits.maxTimelineEntries);
    addFinding({ findings, findingChecks }, ["timeline"], {
      findingId: "conclusion-interaction-APO-LIM-003-null",
      ruleId: "APO-LIM-003",
      messageKey: "timeline_limit_exceeded",
      effect: "CANNOT_DETERMINE",
      source: null,
      pointer: null,
      evidence: [],
    });
    limitations.add("timeline_limit_exceeded");
  }
  return { entries, findings, findingChecks, limitations: [...limitations].sort() };
}
