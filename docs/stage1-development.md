# Stage 1 development

Stage 1 is the parser and classifier in `packages/core`. For the validator, command line tool and browser app, see [Stage 2 development](stage2-development.md).

## Toolchain

The build convention is Node 24 (`.nvmrc`). The normal CI test matrix is Node 24 and 26. The separate reference benchmark is fixed to Node `24.21.0`.

Install exactly the locked dependency graph without running dependency lifecycle scripts, then build and test:

```sh
npm ci --ignore-scripts
npm run build
npm run test:vectors   # node --test packages/core/test/conformance.test.mjs
npm run test:resource  # node --test packages/core/test/resource.test.mjs
npm run test:offline   # core and command line offline tests
npm test
```

## Source rules

Only synthetic or public fixtures may enter the repository. Do not add customer payloads, credentials, private keys, copied private reports, or payment-service source. Core source must remain deterministic and offline: no network, filesystem, clock, randomness, locale-sensitive behaviour, subprocess, DOM access, environment lookup, or mutable module state.

## Dependencies and notices

`lossless-json@4.3.4` is the sole runtime dependency of the core package. It is MIT-licensed and declares no runtime dependencies. `typescript@7.0.2` is development tooling under Apache-2.0 and selects an optional native platform package. `lossless-json` declares a `prepare` script, which `--ignore-scripts` prevents from running.

The lockfile carries registry integrity hashes for every package. Review dependency licences, package scripts, native platform artifacts, and lock changes whenever the lockfile changes. No paid, Stripe, facilitator, service, or `payment-services` dependency is permitted.

## Vectors

`test-vectors/stage1/` contains 92 synthetic cases: 91 independently authored fixtures and one disclosed `approved_public_derivation`. They cover all 28 rules in both directions. The manifest binds every input, expected projected result, candidate, provenance file, and the complete cases file by SHA-256. Expected output is hand-derived from the profile and rules. Candidate digests use canonical lossless-number lexemes and sorted object keys.

The active-content cases cover payment requirements, payload signature and authorization, verify, settlement, local-request, and local-fulfilment free text. Local application data may contain keys such as `result`, `VALID` or `verdict` without creating a Stage 1 verdict.

## Offline check

CI runs the offline tests inside a denied Linux network namespace. The test that opens an outbound documentation-range socket must fail there.

## Reference benchmark

The `reference-benchmark` job uses a GitHub-hosted `ubuntu-24.04` runner and the official Node `24.21.0-bookworm-slim` image, pinned to the Linux/amd64 digest `sha256:51b1100cc2a83d370c6a60952e3f2989c8a43159d0e38586e090f3b3326efefd`. Docker options are exactly `--cpus 2 --memory 4g --memory-swap 4g`.

Before installation, the job prints Node, npm, OS, CPU, memory, and cgroup files. It asserts Linux x64, Node `24.21.0`, a cgroup v2 CPU quota equal to two periods, memory of exactly 4,294,967,296 bytes, and a swap limit of zero. It then runs `npm run test:resource` with five warm-ups and 30 measured iterations on a 2 MiB input.

Post-run checks recompute the median, p95 and maximum from all 30 durations and require a median of at most 1000 ms. The environment and result are printed between `APO_BENCHMARK_ENVIRONMENT_JSON_*` and `APO_BENCHMARK_RESULT_JSON_*` markers. Results apply only to the commit that produced them. The benchmark goal is not a per-call timeout.
