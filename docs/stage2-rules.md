# Stage 2 rule catalogue

Rule version: `apo-stage2-rules:1.2.0`. Overall precedence is deterministic `INVALID`, then blocking `CANNOT_DETERMINE`, then `VALID`. Informational findings and historical replay `UNKNOWN` remain visible without blocking evidence-consistency `VALID`.

| Rules | Message keys | Effect |
|---|---|---|
| `APO-SCH-001`–`008` | required property, wrong JSON type, noncanonical decimal, EVM encoding, HTTP resource, timestamp, empty accepts, required EIP-3009 domain | `INVALID` |
| `APO-SCH-009` | `extension_uninterpreted` | `CANNOT_DETERMINE` |
| `APO-SCH-010` | `unknown_property_uninterpreted` | `NONE` |
| `APO-SCH-011` | `response_shape_inconsistent` | `INVALID` |
| `APO-SCH-012` | `signature_form_unsupported` | `CANNOT_DETERMINE` |
| `APO-SCH-013` | `known_extension_not_checked` | `NONE` |
| `APO-REL-001` | `accepted_not_offered` | `INVALID` |
| `APO-REL-002`–`007` | resource, amount, asset, network, recipient, payer mismatch | `INVALID` |
| `APO-REL-008` | `authorization_window_invalid` | `INVALID` |
| `APO-REL-009` | `authorization_window_exceeds_timeout` | `NONE` |
| `APO-REL-010`–`011` | not yet valid, expired | `INVALID` |
| `APO-REL-012`–`013` | declared verify invalid, declared settlement failed | `INVALID` |
| `APO-REL-014` | `settlement_pending` | `CANNOT_DETERMINE` |
| `APO-REL-015` | `zero_address_rejected` | `INVALID` |
| `APO-REL-016` | `signature_signer_mismatch` | `CANNOT_DETERMINE` |
| `APO-REL-017` | `signature_not_canonical` | `CANNOT_DETERMINE` |
| `APO-REL-018` | `signature_recovery_id_converted` | `NONE` |
| `APO-EVD-001`–`005` | required document/candidate, evaluation time, comparison operand missing | `CANNOT_DETERMINE` |
| `APO-EVD-006`–`008` | optional verification, settlement, fulfilment evidence absent | `NONE` |
| `APO-EVD-009` | `server_resource_not_supplied` | `NONE` |
| `APO-DUP-001`–`002` | exact duplicate requirement/candidate in supplied interaction | `NONE` |
| `APO-REP-001` | `historical_replay_not_evaluated` | replay `UNKNOWN`, overall `NONE` |
| `APO-LIM-001`–`003` | requirement, finding, timeline cap exceeded | `CANNOT_DETERMINE` |
| `APO-LIM-004` | `export_size_limit_exceeded` | export processing error; source conclusion unchanged |

Schema rule details are: `001 required_property_missing`, `002 wrong_json_type`, `003 noncanonical_decimal`, `004 evm_encoding_invalid`, `005 http_resource_invalid`, `006 timestamp_invalid`, `007 empty_accepts`, `008 required_eip3009_extra_missing`, `009 extension_uninterpreted`, `010 unknown_property_uninterpreted`, `011 response_shape_inconsistent`, `012 signature_form_unsupported`, and `013 known_extension_not_checked`.

Relationship comparison uses exact canonical values. `validAfter` and `validBefore` are exclusive, as ERC-3009 requires: `t <= validAfter` is not yet valid and `t >= validBefore` is expired. `APO-REL-009` reports a signed window longer than `maxTimeoutSeconds` as information only, because x402 v2 does not set that limit and the official client signs `validAfter` as `0`. Declared `true` responses are supplied claims, never independent chain proof. Duplicate offers and candidates never establish historical non-replay.

`APO-REL-015` applies to the accepted offer and the signed authorization, not to other offers in the same document. It covers the asset, the recipient (`payTo` and `to`) and the signer (`from`). No token contract exists at the zero address, and ERC-3009 requires a zero signer to be refused. ERC-3009 does not forbid a zero recipient. Rejecting one is a rule of this product, because widely used token contracts refuse the transfer. A token that allows it would be wrongly reported as `INVALID`.

`APO-SCH-003` allows `0` and any other canonical decimal up to the `uint256` maximum for `amount`, `value`, `validAfter` and `validBefore`. `maxTimeoutSeconds` must be a positive safe integer.

An `eip155` network holds a decimal chain number of 1 to 32 digits, because CAIP-2 allows at most 32 characters after the namespace. A longer number is `APO-SCH-004`, also in an `exact` offer that the payment did not accept.

Some optional fields can be `null`, which means the same as absent. The official x402 schemas do this. The fields are `error`, `extensions`, the payment's `resource`, every `resource` field except `url`, and in the verify and settlement responses the reason, message, `payer`, `amount` and `extra` fields. In every other field `null` is `APO-SCH-002`. A `serviceName` or a tag needs 1 to 32 characters.

`APO-SCH-012` applies to a `payload.signature` that is whole bytes of hexadecimal but not 65 bytes long. An ordinary account signs with 65 bytes. A contract wallet can use another length (ERC-1271), and a wallet that is not deployed yet can use an ERC-6492 wrapper. Only the chain shows whether the payer is a contract, so the tool does not decide. A signature that is not whole bytes of hexadecimal is `APO-SCH-004`.

`APO-REL-016` to `018` apply to a 65-byte signature. The tool rebuilds the EIP-712 message that ERC-3009 defines, recovers the signer and compares it with `from`. It works offline, on the supplied documents only. The `signature_consistency` check is `PASS` when they match, and the result then carries the limitation `signature_checked_offline_only`. In every other case the check is `UNKNOWN` and the limitation is `signature_not_verified`.

- `016`: the recovered signer is not the payer, or no signer can be recovered. The signature may be forged, or made for another chain, token or amount. A contract wallet can also accept a signature that fails here. Only the chain shows whether the payer is a contract, so the result is not `INVALID`.
- `017`: `s` is in the upper half of its range, or the last byte is not 0, 1, 27 or 28. Common token contracts refuse these forms for an ordinary account.
- `018`: the last byte is 0 or 1. Common token contracts accept only 27 or 28. Some x402 software converts the value before it submits the payment, so the tool converts it too and says so.

A match does not show that the token contract would accept the payment. The tool uses the chain and contract address in the accepted offer, and the token name and version in `extra`. If those differ from the real contract, the contract refuses the payment. The tool also cannot see that a nonce was used or cancelled.

`APO-SCH-013` names each of four published x402 extensions when a document carries one: `bazaar`, `builder-code`, `offer-receipt` and `payment-identifier`. They describe, attribute or record a payment. None changes the amount, token, recipient or signed message. The tool does not check their content, so the result carries the limitation `known_extension_not_checked`. A server can still refuse a payment under an extension's own rules, for example when a required identifier is absent. Any other extension is `APO-SCH-009`. That includes sign-in, which adds another signature, and gas sponsoring, which adds a token approval.

The tool judges only the offer that the payment accepted. `APO-CLS-004` to `007` report an offer with an unsupported scheme, network, transfer method or payment flow. Their effect is `NONE`, and the result carries `other_offers_not_checked`, only when the accepted offer exactly equals a supported offer from the server. In every other case they keep the effect `CANNOT_DETERMINE`. An offer that is malformed (`APO-CLS-011` and `013`) always blocks `VALID`.

A standalone `PaymentRequirements` names no resource. The payment's own `resource.url` is then compared with the resource request. `APO-EVD-009` then says that the server's resource was not supplied, so it was not checked. It does not change the conclusion. If the payment names no resource either, `APO-EVD-005` also applies.

`APO-DUP-001` reports each group of identical offers once. Its replay indicator lists every offer in the group.

Rule version 1.2.0 added `APO-REL-015` to `018`, `APO-EVD-009`, `APO-SCH-012` and `APO-SCH-013`. Unsupported offers beside a supported accepted offer, and the four extensions, no longer block `VALID`. `VALID` now needs a matching signature. Before, no signature was checked. Signatures of another length were `APO-SCH-004` before. It also changed the numeric range, the standalone comparison and the grouping of duplicates described above.

Rule version 1.1.0 made `APO-REL-009` informational and rejected both exact time boundaries. Version 1.0.0 returned `INVALID` for `APO-REL-009` and accepted both exact boundaries.

`test-vectors/stage2/manifest.json` contains the complete bidirectional `task6RuleCoverage` index. `npm run test:conformance` requires all 47 rules to have triggering cases and every case declaration to map back to its rule. Existing focused suites replay exact pointers, effects, statuses, boundaries, and limitations.
