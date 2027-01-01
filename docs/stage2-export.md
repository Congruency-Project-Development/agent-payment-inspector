# Stage 2 redacted diagnostic export

The export schema is `apo-diagnostic-export:1.0.0` under redaction policy `apo-redaction-allowlist:1.0.0`. It is an explicit local diagnostic, not anonymous, not a receipt, and not an ATR. Input and export SHA-256 values remain identifying correlators.

The export is constructed field-by-field. It contains approved versions/scope, conclusion, checks, static limitations, source labels/encodings/header categories/supplied digests, classification categories, rule/message/effect/source and allowlisted pointers, missing-evidence categories, replay indicators, evaluation-time state, and timeline metadata without raw observation timestamps. `exportSha256` seals canonical UTF-8 JSON excluding that field, including the final LF.

Raw candidates, URLs and queries, addresses, signatures, authorization values/nonces, arbitrary metadata, raw errors, observed amount/asset values, transaction identifiers, fulfilment bodies, and exact timeline timestamps are excluded. Unknown or hostile pointers become `pointer: null` with `pointer_redacted`. Direct scalar fields are validated against approved constants and evaluation-time syntax/integer agreement. Evidence identifiers are reconstructed rather than accepting arbitrary suffixes.

Serialization sorts object keys by UTF-16 code unit, preserves array order, and emits one final LF. The same bytes are used for CLI preview/write and browser preview/download. The default 1 MiB cap and tightened caps are enforced before adapter output; overflow throws `RangeError("export_size_limit_exceeded")` without rewriting the source conclusion. Direct results, clones, and proxies cannot bypass the sealed-export serializer boundary.

CLI writing requires a separate invocation with `--write-export` and `--confirm-sha256`, exclusive creation, no overwrite, and mode `0600`. Browser display is text-only and requires a second confirmation before Blob download. Active content is never executed and no adapter may fetch imported text.
