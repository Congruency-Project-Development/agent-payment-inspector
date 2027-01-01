# Stage 2 validation contracts

Stage 2 consumes the unchanged Stage 1 inspection API and evaluates only the declared `apo.x402.v2.http.exact.evm.eip3009.evidence-consistency:1.0.0` scope. The only overall wire conclusions are `VALID`, `INVALID`, and `CANNOT_DETERMINE`; sub-check statuses remain `PASS`, `FAIL`, and `UNKNOWN`.

`VALID` means every requirement in the declared evidence-consistency scope passed. This includes an offline match between the signature and the payer. It does not prove that the token contract would accept the payment, or prove balance, chain confirmation, payment, settlement, identity, ownership, fulfilment, historical non-replay, legal compliance, or real-world intent. Required evidence is the resource request, payment requirements, payment authorization, and an explicit usable RFC 3339 evaluation time. Verify, settlement, and fulfilment responses are optional, but supplied responses are schema-checked and declared outcomes are evaluated.

The public API is:

```ts
validateInteraction(inputs, options?): Promise<Stage2ValidationResult>
validateInspectedInteraction(inspection, descriptors, options?): Stage2ValidationResult
createRedactedExport(result): Promise<DiagnosticExport>
serializeDiagnosticExport(value): string
```

`validateInteraction` inspects once and hashes supplied bytes with Web Crypto SHA-256. `validateInspectedInteraction` is the deterministic pure seam. No wall clock, locale, network, facilitator, account, history, private key, or payment execution is consulted. Amounts and timestamps use exact integer arithmetic.

Stage 2 defaults are 128 requirement entries, 1,000 validation findings, 64 timeline entries, and 1,048,576 export bytes. Overrides only tighten. Invalid limit configuration throws before input access; unusable evaluation-time evidence returns `CANNOT_DETERMINE`. Finding and timeline truncation cannot hide known `INVALID` or manufacture `VALID`.

Replay indicators cover exact duplicates only within the supplied interaction. Historical replay is always unevaluated. See `stage2-rules.md` for the versioned rules, `stage2-export.md` for disclosure boundaries, and `stage2-cli.md` / `stage2-browser.md` for adapters.
