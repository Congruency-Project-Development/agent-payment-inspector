// Regenerates test-vectors/stage2/cases/client-interop.json inputs with the official x402 client.
// Offline and deterministic: the clock, nonce source and signing key are fixed, and network access throws.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { x402Client } from "@x402/core/client";
import { encodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { privateKeyToAccount } from "viem/accounts";

const NOW_SECONDS = 1_800_000_000;
const LABEL = "agent-payment-inspector public client-interop vector; never fund this account";
const target = fileURLToPath(new URL("../../test-vectors/stage2/cases/client-interop.json", import.meta.url));
const digest = (text) => createHash("sha256").update(text).digest();

globalThis.fetch = () => { throw new Error("network_denied"); };
Date.now = () => NOW_SECONDS * 1000;
let draws = 0;
globalThis.crypto.getRandomValues = (array) => {
  const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  for (let offset = 0; offset < bytes.length; offset += 32) {
    bytes.set(digest(`${LABEL}:${draws++}`).subarray(0, Math.min(32, bytes.length - offset)), offset);
  }
  return array;
};

// Derived at run time from a public label, so no key material is stored and nothing of value can be held by it.
const account = privateKeyToAccount(`0x${digest(LABEL).toString("hex")}`);
const url = "https://api.example.test/client-interop";
const offer = {
  scheme: "exact",
  network: "eip155:84532",
  amount: "10000",
  asset: "0x3333333333333333333333333333333333333333",
  payTo: "0x2222222222222222222222222222222222222222",
  maxTimeoutSeconds: 60,
  extra: { name: "Synthetic Token", version: "2" },
};
const paymentRequired = (overrides = {}) => ({
  x402Version: 2,
  error: "PAYMENT-SIGNATURE header is required",
  resource: { url, description: "Synthetic resource", mimeType: "application/json" },
  accepts: [offer],
  extensions: {},
  ...overrides,
});
const scenarios = {
  "client-exact-eip3009": paymentRequired(),
  "client-exact-eip3009-mixed-offers": paymentRequired({
    accepts: [
      { ...offer, scheme: "exact", network: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", asset: "SyntheticMint", payTo: "SyntheticRecipient", extra: {} },
      offer,
    ],
  }),
  "client-exact-eip3009-extension": paymentRequired({
    extensions: { "synthetic-extension": { info: { note: "synthetic" }, schema: {} } },
  }),
  "client-exact-eip3009-known-extension": paymentRequired({
    extensions: { bazaar: { info: { note: "synthetic" }, schema: {} } },
  }),
};

const generated = {};
for (const [id, required] of Object.entries(scenarios)) {
  const client = new x402Client().register("eip155:*", new ExactEvmScheme(account));
  // The synthetic token is not a client default asset; no value can move because nothing is submitted.
  client.setSpendControls(false);
  const payload = await client.createPaymentPayload(required);
  generated[id] = {
    inputs: [
      { source: "resource_request", input: { url, method: "GET" } },
      { source: "payment_requirements", input: required },
      { source: "payment_authorisation", input: JSON.parse(JSON.stringify(payload)) },
    ],
    headers: {
      "PAYMENT-REQUIRED": encodePaymentRequiredHeader(required),
      "PAYMENT-SIGNATURE": encodePaymentSignatureHeader(payload),
    },
  };
}

if (process.argv.includes("--print")) {
  console.log(JSON.stringify(generated, null, 2));
} else {
  const document = JSON.parse(readFileSync(target, "utf8"));
  const expected = structuredClone(document);
  for (const entry of expected.cases) Object.assign(entry, generated[entry.generatedFrom]);
  const text = `${JSON.stringify(expected, null, 2)}\n`;
  if (process.argv.includes("--write")) writeFileSync(target, text);
  else if (text !== readFileSync(target, "utf8")) throw new Error("client_vectors_differ_from_generator");
  console.log(`CLIENT_VECTORS_OK cases=${expected.cases.length}`);
}
