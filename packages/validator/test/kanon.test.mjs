import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { validateInteraction } from "../dist/index.js";

// Cases written by another project. test-vectors/kanon/README.md gives the source commit and explains each difference.
const root = path.resolve("test-vectors/kanon");
const expected = {
  "amount-insufficient": ["AMOUNT_INSUFFICIENT", "INVALID", ["APO-REL-003"]],
  "cross-chain-replay": ["SIGNER_MISMATCH", "CANNOT_DETERMINE", ["APO-REL-016"]],
  "cross-contract-replay": ["SIGNER_MISMATCH", "CANNOT_DETERMINE", ["APO-REL-016"]],
  "domain-name-mismatch": ["SIGNER_MISMATCH", "CANNOT_DETERMINE", ["APO-REL-016"]],
  "expired": ["EXPIRED", "INVALID", ["APO-REL-011"]],
  "expired-at-valid-before": ["EXPIRED", "INVALID", ["APO-REL-011"]],
  "network-mismatch": ["NETWORK_MISMATCH", "INVALID", ["APO-REL-001", "APO-REL-005"]],
  "nonce-replay": ["NONCE_REPLAY", "VALID", []],
  "not-yet-valid": ["NOT_YET_VALID", "INVALID", ["APO-REL-010"]],
  "not-yet-valid-at-valid-after": ["NOT_YET_VALID", "INVALID", ["APO-REL-010"]],
  "sig-malleable-high-s": ["SIG_MALLEABLE", "CANNOT_DETERMINE", ["APO-REL-017"]],
  "valid-baseline": ["VALID", "VALID", []],
  "valid-last-second": ["VALID", "VALID", []],
};
const fileFor = (name) => `eip3009/x402-evm-eip3009-${name}-001.json`;

test("the Kanon files are complete, unchanged copies", () => {
  const sums = readFileSync(path.join(root, "SHA256SUMS"), "utf8").trim().split("\n").map((line) => line.split("  "));
  const files = readdirSync(path.join(root, "eip3009")).map((name) => `eip3009/${name}`).sort();
  assert.deepEqual(files, Object.keys(expected).map(fileFor).sort());
  assert.deepEqual(sums.map(([, file]) => file).sort(), files);
  for (const [digest, file] of sums) {
    assert.equal(createHash("sha256").update(readFileSync(path.join(root, file))).digest("hex"), digest, file);
  }
});

for (const [name, [reason, conclusion, rules]] of Object.entries(expected)) {
  test(`Kanon case ${name}: Kanon says ${reason}, the inspector says ${conclusion}`, async () => {
    const { network, input, context, expected: theirs } = JSON.parse(readFileSync(path.join(root, fileFor(name)), "utf8"));
    assert.equal(theirs.reason_code, reason);
    const documents = {
      resource_request: { url: input.resource.url, method: "GET" },
      payment_requirements: { x402Version: 2, error: "payment required", resource: input.resource, accepts: [{ ...input.accepted, network }] },
      payment_authorisation: input,
    };
    const result = await validateInteraction(Object.entries(documents).map(([source, value]) => ({
      source, encoding: "utf8-json", bytes: new TextEncoder().encode(JSON.stringify(value)),
    })), { evaluationTime: new Date(context.verification_time * 1000).toISOString().replace(".000Z", "Z") });
    assert.equal(result.conclusion, conclusion);
    assert.deepEqual([...new Set(result.findings.filter((entry) => entry.effect !== "NONE").map((entry) => entry.ruleId))].sort(), rules);
    assert.ok(result.findings.some((entry) => entry.ruleId === "APO-REP-001"));
  });
}
