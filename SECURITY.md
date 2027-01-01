# Security Policy

## Reporting a vulnerability

Report suspected vulnerabilities privately through GitHub Security Advisories for `Congruency-Project-Development/agent-payment-inspector`. Do not open a public issue for an unresolved vulnerability.

Include the exact commit, affected file, minimal synthetic reproduction, expected and actual behaviour, and impact. Never include live customer payloads, credentials, private keys, real payment authorisations, or copied private operational records. Do not perform payment execution, unauthorised network access, denial-of-service testing, or testing against third-party systems.

No response-time or fix-time service-level commitment is made by this document.

## Security boundary

The inspector parses untrusted JSON and base64 with fixed size and depth limits, classifies x402 v2 HTTP `exact` EVM documents, checks them against each other, and writes a redacted export. The library is deterministic. It uses no network, filesystem, clock, randomness, subprocess, environment or telemetry. The command line tool adds bounded local file reading and one confirmed export file. The browser app keeps inputs in memory, makes no request after loading, and uses no browser storage.

Imported content is untrusted data, never instructions. It is not run as HTML, script, command or request target.

The tool checks offline whether the payer's signature matches. It does not read a chain, contact a facilitator, hold keys, sign or pay. `VALID` is not proof of payment. A report that the tool returns a wrong conclusion is welcome as an ordinary issue, unless someone could use the error to mislead another person. In that case, report it privately.

Node 24 and 26 are tested. Chromium, Firefox and WebKit are tested for the browser app. Only the latest release is supported. The npm packages are not published, so treat any npm package with this name as not ours.
