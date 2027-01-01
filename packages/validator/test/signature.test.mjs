import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createRedactedExport, serializeDiagnosticExport, validateInteraction } from "../dist/index.js";

const read = (name) => JSON.parse(readFileSync(`examples/valid/${name}.json`, "utf8"));
// The official x402 client signed this example, so the expected signer does not come from this repository's code.
const official = {
  resource_request: read("resource-request"),
  payment_requirements: read("payment-requirements"),
  payment_authorisation: read("payment-authorisation"),
};
const order = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;

async function run(edit = () => {}) {
  const documents = structuredClone(official);
  edit(documents.payment_authorisation, documents.payment_requirements.accepts[0]);
  return validateInteraction(Object.entries(documents).map(([source, value]) => ({
    source, encoding: "utf8-json", bytes: new TextEncoder().encode(JSON.stringify(value)),
  })), { evaluationTime: "2027-01-15T08:00:00Z" });
}
function outcome(result) {
  return {
    conclusion: result.conclusion,
    check: result.checks.find((entry) => entry.checkId === "signature_consistency")?.status,
    rules: result.findings.filter((entry) => entry.pointer === "/payload/signature").map((entry) => entry.ruleId),
    limits: result.limitations.filter((entry) => entry.startsWith("signature_") && !entry.startsWith("signature_form")),
  };
}
const parts = ({ payload }) => ({ r: payload.signature.slice(2, 66), s: payload.signature.slice(66, 130), v: payload.signature.slice(130) });
const matched = { conclusion: "VALID", check: "PASS", rules: [], limits: ["signature_checked_offline_only"] };
const undecided = (rule) => ({ conclusion: "CANNOT_DETERMINE", check: "UNKNOWN", rules: [rule], limits: ["signature_not_verified"] });

test("a signature that the official client made matches its payer", async () => {
  assert.deepEqual(outcome(await run()), matched);
  assert.deepEqual(outcome(await run((payment) => {
    payment.payload.signature = `0x${payment.payload.signature.slice(2).toUpperCase()}`;
    payment.payload.authorization.from = payment.payload.authorization.from.toLowerCase();
  })), matched);
});

test("a signature over another chain, contract, token name, version or signed field does not match", async () => {
  const both = (edit) => (payment, offer) => { edit(payment.accepted); edit(offer); };
  const edits = {
    chain: both((entry) => { entry.network = "eip155:8453"; }),
    hugeChain: both((entry) => { entry.network = `eip155:${"9".repeat(32)}`; }),
    contract: both((entry) => { entry.asset = "0x4444444444444444444444444444444444444444"; }),
    name: both((entry) => { entry.extra.name = "Other Token"; }),
    version: both((entry) => { entry.extra.version = "1"; }),
    from: (payment) => { payment.payload.authorization.from = "0x1111111111111111111111111111111111111111"; },
    validAfter: (payment) => { payment.payload.authorization.validAfter = "1"; },
    validBefore: (payment) => { payment.payload.authorization.validBefore = "1800000061"; },
    nonce: (payment) => { payment.payload.authorization.nonce = `0x${"1".repeat(64)}`; },
    value: (payment, offer) => { for (const entry of [payment.accepted, offer]) entry.amount = "10001"; payment.payload.authorization.value = "10001"; },
    to: (payment, offer) => {
      for (const entry of [payment.accepted, offer]) entry.payTo = "0x5555555555555555555555555555555555555555";
      payment.payload.authorization.to = "0x5555555555555555555555555555555555555555";
    },
  };
  for (const [name, edit] of Object.entries(edits)) assert.deepEqual(outcome(await run(edit)), undecided("APO-REL-016"), name);
});

test("a forged or unrecoverable signature does not match", async () => {
  for (const signature of [
    `0x${"11".repeat(64)}1b`,
    `0x${"00".repeat(64)}1b`,
    `0x${"ff".repeat(32)}${"11".repeat(32)}1b`,
    `0x${"00".repeat(31)}05${"11".repeat(32)}1b`,
  ]) assert.deepEqual(outcome(await run((payment) => { payment.payload.signature = signature; })), undecided("APO-REL-016"), signature);
  assert.deepEqual(outcome(await run((payment) => {
    const { r, s, v } = parts(payment);
    payment.payload.signature = `0x${r}${s}${v === "1c" ? "1b" : "1c"}`;
  })), undecided("APO-REL-016"));
});

test("a signature form that an ordinary account cannot settle is not decided", async () => {
  assert.deepEqual(outcome(await run((payment) => {
    const { r, s, v } = parts(payment);
    const high = (order - BigInt(`0x${s}`)).toString(16).padStart(64, "0");
    payment.payload.signature = `0x${r}${high}${v === "1c" ? "1b" : "1c"}`;
  })), undecided("APO-REL-017"));
  for (const v of ["02", "1a", "1d", "ff"]) {
    assert.deepEqual(outcome(await run((payment) => { payment.payload.signature = payment.payload.signature.slice(0, 130) + v; })), undecided("APO-REL-017"), v);
  }
});

test("a final byte of 0 or 1 matches and is reported, because x402 software converts it", async () => {
  const converted = (payment) => {
    payment.payload.signature = payment.payload.signature.slice(0, 130) + (parts(payment).v === "1c" ? "01" : "00");
  };
  const result = await run(converted);
  assert.deepEqual(outcome(result), { ...matched, rules: ["APO-REL-018"] });
  assert.equal(result.findings.find((entry) => entry.ruleId === "APO-REL-018").effect, "NONE");
  assert.deepEqual(outcome(await run((payment) => {
    converted(payment);
    payment.payload.authorization.nonce = `0x${"1".repeat(64)}`;
  })), undecided("APO-REL-016"));
});

test("the check does not run without its operands, and a contradiction still gives INVALID", async () => {
  assert.deepEqual(outcome(await run((payment) => { payment.payload.signature = `0x${"11".repeat(200)}`; })), undecided("APO-SCH-012"));
  for (const edit of [
    (payment) => { payment.payload.authorization.nonce = "0x12"; },
    (payment) => { delete payment.accepted.extra.name; },
    (payment) => { payment.payload.authorization.validBefore = "1e3"; },
  ]) {
    const { conclusion, check, limits } = outcome(await run(edit));
    assert.deepEqual({ conclusion, check, limits }, { conclusion: "INVALID", check: "UNKNOWN", limits: ["signature_not_verified"] });
  }
  const overpaid = await run((payment) => { payment.payload.authorization.value = "20000"; });
  assert.equal(overpaid.conclusion, "INVALID");
  assert.deepEqual(outcome(overpaid).rules, ["APO-REL-016"]);
});

test("the export carries the signature check without the signature or an address", async () => {
  const text = serializeDiagnosticExport(await createRedactedExport(await run((payment) => { payment.payload.signature = `0x${"11".repeat(64)}1b`; })));
  const exported = JSON.parse(text);
  const check = exported.checks.find((entry) => entry.checkId === "signature_consistency");
  assert.equal(check.status, "UNKNOWN");
  assert.equal(check.findingIds.length, 1);
  assert.ok(exported.findings.some((entry) => entry.ruleId === "APO-REL-016" && entry.messageKey === "signature_signer_mismatch"));
  assert.ok(exported.limitations.includes("signature_not_verified"));
  assert.equal(/1111|6bf8/i.test(text.replace(/[0-9a-f]{64}/g, "")), false);
});
