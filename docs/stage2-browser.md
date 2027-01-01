# Stage 2 static browser adapter

## Build and serve locally

Run `npm ci` and `npm --prefix apps/browser ci`, then `npm run test:browser:install` once for the pinned development browsers. The root and browser locks are separate; `apps/browser` is not a root workspace. `npm run build:browser` compiles the existing core/validator/CLI workspaces and the browser TypeScript sources, then writes `apps/browser/dist`. No framework or bundler is used.

The build copies only compiled core, validator, browser and `lossless-json` ES modules, without the dependency's test files, and the `@noble/curves` and `@noble/hashes` modules that the signature check imports. It generates an import map, hashes the exact inline import-map content into the Content Security Policy, and writes SHA-256/byte entries in `asset-manifest.json`. The complete uncompressed output, including the manifest and licence notices, must not exceed 2 MiB. Serve the output from any same-origin static file server; opening it is not a deployment or production enablement.

The runtime CSP is at least `default-src 'self'; script-src 'self' <import-map-hash>; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`. Only initial same-origin static asset requests are expected. Validation, preview and download create no request. There is no service worker, remote asset, storage API, dynamic script, inline event handler, `innerHTML` or network API.

## Interaction and conclusions

The initial page states the supported x402 v2 HTTP `exact` / CAIP-2 EVM / EIP-3009 `authorization` profile, the three conclusions and proof limits before the controls. Six paste and six file controls accept the fixed Stage 1 source labels. Resource request, payment requirements, payment authorisation and explicit RFC 3339 evaluation time are required for `VALID`; verify, settlement and fulfilment responses are optional.

`VALID` covers only the declared evidence-consistency scope. It includes an offline check that the payer's signature matches. It does not prove that the token contract would accept the payment, or prove balance, chain confirmation, payment, settlement, identity, ownership, fulfilment, historical non-replay, legal compliance or real-world intent. `INVALID` and `CANNOT DETERMINE` retain the shared validator meanings.

All imported bytes remain in memory. Reset and tab close clear application state. Results show checks, schema/relationship findings, missing evidence, scoped replay indicators, an ordered local timeline and static limitations. Imported strings are never interpreted as HTML, code, commands or request targets.

## Exact redacted export

The preview is exactly `serializeDiagnosticExport(await createRedactedExport(result))` from the shared public API. No independent browser rule or export implementation exists. A second explicit confirmation enables download. Download uses the same string as UTF-8 JSON in a Blob and revokes its object URL. Digests remain identifying correlators; the export is neither anonymous nor a receipt/ATR. No raw payload is persisted.

## Accessibility evidence

The page uses landmarks, ordered headings, visible labels and instructions, native controls, a skip link, logical focus after validation/export/reset, visible focus outlines, text rather than colour-only state, at least 24×24 CSS-pixel targets, high-contrast colours, single-column reflow, reduced-motion handling and one polite live region. Tests cover Chromium, Firefox and WebKit, axe serious/critical findings, keyboard operation, 320-pixel reflow, 200%/400% scaling, both combined up to 300% zoom at 320 pixels, target size and offline/privacy behavior.

`apps/browser/test/manual-accessibility.md` is the manual keyboard/NVDA/VoiceOver/high-contrast protocol. Automated browser and axe results are not a human WCAG certification and do not replace assistive-technology sessions. Record unavailable platforms and versions as explicit limitations in Task 5 evidence.

## Test commands

- `npm run test:browser` — build and run all five suites sequentially across all three pinned browsers, including delayed-read Reset and replacement races.
- `npm test` — prior core, validator and CLI tests.
- `npm run test:vectors`, `npm run test:resource`, `npm run test:offline` — prior conformance, resource and offline gates.

Development-only tools are pinned in `apps/browser/package-lock.json`: `@playwright/test` 1.66.1 (Apache-2.0) and `axe-core` 4.14.1 (MPL-2.0). Root scripts invoke these browser-local tools. Browser binaries are test-only and are never requested by the product runtime.
