import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createRedactedExport, serializeDiagnosticExport, validateInteraction } from "../dist/index.js";

const read = (name) => JSON.parse(readFileSync(`examples/valid/${name}.json`, "utf8"));
const base = {
  resource_request: read("resource-request"),
  payment_requirements: read("payment-requirements"),
  payment_authorisation: read("payment-authorisation"),
};

async function run(edit) {
  const documents = structuredClone(base);
  edit(documents.payment_requirements, documents.payment_authorisation, documents);
  return validateInteraction(Object.entries(documents).map(([source, value]) => ({
    source, encoding: "utf8-json", bytes: new TextEncoder().encode(JSON.stringify(value)),
  })), { evaluationTime: "2027-01-15T08:00:00Z" });
}
const effects = (result, prefix) => result.findings.filter((entry) => entry.ruleId.startsWith(prefix) && entry.pointer !== "/extensions")
  .map((entry) => [entry.ruleId, entry.effect, entry.pointer]);
const limited = (result, name) => result.limitations.includes(name);

const others = {
  network: [(offer) => ({ ...offer, network: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" }), "APO-CLS-005", "network"],
  scheme: [(offer) => ({ ...offer, scheme: "upto" }), "APO-CLS-004", "scheme"],
  transferMethod: [(offer) => ({ ...offer, extra: { ...offer.extra, assetTransferMethod: "permit2" } }), "APO-CLS-006", "extra/assetTransferMethod"],
  paymentFlow: [(offer) => ({ ...offer, extra: { ...offer.extra, paymentFlow: "escrow" } }), "APO-CLS-007", "extra/paymentFlow"],
};

test("an offer that the payment did not accept is listed as not checked and does not block VALID", async () => {
  for (const [name, [make, rule, field]] of Object.entries(others)) {
    for (const position of [0, 1]) {
      const result = await run((required) => { required.accepts.splice(position, 0, make(required.accepts[0])); });
      assert.equal(result.conclusion, "VALID", name);
      assert.deepEqual(effects(result, "APO-CLS"), [[rule, "NONE", `/accepts/${position}/${field}`]], name);
      assert.ok(limited(result, "other_offers_not_checked"), name);
      const exported = JSON.parse(serializeDiagnosticExport(await createRedactedExport(result)));
      assert.ok(exported.limitations.includes("other_offers_not_checked"), name);
      assert.ok(exported.findings.some((entry) => entry.ruleId === rule && entry.pointer === `/accepts/${position}/${field}`), name);
    }
  }
  assert.equal(limited(await run(() => {}), "other_offers_not_checked"), false);
});

test("an unsupported offer that the payment accepted never gives VALID", async () => {
  for (const [name, [make]] of Object.entries(others)) {
    for (const keepSupported of [false, true]) {
      const result = await run((required, payment) => {
        const other = make(required.accepts[0]);
        required.accepts = keepSupported ? [required.accepts[0], other] : [other];
        payment.accepted = other;
      });
      assert.notEqual(result.conclusion, "VALID", `${name} ${keepSupported}`);
      assert.equal(limited(result, "other_offers_not_checked"), false, name);
      assert.ok(result.findings.some((entry) => entry.source === "payment_requirements" && entry.effect === "CANNOT_DETERMINE"), name);
    }
  }
});

test("other offers stay blocking until the payment matches a supported offer", async () => {
  const add = (required) => required.accepts.push(others.network[0](required.accepts[0]));
  const changed = await run((required) => { add(required); required.accepts[0].amount = "20000"; });
  assert.equal(changed.conclusion, "INVALID");
  assert.deepEqual(effects(changed, "APO-CLS-005").map(([, effect]) => effect), ["CANNOT_DETERMINE"]);
  const absent = await run((required, _, documents) => { add(required); delete documents.payment_authorisation; });
  assert.equal(absent.conclusion, "CANNOT_DETERMINE");
  assert.equal(limited(absent, "other_offers_not_checked"), false);
});

test("a malformed offer still blocks VALID", async () => {
  for (const edit of [
    (required) => { required.accepts.push("text"); },
    (required) => { const { payTo: _, ...rest } = required.accepts[0]; required.accepts.push(rest); },
    (required) => { const { payTo: _, ...rest } = required.accepts[0]; required.accepts.push({ ...rest, scheme: "upto" }); },
  ]) assert.equal((await run(edit)).conclusion, "CANNOT_DETERMINE");
  assert.equal((await run((required) => { required.accepts.push({ ...required.accepts[0], amount: "1e3" }); })).conclusion, "INVALID");
});

const known = ["bazaar", "builder-code", "offer-receipt", "payment-identifier"];

test("a known extension is named, not checked, and does not block VALID", async () => {
  for (const name of known) {
    const result = await run((required, payment) => {
      required.extensions = { [name]: { info: { required: true }, schema: {} } };
      payment.extensions = required.extensions;
    });
    assert.equal(result.conclusion, "VALID", name);
    assert.deepEqual(result.findings.filter((entry) => entry.ruleId === "APO-SCH-013").map((entry) => [entry.messageKey, entry.effect, entry.source, entry.pointer]), [
      ["known_extension_not_checked", "NONE", "payment_requirements", `/extensions/${name}`],
      ["known_extension_not_checked", "NONE", "payment_authorisation", `/extensions/${name}`],
    ], name);
    assert.ok(limited(result, "known_extension_not_checked"));
    const exported = JSON.parse(serializeDiagnosticExport(await createRedactedExport(result)));
    assert.ok(exported.limitations.includes("known_extension_not_checked"));
    assert.ok(exported.findings.some((entry) => entry.ruleId === "APO-SCH-013" && entry.pointer === `/extensions/${name}`));
  }
});

test("any other extension blocks VALID, alone or beside a known one, and its name is not repeated", async () => {
  for (const name of ["sign-in-with-x", "eip2612GasSponsoring", "erc20ApprovalGasSponsoring", "synthetic", "Bazaar", "bazaar ", "constructor", "__proto__"]) {
    for (const document of ["payment_requirements", "payment_authorisation"]) {
      const result = await run((_, __, documents) => {
        documents[document].extensions = JSON.parse(`{"bazaar":{},${JSON.stringify(name)}:{}}`);
      });
      assert.equal(result.conclusion, "CANNOT_DETERMINE", name);
      assert.ok(result.findings.some((entry) => entry.ruleId === "APO-SCH-009" && entry.pointer === "/extensions" && entry.source === document), name);
      assert.ok(limited(result, "extension_uninterpreted"));
    }
  }
});

test("the export keeps the reason when an inspection rule decides the result", async () => {
  const exportOf = async (result) => JSON.parse(serializeDiagnosticExport(await createRedactedExport(result)));
  const accepted = await exportOf(await run((required, payment) => {
    payment.accepted = others.scheme[0](required.accepts[0]);
    required.accepts = [payment.accepted];
  }));
  assert.ok(accepted.findings.some((entry) => entry.messageKey === "unsupported_scheme" && entry.effect === "CANNOT_DETERMINE"));
  const broken = await exportOf(await validateInteraction([{
    source: "payment_requirements", encoding: "utf8-json", bytes: new TextEncoder().encode("{secret"),
  }], { evaluationTime: "2027-01-15T08:00:00Z" }));
  assert.equal(broken.conclusion, "INVALID");
  assert.ok(broken.findings.some((entry) => entry.messageKey === "malformed_json" && entry.effect === "INVALID"));
  assert.equal(JSON.stringify(broken).includes("secret"), false);
});

test("a known extension never hides a contradiction", async () => {
  const result = await run((required) => { required.extensions = { bazaar: {} }; required.accepts[0].amount = "20000"; });
  assert.equal(result.conclusion, "INVALID");
});
