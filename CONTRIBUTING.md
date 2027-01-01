# Contributing

Open an issue before a large change, so its scope can be agreed first. The current scope is x402 v2 over HTTP, the `exact` scheme and EIP-3009 on EVM networks. Do not submit live customer payloads, credentials, private keys, payment-service source, or private operational evidence. Use only independently authored synthetic or explicitly approved public fixtures with provenance.

Run the locked build and complete test suite before submitting a change:

```sh
npm ci --ignore-scripts
npm run build
npm test
```

Browser changes also need `npm --prefix apps/browser ci --ignore-scripts`, `npm run test:browser:install` once, and `npm run test:browser`. See [development](docs/stage2-development.md) for the canonical toolchain and the remaining checks.

Rule, profile, vector, dependency, and public-interface changes need maintainer review before merge. A successful self-test is not independent review and does not authorise a merge, publication, deployment, or release.

## Developer Certificate of Origin

This project uses the Developer Certificate of Origin (DCO), not a Contributor License Agreement (CLA). No CLA is required or accepted as a substitute for DCO sign-off.

Every commit must include a `Signed-off-by: Name <email>` trailer. By signing off, the contributor certifies Developer Certificate of Origin 1.1:

```text
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.

Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

Use `git commit -s` to add the sign-off. Contributors must have the legal right to submit every included change and must preserve applicable copyright and licence notices.
