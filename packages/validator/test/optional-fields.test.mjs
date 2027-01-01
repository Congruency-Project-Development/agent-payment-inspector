import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { validateInteraction } from "../dist/index.js";

const read = (name) => JSON.parse(readFileSync(`examples/valid/${name}.json`, "utf8"));
const required = read("payment-requirements");
const payment = read("payment-authorisation");
const payer = payment.payload.authorization.from;
const { network } = payment.accepted;
const base = {
  resource_request: read("resource-request"),
  payment_requirements: required,
  payment_authorisation: payment,
  facilitator_response: { isValid: true, payer },
  settlement_response: { success: true, payer, transaction: `0x${"c".repeat(64)}`, network, amount: payment.accepted.amount },
};

async function run(edit) {
  const documents = structuredClone(base);
  edit(documents);
  return validateInteraction(Object.entries(documents).map(([source, value]) => ({
    source, encoding: "utf8-json", bytes: new TextEncoder().encode(JSON.stringify(value)),
  })), { evaluationTime: "2027-01-15T08:00:00Z" });
}
function set(documents, source, path, value) {
  const keys = path.split("/").slice(1);
  const last = keys.pop();
  keys.reduce((target, key) => target[key], documents[source])[last] = value;
}
const schema = (result) => result.findings.filter((entry) => entry.ruleId.startsWith("APO-SCH-"))
  .map((entry) => [entry.ruleId, entry.source, entry.pointer]);

// The fields that the schemas in @x402/core 2.35.0 read as absent when they are null.
const resourceFields = ["description", "mimeType", "serviceName", "tags", "iconUrl"];
const nullable = {
  payment_requirements: ["/error", "/extensions", ...resourceFields.map((key) => `/resource/${key}`)],
  payment_authorisation: ["/resource", "/extensions", ...resourceFields.map((key) => `/resource/${key}`)],
  facilitator_response: ["/invalidReason", "/invalidMessage", "/payer", "/extra", "/extensions"],
  settlement_response: ["/errorReason", "/errorMessage", "/payer", "/amount", "/extra", "/extensions"],
};

test("an optional field set to null gives the same result as an absent field", async () => {
  assert.equal((await run(() => {})).conclusion, "VALID");
  for (const [source, paths] of Object.entries(nullable)) {
    for (const path of paths) {
      const result = await run((documents) => set(documents, source, path, null));
      assert.deepEqual(schema(result), [], `${source}${path}`);
      assert.equal(result.conclusion, "VALID", `${source}${path}`);
    }
  }
});

test("an extra object in a verify or settlement response is a known field", async () => {
  for (const source of ["facilitator_response", "settlement_response"]) {
    const result = await run((documents) => set(documents, source, "/extra", { note: "synthetic" }));
    assert.deepEqual(schema(result), [], source);
    assert.equal(result.limitations.includes("unknown_property_uninterpreted"), false, source);
    assert.equal(result.conclusion, "VALID", source);
  }
});

test("null is still the wrong type everywhere else", async () => {
  for (const [source, path] of [
    ["payment_requirements", "/resource/url"],
    ["payment_authorisation", "/accepted/amount"],
    ["payment_authorisation", "/accepted/extra/name"],
    ["payment_authorisation", "/payload/signature"],
    ["payment_authorisation", "/payload/authorization/nonce"],
    ["settlement_response", "/transaction"],
    ["resource_request", "/method"],
    ["resource_request", "/timestamp"],
  ]) {
    assert.notEqual((await run((documents) => set(documents, source, path, null))).conclusion, "VALID", `${source}${path}`);
  }
  const tag = await run((documents) => set(documents, "payment_requirements", "/resource/tags", [null]));
  assert.deepEqual(schema(tag), [["APO-SCH-002", "payment_requirements", "/resource/tags/0"]]);
});

test("a wrong type or an inconsistent reason is still found in an optional field", async () => {
  for (const [source, paths] of Object.entries(nullable)) {
    for (const path of paths) {
      const result = await run((documents) => set(documents, source, path, true));
      assert.ok(schema(result).some(([rule, , pointer]) => rule === "APO-SCH-002" && pointer === path), `${source}${path}`);
      assert.equal(result.conclusion, "INVALID", `${source}${path}`);
    }
  }
  const message = await run((documents) => set(documents, "settlement_response", "/errorMessage", "failed"));
  assert.deepEqual(schema(message), [["APO-SCH-011", "settlement_response", "/errorMessage"]]);
});

test("a service name and a tag need one to 32 characters", async () => {
  for (const [length, rules] of [[0, 1], [1, 0], [32, 0], [33, 1]]) {
    const text = "a".repeat(length);
    for (const [path, value, pointer] of [["/resource/serviceName", text, "/resource/serviceName"], ["/resource/tags", [text], "/resource/tags/0"]]) {
      const result = await run((documents) => set(documents, "payment_requirements", path, value));
      assert.deepEqual(schema(result), rules ? [["APO-SCH-005", "payment_requirements", pointer]] : [], `${pointer} ${length}`);
    }
  }
});
