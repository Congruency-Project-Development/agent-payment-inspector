// Signs the payments in the synthetic Stage 2 vectors, so that each case shows only the fault that it names.
// Offline and deterministic. It uses viem, not the validator's own code, so the vectors test that code independently.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { privateKeyToAccount } from "viem/accounts";

const LABEL = "agent-payment-inspector public synthetic vector signer; never fund this account";
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const files = ["relationships", "time-replay", "timeline"];
const write = process.argv.includes("--write");
// Derived at run time from a public label, so no key material is stored and nothing of value can be held by it.
const account = privateKeyToAccount(`0x${createHash("sha256").update(LABEL).digest("hex")}`);
const payer = account.address.toLowerCase();
const types = {
  TransferWithAuthorization: [
    { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
  ],
};

const body = (signature) => signature.slice(0, 130);
const recovery = (signature) => Number.parseInt(signature.slice(130), 16) - 27;
const byte = (value) => value.toString(16).padStart(2, "0");
// These cases name a fault in the signature itself.
const faults = {
  "signature-other-chain": { domain: { chainId: 84532n } },
  "signature-other-token-name": { domain: { name: "Other Token" } },
  "signature-high-s": {
    change: (signature) => `${signature.slice(0, 66)}${(ORDER - BigInt(`0x${signature.slice(66, 130)}`)).toString(16).padStart(64, "0")}${byte(28 - recovery(signature))}`,
  },
  "signature-recovery-id-converted": { change: (signature) => `${body(signature)}${byte(recovery(signature))}` },
  "signature-recovery-id-unsupported": { change: (signature) => `${body(signature)}1d` },
  "signature-length-unsupported": { change: (signature) => `${signature}${signature.slice(2)}` },
};

async function signatureFor(id, payment) {
  const { accepted, payload: { authorization } } = payment;
  const { from: _, ...signed } = authorization;
  const fault = faults[id] ?? {};
  const signature = await account.signTypedData({
    domain: {
      name: accepted.extra.name,
      version: accepted.extra.version,
      chainId: BigInt(accepted.network.slice("eip155:".length)),
      verifyingContract: accepted.asset,
      ...fault.domain,
    },
    types,
    primaryType: "TransferWithAuthorization",
    // A case can leave out or zero a field on purpose. The signature then covers the value that an honest payer would sign.
    message: { ...signed, from: account.address, value: BigInt(signed.value ?? accepted.amount), validAfter: BigInt(signed.validAfter), validBefore: BigInt(signed.validBefore) },
  });
  return fault.change?.(signature) ?? signature;
}

let signedCases = 0;
for (const name of files) {
  const target = fileURLToPath(new URL(`../../test-vectors/stage2/cases/${name}.json`, import.meta.url));
  const original = readFileSync(target, "utf8");
  let text = original;
  for (const { id, inputs } of JSON.parse(original).cases) {
    const payment = inputs.find((entry) => entry.source === "payment_authorisation")?.input;
    if (typeof payment?.payload?.signature !== "string") continue;
    const start = text.indexOf(`"id": "${id}"`);
    const next = text.indexOf('\n      "id": "', start + 1);
    const end = next < 0 ? text.length : next;
    const signature = await signatureFor(id, payment);
    // Number lexemes matter in these files, so only the two text values change.
    const block = text.slice(start, end)
      .replaceAll(/"signature": "0x[0-9a-fA-F]*"/g, `"signature": "${signature}"`)
      .replaceAll(/"(from|payer)": "0x1{40}"/g, `"$1": "${payer}"`);
    text = text.slice(0, start) + block + text.slice(end);
    signedCases += 1;
  }
  if (write) writeFileSync(target, text);
  else if (text !== original) throw new Error(`synthetic_signatures_differ:${name}`);
}
console.log(`SYNTHETIC_SIGNATURES_OK cases=${signedCases} payer=${payer}`);
