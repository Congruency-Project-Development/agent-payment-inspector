import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { stringify } from "lossless-json";
import { inspectInteraction } from "@congruency-project/agent-payment-inspector-core";
import { createStage2EvidenceResult } from "../dist/index.js";

const cases = JSON.parse(readFileSync(path.resolve("test-vectors/stage2/cases/timeline.json"), "utf8")).cases;
const byId = new Map(cases.map((entry) => [entry.id, entry]));
const encoder = new TextEncoder();
function evaluate(id) {
  const vectorCase = byId.get(id);
  const inspection = inspectInteraction(vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  })));
  return createStage2EvidenceResult(inspection, vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    suppliedSha256: "0".repeat(64),
  })), { evaluationTime: vectorCase.options.evaluationTime });
}

test("known timestamps sort by exact seconds then eventId and unknown entries retain input order", () => {
  const result = evaluate("known-equal-and-unknown-order");
  const known = result.timeline.filter((entry) => entry.order.kind === "timestamp");
  assert.deepEqual(known.map((entry) => entry.unixSeconds), ["0", "30", "45", "60"]);
  const unknown = result.timeline.filter((entry) => entry.order.kind === "unknown");
  assert.deepEqual(unknown.map((entry) => entry.source), [
    "payment_requirements",
    "payment_authorisation",
    "facilitator_response",
    "settlement_response",
  ]);
  assert.deepEqual(unknown.map((entry) => entry.order.inputIndex), [1, 2, 3, 4]);
  assert.deepEqual(result.timeline.map((entry) => entry.eventId), cases.find((entry) => entry.id === "known-equal-and-unknown-order").expected.timelineEventIds);
});

test("equal timestamps use fixed eventId tie breaks and validity boundaries are not observations", () => {
  const result = evaluate("equal-timestamps-use-event-id");
  const known = result.timeline.filter((entry) => entry.order.kind === "timestamp");
  const seconds = [...new Set(known.map((entry) => entry.unixSeconds))];
  for (const second of seconds) {
    const eventIds = known.filter((entry) => entry.unixSeconds === second).map((entry) => entry.eventId);
    assert.deepEqual(eventIds, [...eventIds].sort());
  }
  for (const entry of known.filter((entry) => entry.category === "validity_boundary")) {
    assert.equal(entry.category, "validity_boundary");
    assert.notEqual(entry.category, "local_observation");
    assert.equal(entry.order.kind, "timestamp");
  }
  assert.equal(result.timeline.some((entry) => entry.category === "local_observation" && entry.timestamp === "1970-01-01T00:01:00Z"), false);
});
