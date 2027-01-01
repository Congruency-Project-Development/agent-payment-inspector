# Stage 2 development-tool provenance

The development-only additions for the browser matrix are pinned exactly in `apps/browser/package.json` and `apps/browser/package-lock.json`, with root repository scripts in `package.json`. They are not production dependencies and are not copied into the static application. The browser is deliberately outside the root workspace and root lock graph: the root lock retains only the existing workspaces and TypeScript, while the separate browser lock retains Playwright and axe with their exact integrity entries. Root scripts invoke browser-local tools after `npm --prefix apps/browser ci`. The unmodified Stage 1 root supply-chain guard therefore continues to permit only the previously approved root dependencies and licences.

| Tool | Version | Licence | npm integrity | Install scripts | Purpose |
|---|---|---|---|---|---|
| `@playwright/test` | `1.66.1` | Apache-2.0 | `sha512-JDVkFvGJAOGyod8pCw6ts/Xz/IWaL0zo9VFLMRwZhrHocq2jEohmLJo1urZBTISHj2OGodaJX9y+O5Jpi85TgA==` | none in package manifest | Browser automation API |
| `playwright` | `1.66.1` | Apache-2.0 | `sha512-dc9JMi1mUPTn0lNKkxLZQBFbFV3pU2xJjjCKx6mNi20ipII36WjWGsf+Yh/J7HrL5dxl4QtR3G892K/FLabMPw==` | none in package manifest | Playwright transitive package |
| `playwright-core` | `1.66.1` | Apache-2.0 | `sha512-lP5efAl+gYWinAxY57w9Nmrx84KG5xTxwNkMp+wygEFVXHLLjSIoVqRqW0DgJlLcTdr4qOKjyiyMb3tLHxJBAg==` | none in package manifest | Pinned browser registry and protocol |
| `axe-core` | `4.14.1` | MPL-2.0 | `sha512-FHfa+lmNjQZfJz1q8wKqIDwC6DExcHt/pkjNQb09a3NPjCKg2rhu5qb2S4r76ASyFNNtuFooJpZe37OgudVGtQ==` | build/release scripts only; no install scripts | Local accessibility scans injected by tests |

No dependency uses an install, preinstall or postinstall script. Browser binaries are installed only by the explicit development command `npm run test:browser:install`; there is no auto-update or runtime download. The lockfile retains registry integrity for every package. `npm run test:browser:install` always selects the three named browsers from the same Playwright lock, never a latest version.

## Pinned browser revisions

The source of truth is `apps/browser/node_modules/playwright-core/browsers.json` at Playwright 1.66.1:

- Chromium / Chromium Headless Shell revision `1260`, Chrome for Testing `161.0.8219.4`.
- Firefox revision `1589`, browser version `162.0.1`.
- WebKit revision `2413`, browser version `27.2` (base hash `89ba57fa07876230a8da067603e79e30281af544`).
- FFmpeg revision `1013`, installed by Playwright as test support.

These binaries remain in the developer cache and are not static assets or runtime dependencies. Minimum supported browser policy remains Chrome/Edge 109+, Firefox 115+ and Safari 16.4+; the newer pinned versions are test revisions, not a changed support claim.

## Official client vector generator

`tools/client-vectors` is a separate development-only package outside the root workspace and root lock. It pins `@x402/core` and `@x402/evm` 2.35.0 (Apache-2.0) and `viem` 2.58.18 (MIT), and overrides the transitive `ws` to 8.23.4 because earlier 8.x releases have published denial-of-service advisories. The generator opens no socket. Nothing from this package reaches the CLI, the library or the static site. Run `npm --prefix tools/client-vectors ci --ignore-scripts`, then `npm --prefix tools/client-vectors run check`. The same command checks the signatures in the synthetic Stage 2 vectors, which `sign-synthetic.mjs` makes with `viem`.

## Signature library

The validator package depends on `@noble/curves` 2.5.2 and `@noble/hashes` 2.5.1 (both MIT, no install scripts). They have no dependencies except each other. Published security audits cover earlier versions, 2.3.0 of `@noble/curves` and 1.0.0 of `@noble/hashes`. They do not cover the exact versions used here. The inspector uses them only to hash and to recover a public key. It never creates a key or a signature.

## Review boundary

Playwright and axe run only in `apps/browser/test/**`. The production browser imports only the validator public API and the core, `lossless-json`, `@noble/curves` and `@noble/hashes` dependencies. Licence texts for Playwright and axe remain in their locked npm packages; they are not bundled into the site. NOTICE covers the distributed `lossless-json` and `@noble` code.

## Stage 2 verification and CI

Use Node 24.21.0 with npm 11.19.0 locally for the canonical packaging toolchain, pinned exactly by `apoCanonicalPackaging.node`, `apoCanonicalPackaging.npm`, and `packageManager` in root `package.json`; CI installs that npm version before locked installs while retaining the Node 24/26 runtime matrix. The validator package excludes generated `dist/.tsbuildinfo` metadata from npm-pack contents, and the lock integrity is regenerated from this canonical toolchain. CI runs on every pull request to `main` and every push to `main`. It runs the locked root install, build, complete tests, Stage 1 vectors/resource, unified Stage 2 conformance, explicit CLI, and offline network namespace on Node 24 and 26. Browser jobs run one pinned Playwright engine per matrix entry, selected by the test-only `APO_BROWSER` variable. With no variable, the local default remains all three engines.

```sh
npm ci --ignore-scripts
npm --prefix apps/browser ci --ignore-scripts
npm run build
npm test
npm run test:vectors
npm run test:resource
npm run test:offline
npm run test:conformance
npm run test:cli
npm run test:browser:install
npm run test:browser
npm run test:static
npm sbom --sbom-format cyclonedx > stage2-sbom.cdx.json
node -e 'const fs=require("node:fs"); const sbom=JSON.parse(fs.readFileSync("stage2-sbom.cdx.json","utf8")); if(sbom.bomFormat!=="CycloneDX"||sbom.metadata?.component?.version!=="0.1.0") throw new Error("invalid release input")'
```

`APO_BROWSER=chromium npm run test:browser` (or `firefox` / `webkit`) replays one engine. Browser artifacts record Playwright/axe versions, registry revisions, actual browser version, test log, and asset manifest. The static uncompressed asset budget is 2 MiB.

The separate benchmark job uses exactly `node:24.21.0-bookworm-slim@sha256:51b1100cc2a83d370c6a60952e3f2989c8a43159d0e38586e090f3b3326efefd` with `--cpus 2 --memory 4g --memory-swap 4g`. It requires cgroup v2 CPU quota equal to two periods, memory `4294967296`, and swap `0`, then runs the full 2 MiB inspect→validate→redacted-export pipeline for five warm-ups and 30 iterations. Median must be at most 1,000 ms. `npm run test:benchmark` alone is only a local process observation unless `APO_STAGE2_FIXED_CONTAINER=1` is set by that proven CI job after the cgroup gate.

All workflow permissions are `contents: read`; actions use full commit SHAs. There are no credentials, repository environment scopes, package publication, deployment, service, or runner changes. CycloneDX output and its SHA-256 are release-input evidence only. Recovery drills reconstruct a clean tree from exact last-known-good/candidate revisions and rebuild/replay provenance without remote mutation or deployment.
