# Stage 1 synthetic vector provenance

Vector revision: `1.0.0`. The 92-case set contains 91 independently authored synthetic fixtures and one approved_public_derivation. No live payload, personal data, copied private report, real credential, private key, upstream example key, payment execution, or service response is present. Values such as `0xsynthetic`, `opaque`, `example.test`, and active-content sentinels are deliberately non-verifying test data.

## Derivation and review boundary

Shapes were derived from the frozen Stage 1 profile and rules, using only structural guidance from the exact upstream IDs below. Expected classifications, findings, pointers, ordering, resource limits, and cap behaviour were hand-derived from docs/stage1-profile.md and docs/stage1-rules.md before replay. Candidate digests are computed independently with lossless-json parsing during fixture authoring, not by the core implementation. `reviewer` is null because no named reviewer is recorded for the fixtures.

- X2-CORE, X2-HTTP, X2-EXACT, X2-EVM, X1-CORE, and X1-HTTP use commit d77854d96fd2c1f002de7d2a7b9cd6d90360ed53.
- Exact blob IDs are stored in manifest.json where frozen. X1-HTTP blob is null because only its exact commit URL was recorded.
- Licence/notice: original synthetic fixture text is Apache-2.0 with the repository NOTICE. No upstream example is copied, so no additional upstream fixture notice is required.
- Local request/fulfilment records are local kinds, not x402 standard schemas. Verify/settlement flags are supplied evidence only.

## Digest and replay contract

`inputSha256` is SHA-256 over UTF-8 canonical JSON for `{mode,inputs,overrides}`; textual and hexadecimal payload forms remain non-executable and exact. `expectedOutputSha256` is SHA-256 over canonical JSON of the expected projected result. The projection contains every diagnostic result field and a canonical candidate SHA-256; LosslessNumber values canonicalise as `{"$losslessNumber":"lexeme"}` and object keys sort by code unit. Candidate bytes are therefore bound without duplicating large resource payloads in expected output. `casesFileSha256` and `provenanceFileSha256` bind the complete files.

Replay with `npm run build && npm run test:vectors`. Resource evidence uses `npm run test:resource`; offline/supply-chain evidence uses `npm run test:offline`.

## Resource and determinism notes

Default encoded/decoded, aggregate, depth, array, string, document-count, and 1,000/1,001 finding boundaries are concrete cases. Raw default decoded N+1 is stopped by the equal encoded limit first; separate tighter overrides trigger APO-ENV-002 and APO-ENV-004 without raising any maximum. Wall-clock measurements are evidence, not semantic timeouts. Every case replays twice with input-byte immutability and normalised byte comparison; explicit key-order/locale/timezone cases supplement the Node 24/26 CI matrix.

Schema validation, signature/chain verification, and Stage 2 behaviour are not claimed.

## Active-content provenance

`active-content-inert-candidate-data` is an `approved_public_derivation`, not independently authored. Its source is the public Task 4 test "active and instructional strings remain unchanged candidate data and never enter results" in `packages/core/test/classify.test.mjs`. The Task 6 transformation removed `extra` from the accepted requirement and retained the six synthetic sentinels and overall PaymentRequired shape. Repository Apache-2.0 LICENSE/NOTICE terms apply; no live or private source was used.

The five new payment-payload signature/authorization, verify, settlement, local-request, and local-fulfilment active-content cases are independently authored synthetic fixtures. Together with the derived PaymentRequired case, each carries HTML, script, terminal-control, spreadsheet-formula, hostile-URL, and agent-prompt sentinels. Conformance checks require every sentinel in the parsed candidate, forbid each from classification/findings, and retain exact static expected diagnostics and input/expected/candidate digests. Adapter execution, DOM/CLI/spreadsheet behaviour, schema validation, and payment or settlement validity remain outside Stage 1.
