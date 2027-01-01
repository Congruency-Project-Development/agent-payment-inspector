# Stage 2 synthetic vector provenance

Vector revision: `1.2.0`. The initial Stage 2 set contains independently authored synthetic schema fixtures only. No live payload, personal data, copied private report, real credential, private key, payment execution, facilitator response, or service interaction is present. Addresses, signatures, nonces, transaction hashes, hostnames, amounts, and response values are deliberately non-verifying test data.

## Derivation and review boundary

The cases were hand-derived from the Stage 2 contracts, the Stage 2 rules and the exact x402 Foundation sources pinned in `manifest.json`: X2-CORE, X2-HTTP, X2-EXACT, and X2-EVM at commit `d77854d96fd2c1f002de7d2a7b9cd6d90360ed53`. The local resource-request and fulfilment shapes are APO-local contracts, not x402 standard schemas. Expected schema findings, effects, pointers, limitations, and document projections were fixed before validator implementation and replay. `reviewer` is null because no named reviewer is recorded for the fixtures, and no independent review is claimed here.

Licence/notice: original synthetic fixture text is Apache-2.0 with the repository NOTICE. Structural guidance came from the pinned public specifications, but no upstream example fixture was copied; no additional fixture notice is required.

## Digest and replay contract

`inputSha256` is SHA-256 over UTF-8 canonical JSON for `{source,input}`. `expectedOutputSha256` binds the complete expected projected schema outcome, and `candidateSha256` independently binds each supplied candidate. LosslessNumber values canonicalise as `{"$losslessNumber":"lexeme"}` and object keys sort by code unit. Expected document projections replace candidates with these candidate digests. `casesFileSha256` and `provenanceFileSha256` bind the complete files.

Replay with `npm run build && node --test packages/validator/test/schema.test.mjs packages/validator/test/stage1-mapping.test.mjs`. Every schema case replays twice and compares canonical outcomes. The manifest requires every declared rule to have a triggering case and every case's declared coverage to match its expected findings.

## Scope and limitations

The initial schema vectors cover valid examples of every supported document and negative coverage for every `APO-SCH-001`–`APO-SCH-012` rule, including canonical uint256 boundaries for amounts and authorization times, and the safe-integer boundary for `maxTimeoutSeconds`. They do not prove signature validity, asset existence, balance, chain confirmation, payment, settlement, identity, ownership, fulfilment, historical non-replay, legal compliance, or real-world intent.

## Task 2 relationship, time/replay, and timeline vectors

The 53 additional independently authored synthetic cases cover accepted matching and every `APO-REL-001`–`APO-REL-018`, `APO-EVD-001`–`APO-EVD-009`, `APO-DUP-001`–`APO-DUP-002`, and `APO-REP-001` rule. Expected conclusions, check statuses, missing categories, replay kinds, timeline order, and limitations were hand-derived from the Stage 2 contracts and rules before implementation. The original schema expectations are unchanged; `additionalCaseFiles` binds the three new domain files, and the manifest appends input, expected-output, and candidate digests for every new case.

Replay with `npm run build && node --test packages/validator/test/relationships.test.mjs packages/validator/test/evidence.test.mjs packages/validator/test/time.test.mjs packages/validator/test/replay.test.mjs packages/validator/test/timeline.test.mjs packages/validator/test/conclusion.test.mjs`. Every Task 2 case replays twice. Duplicate evidence is limited to the supplied interaction, and historical replay is always unevaluated. Declared true responses are supplied claims only. No payment, settlement, fulfilment, historical replay, redacted export, adapter, or real-world validity is asserted.

## Task 3B export, active-content, and resource vectors

The eight additional independently authored synthetic cases in `export.json`, `active-content.json`, and `resource.json` were hand-derived from the Stage 2 contracts, rules and export documents before export implementation. The minimal canonical vector fixes UTF-16 code-unit key order, preserved array order, one final LF, and SHA-256 over the canonical unsealed bytes including that LF. The valid export case derives from `valid-complete-evidence`; it retains only explicit classifications, descriptors, evaluation time, and timeline metadata.

The active-content case fixes valid and hostile pointer shapes plus HTML, script, formula, terminal-control, prompt, URL, address, signature, nonce, amount, asset, transaction, fulfilment, timestamp, error, metadata, and indirect-identifier canaries. All are synthetic and inert. Expected output contains no raw or JSON-escaped canary and uses `pointer_redacted` for every untrusted pointer.

The resource cases fix unique-offer requirement boundaries 128/129, identical-offer lists of 2, 128, 129 and 1,024 entries, a six-finding valid baseline with total findings 1000/1001, source timelines 64/65 retaining at most 64 entries plus `APO-LIM-003`, and export sizes 1,048,576/1,048,577. `APO-LIM-004` denotes the export processing error only; it does not rewrite the source conclusion. Small tightened caps and known-INVALID precedence are replayed separately in the tests.

Replay with `npm run build && node --test packages/validator/test/export.test.mjs packages/validator/test/resource.test.mjs`. The `task3CaseFiles`, `task3Cases`, and `task3RuleCoverage` manifest projections bind these additions without changing original schema cases/rule coverage or Task 2 additional fields. No adapter, browser, network, live credential, payment execution, or real-world validity is asserted.

## Task 4 CLI adapter vectors

The eight independently authored synthetic cases in `adapters.json` were hand-derived from the documented command line behaviour before CLI implementation. They fix all three conclusion/exit mappings, exact shared JSON serialization, six-file/stdin boundaries, static usage errors, bounded reads, confirmed exclusive export, active-content non-disclosure, and offline behavior. Adapter expectations add no validation or rule semantics and declare no new covered rule IDs.

For this file, `inputSha256` binds canonical JSON for `{vector,evaluationTime}` with absent references/times represented as null; `expectedOutputSha256` binds canonical JSON for the hand-derived `expected` object; and `candidateSha256` binds canonical JSON for the complete case. `task4CaseFiles` and `task4Cases` bind the file and every case. Replay with `npm run build && node --test apps/cli/test/*.test.mjs`. No browser, live credential, network access, payment execution, deployment, or real-world validity is asserted.

## Task 5 browser and accessibility vectors

The four independently authored synthetic cases in `adapters.json` cover `adapter_browser` and `accessibility`. Their expectations were hand-derived from the documented browser behaviour before browser implementation: six paste/file controls, shared-export preview and confirmed exact download, offline/no-egress/no-persistence, active-content inertness, keyboard/focus, 24 CSS-pixel targets, 320-pixel reflow, 200/400% scaling, reduced motion, and zero serious/critical axe findings. They assert no signature, payment, settlement, fulfilment, historical-replay, deployment, anonymity, or real-world validity.

Replay with `npm run test:browser`. `task5CaseFiles`, `task5Cases`, and `task5ClassCoverage` bind file/case hashes and both required classes. Input digests cover each complete vector excluding `expected`; expected-output digests cover only the hand-derived `expected`; candidate digests cover `{baseCaseId, automation}`. The manual protocol separately records NVDA/Firefox, VoiceOver/Safari, high-contrast, and human-audit limits; automation is not assistive-technology certification.

## Combined adapter file

`adapters.json` holds the eight `adapter_cli` cases and the four browser and accessibility cases. `task4CaseFiles` and `task5CaseFiles` both bind the combined file SHA-256.

## Task 6 unified conformance and determinism

The `cross-runtime-normalised-export` case is independently authored synthetic metadata derived from the Stage 2 contracts and export documents. It binds the existing `valid-complete-evidence` inputs to a fixed-descriptor, key-order/locale/timezone replay. Its exact expected export digest is `40553a98dfefacbed2bee5c02edb849aea0eabe2b94857ae260a190dea890c51`; the 5,287-byte serialized SHA-256 is `45f372e5197362542a3a396068f4b5b148e9ae100af693bd6e7fd564640fb6d9`. Fixed descriptors intentionally separate semantic determinism from the expected change in supplied-byte digests when input key order changes.

`task6DomainFiles` binds every Stage 2 domain file, including `conformance.json`; existing case metadata plus `task6Cases` bind every case's input, expected-output, and candidate digest. `task6ClassCoverage` and `task6RuleCoverage` are bidirectional indexes over all 17 required classes and all 47 Stage 2 rules. `packages/validator/test/conformance.test.mjs` verifies those indexes, recomputes the new case digests, replays schema/relationship/time/replay/timeline outcomes, and checks the pinned workflow boundary. Existing resource tests trigger `APO-LIM-001`–`004`; CLI, browser, and accessibility tests replay their declared classes. Node 24/26 and the three browser engines provide the runtime matrix; no signature, payment, settlement, historical replay, deployment, human accessibility certification, or real-world validity is asserted.

## Revision 1.1.0: time rules and official client output

Revision 1.1.0 accompanies rule version `apo-stage2-rules:1.1.0`. `APO-REL-009` became informational, and both exact time boundaries became exclusive. Cases that used the old inclusive final second (`t = 60` with `validBefore = 60`) now use `t = 59`. `validafter-inclusive` and `validbefore-inclusive` became `validafter-exclusive` and `validbefore-exclusive`. Changed expectations were written from the rules before the implementation changed, and the suite failed against the 1.0.0 implementation first. Digests above and in the manifest were then recomputed. The Task sections above describe revision 1.0.0 work except where a digest or count changed.

`cases/client-interop.json` adds the `client_interop` class. Unlike every other case, its payloads and header values are produced by published code: `@x402/core` 2.35.0 and `@x402/evm` 2.35.0, with `viem` 2.58.18, running offline through `tools/client-vectors/generate.mjs`. The offers, addresses and URL are synthetic. The generator fixes the clock and the nonce source, denies network access, and derives a throwaway signing key at run time from a public label. The key is not stored, and the account must never be funded. No payment was submitted. Expected outcomes were written by hand; the generator writes inputs and headers only.

One case records a known limit rather than success: a payload with an extension that the tool does not know returns `CANNOT_DETERMINE`. From revision 1.2.0, an offer list that also contains a non-EVM offer returns `VALID` and says that the other offer was not checked, and so does a payload with the `bazaar` extension.

Reproduce the inputs with `npm --prefix tools/client-vectors ci --ignore-scripts && npm --prefix tools/client-vectors run check`. Replay with `npm run build && node --test packages/validator/test/client-interop.test.mjs`. `clientInteropGenerator` and `clientInteropCases` bind the packages and case digests: input digests cover the case without `expected`, candidate digests cover `inputs`.

## Revision 1.2.0: findings from independent review

Revision 1.2.0 accompanies rule version `apo-stage2-rules:1.2.0` and schema version `apo-x402-v2-local-schema:1.1.0`. An independent review of the release candidate found the behaviours that these cases fix. Expected outcomes were written before the implementation changed. Against the 1.1.0 implementation, every new case gives a different conclusion or no usable result, except `standalone-requirements-without-payload-resource`, which is a control for the behaviour that must stay.

- `identical-requirement-entries` holds lists of identical offers. Each group of identical offers gives one replay indicator that lists every matching offer.
- `standalone-requirements-valid` and `standalone-requirements-without-payload-resource` supply a standalone `PaymentRequirements` and trigger `APO-EVD-009`.
- `zero-recipient`, `zero-payer` and `zero-asset` trigger `APO-REL-015`.
- `zero-amount` and `uint256-expiry` use values that x402 v2 and ERC-3009 allow and revision 1.1.0 rejected.

All of them are independently authored and synthetic. The reviewer's files were not copied.

### Signatures in revision 1.2.0

The signature check needs genuine signatures. `tools/client-vectors/sign-synthetic.mjs` signs the payment in each `relationships`, `time-replay` and `timeline` case with `viem` 2.58.18, offline. It derives a throwaway key at run time from a public label, so no key is stored, and the account must never be funded. Each signature covers the values in its own case, so a case shows only the fault that it names. The payer address in these cases changed from a placeholder to that account. `schema` cases still hold placeholder signatures, because they test form only.

Six new cases cover the check: `signature-other-chain`, `signature-other-token-name`, `signature-high-s`, `signature-recovery-id-unsupported`, `signature-length-unsupported` and `signature-recovery-id-converted`. Expected outcomes were written from the rules, not copied from output. `npm --prefix tools/client-vectors run check` reproduces every signature.

`test-vectors/kanon` holds 13 cases from another project. See its [README](../kanon/README.md) for the source and for each difference.

### Other offers and extensions in revision 1.2.0

`other-offers-not-checked`, `unsupported-offer-accepted`, `known-extensions-not-checked` and `known-and-unknown-extensions` cover the accepted-offer rule and `APO-SCH-013`. `informational-known-extension` covers the schema rule alone, and the official client signs `client-exact-eip3009-known-extension`. The four extension names were read from the published `@x402/extensions` 2.35.0 package. No file from it was copied.

### Network length and null fields in revision 1.2.0

`network-reference-longest`, `network-reference-too-long` and `other-offer-network-too-long` test the CAIP-2 limit of 32 characters after the namespace, with matching signatures. `optional-fields-null` sets to `null` the optional fields that the schemas in the published `@x402/core` 2.35.0 package read as absent. Expected results were written before the rule changed.
