import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { isEvmAddress, isEvmNetwork, isEvmNonce, isEvmSignature, parseUint256 } from "./lexemes.js";

/** Every value that an EIP-3009 TransferWithAuthorization signature covers, as the payment declares it. */
export interface SignedTransfer {
  readonly network: string;
  readonly asset: string;
  readonly name: string;
  readonly version: string;
  readonly from: string;
  readonly to: string;
  readonly value: string;
  readonly validAfter: string;
  readonly validBefore: string;
  readonly nonce: string;
}

export type SignatureOutcome = "matched" | "matched_after_conversion" | "signer_mismatch" | "not_canonical" | "not_evaluated";

const encoder = new TextEncoder();
const hashText = (text: string): Uint8Array => keccak_256(encoder.encode(text));
const domainType = hashText("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
const transferType = hashText("TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");

function toBytes(hex: string): Uint8Array {
  return Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
}

function word(value: bigint): Uint8Array {
  return toBytes(value.toString(16).padStart(64, "0"));
}

function join(...parts: readonly Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
}

function recoverAddress(r: bigint, s: bigint, recovery: number, digest: Uint8Array): string | null {
  try {
    const point = new secp256k1.Signature(r, s, recovery).recoverPublicKey(digest);
    const hash = keccak_256(point.toBytes(false).subarray(1));
    return `0x${Array.from(hash.subarray(12), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  } catch {
    // The values are out of range, or no public key exists for them.
    return null;
  }
}

/**
 * Recovers the signer offline and compares it with the payer. Only an ordinary account is covered: a contract
 * wallet decides for itself which signatures it accepts, so no outcome here shows that a payment is invalid.
 */
export function checkTransferSignature(transfer: SignedTransfer, signature: string): SignatureOutcome {
  const value = parseUint256(transfer.value);
  const validAfter = parseUint256(transfer.validAfter);
  const validBefore = parseUint256(transfer.validBefore);
  if (!isEvmNetwork(transfer.network) || !isEvmAddress(transfer.asset) || !isEvmAddress(transfer.from)
    || !isEvmAddress(transfer.to) || !isEvmNonce(transfer.nonce) || !isEvmSignature(signature)
    || value === null || validAfter === null || validBefore === null) return "not_evaluated";
  // No EIP-712 domain can hold a larger chain id, so nothing can have been signed for it.
  const chainId = parseUint256(transfer.network.slice("eip155:".length));
  if (chainId === null) return "signer_mismatch";

  const r = BigInt(`0x${signature.slice(2, 66)}`);
  const s = BigInt(`0x${signature.slice(66, 130)}`);
  const v = Number.parseInt(signature.slice(130), 16);
  const converted = v === 0 || v === 1;
  if ((!converted && v !== 27 && v !== 28) || s > secp256k1.Point.Fn.ORDER / 2n) return "not_canonical";

  const domain = keccak_256(join(
    domainType, hashText(transfer.name), hashText(transfer.version), word(chainId), word(BigInt(transfer.asset)),
  ));
  const message = keccak_256(join(
    transferType, word(BigInt(transfer.from)), word(BigInt(transfer.to)), word(value), word(validAfter), word(validBefore),
    toBytes(transfer.nonce.slice(2)),
  ));
  const digest = keccak_256(join(Uint8Array.of(0x19, 0x01), domain, message));
  if (recoverAddress(r, s, converted ? v : v - 27, digest) !== transfer.from.toLowerCase()) return "signer_mismatch";
  return converted ? "matched_after_conversion" : "matched";
}
