# Stage 1 profile

## Identity and scope

- Profile ID: `apo.x402.v2.http.exact.evm.eip3009`
- Profile revision: `1.0.0`
- Rule version: `apo-stage1-rules:1.0.0`
- Scope: one local interaction, at most six fixed source labels, raw UTF-8 JSON or standard-base64 HTTP-header JSON.
- Supported mechanism profile: x402 v2 HTTP, `exact`, CAIP-2 EVM (`eip155`), EIP-3009, and the `authorization` payment flow.

This profile describes classifier coverage only. It does not assert JSON Schema conformance, cryptographic validity, payment, settlement, fulfilment, ownership, replay status, or legal compliance. Stage 1 has no overall `VALID`, `INVALID`, or `CANNOT_DETERMINE` verdict.

## Exact upstream pins

All four profile sources use x402 Foundation commit `d77854d96fd2c1f002de7d2a7b9cd6d90360ed53`.

| Source | Path | Git blob |
|---|---|---|
| X2-CORE | `specs/x402-specification-v2.md` | `36c87af42c2a9625dfe07c966eb3ebd533ad2c32` |
| X2-HTTP | `specs/transports-v2/http.md` | `3a0a02fafa6cc7036387561e6657409328d8c519` |
| X2-EXACT | `specs/schemes/exact/scheme_exact.md` | `c284c4a266a3096eec9be5a37949f648cf45c634` |
| X2-EVM | `specs/schemes/exact/scheme_exact_evm.md` | `2fc002f2234498d80344e79a9ab266d878c0be49` |

Legacy recognition uses X1-CORE `specs/x402-specification-v1.md` (blob `0940e3abf16ec235989eace54707348e3a615d0a`) and X1-HTTP `specs/transports-v1/http.md` at the same commit. These are recognition boundaries, not v1 support.

## Local source mapping

The six source labels are local envelope semantics. They are not six x402 standard schemas.

| `SourceLabel` | Expected payload kind | Limitation |
|---|---|---|
| `resource_request` | `local.resource_request` | No universal x402 schema exists for the original resource request. |
| `payment_requirements` | `x402.payment_required` or `x402.payment_requirements` | A standalone requirements item has no declared version of its own. |
| `payment_authorisation` | `x402.payment_payload` | Signature and authorization material is opaque and unverified. |
| `facilitator_response` | `x402.verify_response` | Unversioned on the wire; `isValid` is supplied evidence only. |
| `settlement_response` | `x402.settlement_response` | A transaction hash or `success` field is not independent chain confirmation. |
| `fulfilment_response` | `local.fulfilment_response` | The application response body has no x402-standard fulfilment schema. |

Source metadata never overrides strong body shape evidence. A conflict produces the static source/kind finding instead of relabelling the body.

## HTTP header mapping

| Header | Expected association |
|---|---|
| `PAYMENT-REQUIRED` | v2 `PaymentRequired` |
| `PAYMENT-SIGNATURE` | v2 `PaymentPayload` |
| `PAYMENT-RESPONSE` | v2 settlement response |
| `X-PAYMENT` | recognised-unsupported v1 payload transport |
| `X-PAYMENT-RESPONSE` | recognised-unsupported v1 response transport |

Header metadata does not rewrite the detected body kind or create a declared protocol version. Base64 input requires one of these five headers. Raw decoded JSON with header metadata is allowed.

## Version and mechanism boundaries

Strong v2 anchors are collected before choosing a kind. Multiple strong kinds are ambiguous; no first-match priority resolves them. v1 shapes and legacy headers are recognised as unsupported and are never coerced to v2. Other numeric versions and string versions are not coerced.

Verify and settlement responses normally have `declaredVersion: null` and `shapeVersion: null`. A CAIP-2-looking network is evidence, not proof of a declared version.

Every requirement alternative is classified independently and in input order. `scheme: exact`, an `eip155` CAIP namespace, absent or `eip3009` asset-transfer method, and absent or `authorization` payment flow are supported. Other values or an uninterpretable entry make only that entry unsupported. No `accepts[]` entry is selected for the caller.

Extensions remain uninterpreted data. Domain fields, signature/address/nonce encoding, time ordering, amount equality, and other schema or semantic checks are outside this classifier.

## Resource contract

| Limit | Default |
|---|---:|
| Documents | 6 |
| Encoded bytes per document | 1,048,576 |
| Decoded bytes per document | 1,048,576 |
| Total encoded bytes | 2,097,152 |
| Total decoded bytes | 2,097,152 |
| Container depth | 32 |
| Items per array | 10,000 |
| UTF-8 bytes per decoded string | 65,536 |
| Findings per inspection call | 1,000 |

Overrides may only tighten these values. Every override must be a positive integer no greater than its default; invalid configuration throws `RangeError` before input access. Root container depth is 1. Byte budgets apply independently to supplied and decoded representations.

## Stage 1 implementation boundary

The inspection functions implement bounded raw/base64 decoding, lossless duplicate-safe parsing, conservative classification, deterministic interaction aggregation, and the resource/output limits above. They emit no overall validation verdict and perform no network, filesystem, clock, randomness, locale-sensitive, DOM, payment-service, or adapter operation. Stage 2 schema/relationship validation and all browser/CLI adapters are separate packages.
