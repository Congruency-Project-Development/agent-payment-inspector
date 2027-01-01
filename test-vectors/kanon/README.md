# Kanon vectors

These 13 files test the inspector against cases that another project wrote. They are byte-for-byte copies.

- Source: [iamonuwa/kanon](https://github.com/iamonuwa/kanon), folder `vectors/x402/exact/evm/eip3009`
- Commit: `ba8b140dc75a6c2c62164251a14324d0080f03b6`
- Licence: Apache License 2.0, the same as [this repository's licence](../../LICENSE). The source has no NOTICE file.

`SHA256SUMS` holds the digest of each file. Do not edit the files. To update them, copy them again from a named commit.

## How the cases are run

Each file holds one signed payment and a verification time. It holds no server offer or resource request, so the test builds both from the payment. The offer uses the `network` at the top of the file, because that is the network the case expects.

## Where the results differ

Kanon says whether a payment is acceptable. The inspector says what the supplied documents show. Eight cases agree. Five differ by design:

| Case | Kanon | Inspector | Reason |
|---|---|---|---|
| `cross-chain-replay` | `SIGNER_MISMATCH` | `CANNOT_DETERMINE` | The signer is not the payer. The payer could be a contract wallet, which only the chain shows |
| `cross-contract-replay` | `SIGNER_MISMATCH` | `CANNOT_DETERMINE` | Same |
| `domain-name-mismatch` | `SIGNER_MISMATCH` | `CANNOT_DETERMINE` | Same |
| `sig-malleable-high-s` | `SIG_MALLEABLE` | `CANNOT_DETERMINE` | Common token contracts refuse this form for an ordinary account. A contract wallet could accept it |
| `nonce-replay` | `NONCE_REPLAY` | `VALID` | Kanon supplies a list of used nonces. The inspector has no input for one. It reports `APO-REP-001` in every result to say that past use was not checked |

Run the cases with `npm run build && node --test packages/validator/test/kanon.test.mjs`.
