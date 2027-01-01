# Stage 2 offline CLI

`agent-payment-inspector validate` performs local evidence-consistency validation through the shared Stage 2 `validateInteraction`, `createRedactedExport`, and `serializeDiagnosticExport` API. It does not implement independent validation rules, call a facilitator or chain, execute payments, or establish settlement, fulfilment, identity, ownership, legal compliance, or historical non-replay.

## Validate and preview

Supply one to six unique inputs. Paths must identify regular files, not directories or symbolic links. Use `-` for at most one standard input.

```sh
agent-payment-inspector validate \
  --input resource_request=resource-request.json \
  --input payment_requirements=payment-required.json \
  --input payment_authorisation=payment-payload.json \
  --evaluation-time 1970-01-01T00:00:59Z
```

The optional response labels are `facilitator_response`, `settlement_response`, and `fulfilment_response`. JSON is the default output and is exactly the shared redacted diagnostic serialization, including its final newline. `--format text` prints static result labels and allowlisted pointers only; imported strings and terminal controls are never echoed. `--evaluation-time` is interpreted by the shared validator, never by the local clock.

Each regular-file or standard-input read is bounded at 1 MiB, with a 2 MiB aggregate bound. Arguments, duplicate labels, excess inputs, and malformed invocations fail with static errors. I/O failures remain separate from validation `INVALID` results. The CLI performs no telemetry, update checks, configuration/dotfile persistence, default logging, or network access.

Exit codes are `0` for `VALID`, `2` for `INVALID`, `3` for `CANNOT_DETERMINE`, `4` for usage or I/O errors, and `5` for input-limit or internal processing errors. Every completed validation retains its structured conclusion. `VALID` covers only the declared evidence-consistency scope.

## Confirmed local export

First inspect the JSON preview and copy its `exportSha256`. Then repeat the same validation in a separate invocation with both export flags:

```sh
agent-payment-inspector validate \
  --input resource_request=resource-request.json \
  --input payment_requirements=payment-required.json \
  --input payment_authorisation=payment-payload.json \
  --evaluation-time 1970-01-01T00:00:59Z \
  --write-export ./diagnostic.json \
  --confirm-sha256 <64-lowercase-hex-digest>
```

The invocation writes only when the digest matches exactly. It emits no preview on standard output. The destination is created exclusively with mode `0600` and no-follow semantics where supported; an existing file, symbolic link, digest mismatch, or permission failure is never overwritten. Export bytes equal the shared JSON preview bytes. The export contains identifying hashes and is not anonymous or a receipt/ATR.

## Development gates

```sh
npm run build
npm run test:cli
npm run test:offline
```

The tests spawn the built CLI for all conclusions, six-file/stdin operation, argument and I/O failures, oversize input, export permissions/no-overwrite/symlink behavior, injection canaries, exact shared bytes, runtime network-entry denial, and an actual macOS `sandbox-exec` denial probe. Other operating systems report the OS-only probe as skipped; runtime entry-point denial and static offline scans still run. No browser or deployment behavior is included.
