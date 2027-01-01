# Understanding results

## Start with the conclusion, then the limits

A conclusion covers only the documents you supplied. `INVALID` outranks `CANNOT_DETERMINE`, and `CANNOT_DETERMINE` outranks `VALID`. Every result lists its limitations. Read them before acting on it.

When the signature or an unsupported extension prevents a decision, the reason appears beside the conclusion.

## Missing evidence

Payment requirements can be a full `PaymentRequired` document or one standalone `PaymentRequirements`. The standalone form names no resource, so the tool compares the resource named in the payment with your resource request. The result then says "The server's resource was not supplied, so it was not checked" (`APO-EVD-009`). If the server named a different resource, the tool cannot see it. Supply the full `PaymentRequired` document to check it.

Four inputs are required for `VALID`: the resource request, the payment requirements, the payment authorisation and an evaluation time. If one is absent, the result is `CANNOT_DETERMINE`.

Three inputs are optional: the facilitator's verify response, the settlement response and the fulfilment response. Leaving them out is reported (`APO-EVD-006` to `008`) but does not block `VALID`. If you supply one, it is checked. A response that says `isValid: true` or `success: true` is treated as a claim. A response that reports failure makes the result `INVALID`.

## Time

The tool never reads your clock. You choose the moment to test, in RFC 3339 form with whole seconds and an offset, such as `2027-01-15T08:00:00Z`.

A payment is in time only when `validAfter < time < validBefore`. Both exact boundaries are rejected, because the ERC-3009 reference code rejects them.

`APO-REL-009` tells you that the signed window is longer than `maxTimeoutSeconds`. It is information, not an error. The official client signs `validAfter` as `0`, so you will see it for most of its payments.

A payment can be in time here and still fail in practice. For example, a facilitator may refuse a payment that is about to expire.

## Signature

`VALID` means that an ordinary account, the payer, signed exactly this payment. The tool works this out from the documents, without the network. The result then says `signature_checked_offline_only`.

If the signature does not match the payer, the result is `CANNOT_DETERMINE`, not `INVALID`. A forged signature looks like this. So does a signature made for another chain, token or amount, and so can a payment from a smart wallet. **Do not accept such a payment on the strength of this result.** Check it on the chain or ask the facilitator.

A match has limits. The token name and version come from the documents, not from the token contract. If a server states the wrong name, the signature can match here and still fail on the chain.

## Other offers and extensions

A server can make several offers. The tool judges the one that the payment accepted. Offers outside the supported scope are named beside the result as not checked. They do not change what was signed. If the payment accepted an offer outside the scope, the result is `CANNOT_DETERMINE`.

An extension is extra x402 data. Four published extensions only describe or record a payment, so the tool names them and continues. **Read that notice.** The server can refuse the payment under an extension's rules, and the tool does not check them. Any other extension gives `CANNOT_DETERMINE`, because it could change what the payment means.

## Replay

The tool reports exact duplicates inside the documents you supplied. It cannot see earlier payments or the chain. `APO-REP-001` appears in every result to say that past use was not checked. No result means "this was not replayed".

## The redacted export

The export records the conclusion, checks and rule findings without the raw payload. It leaves out addresses, amounts, URLs, signatures, nonces and transaction identifiers.

It is not anonymous. It contains SHA-256 digests of your inputs, so anyone who holds the same file can match it to the export. It is also not a receipt. Review it before you share it. See [redacted export](stage2-export.md).

## Common findings

| Finding | What it usually means |
|---|---|
| `APO-CLS-004` to `007` with `CANNOT_DETERMINE` | The accepted offer is outside the supported scope, or it does not match a supported offer |
| `APO-CLS-004` to `007` with `NONE` | Another offer from the server is outside the supported scope and was not checked |
| `APO-SCH-009` | A document carries an x402 extension that could change what the payment means |
| `APO-SCH-013` | A document carries a known x402 extension. Its content was not checked |
| `APO-SCH-012` with `CANNOT_DETERMINE` | The signature is not 65 bytes long. It may come from a smart wallet, which the tool cannot check offline |
| `APO-REL-001` | The accepted offer does not match any offer the server made |
| `APO-REL-003`, `004`, `006` | The signed amount, asset or recipient differs from the accepted offer |
| `APO-REL-010`, `011` | The chosen time is outside the signed window |
| `APO-REL-015` | The payment uses the zero address as its asset, recipient or signer |
| `APO-REL-016` with `CANNOT_DETERMINE` | The signature does not match the payer. It may be forged, made for something else, or come from a smart wallet |
| `APO-REL-017` with `CANNOT_DETERMINE` | The signature has a form that common token contracts refuse from an ordinary account |
| `APO-REL-018` | The signature matches, but its last byte is 0 or 1. Some software converts it. A token contract that receives it unchanged may refuse it |

The [rule catalogue](stage2-rules.md) lists every rule.
