# Stage 1 rules

Rule version: `apo-stage1-rules:1.0.0`. Rule IDs and message keys are stable, categorical contracts; imported values and raw parser errors are never copied into findings.

| Rule ID | `messageKey` | Phase / effect | Exact meaning |
|---|---|---|---|
| `APO-ENV-001` | `encoded_document_bytes_exceeded` | envelope / stop | Supplied document bytes exceed the per-document encoded maximum. |
| `APO-ENV-002` | `decoded_document_bytes_exceeded` | envelope / stop | Prospective or actual decoded bytes exceed the per-document decoded maximum. |
| `APO-ENV-003` | `total_encoded_bytes_exceeded` | envelope / stop | This document first makes the interaction's supplied-byte total exceed its maximum. |
| `APO-ENV-004` | `total_decoded_bytes_exceeded` | envelope / stop | This document first makes the interaction's decoded-byte total exceed its maximum. |
| `APO-ENV-005` | `document_count_exceeded` | envelope / stop | This is a seventh document or a caller override makes the document exceed the tighter count. |
| `APO-ENV-006` | `duplicate_source_label` | envelope / stop | This document repeats an earlier fixed source label. |
| `APO-ENV-007` | `header_required_for_base64` | envelope / unsupported | Base64 input lacks one of the five declared HTTP payment headers. |
| `APO-BND-001` | `depth_exceeded` | bounds / stop | Preflight encounters container depth greater than the resolved maximum. |
| `APO-BND-002` | `array_items_exceeded` | bounds / stop | Preflight encounters more than the resolved number of items in one array. |
| `APO-BND-003` | `string_bytes_exceeded` | bounds / stop | A decoded string exceeds the resolved UTF-8 byte maximum. |
| `APO-PRS-001` | `invalid_base64` | parse / stop | Standard-base64 syntax, padding, length, or trailing bits are invalid. |
| `APO-PRS-002` | `invalid_utf8` | parse / stop | Fatal UTF-8 decoding fails. |
| `APO-PRS-003` | `malformed_json` | parse / stop | JSON syntax is invalid; no raw parser text is copied. |
| `APO-PRS-004` | `duplicate_key` | parse / stop | Any object contains a duplicate or escaped-equivalent key. |
| `APO-CLS-001` | `unknown_shape` | classify / unknown | No strong supported/local/legacy anchor set matches. |
| `APO-CLS-002` | `ambiguous_shape` | classify / unknown | More than one strong kind anchor set matches. |
| `APO-CLS-003` | `unsupported_version` | classify / unsupported | A declared or strongly shaped version is outside the supported v2 profile. |
| `APO-CLS-004` | `unsupported_scheme` | classify / unsupported | The requirement entry's scheme is not `exact`. |
| `APO-CLS-005` | `unsupported_network_family` | classify / unsupported | The requirement entry's CAIP namespace is not `eip155`, or its network form is unsupported. |
| `APO-CLS-006` | `unsupported_asset_transfer_method` | classify / unsupported | The requirement entry's method is present and not `eip3009`. |
| `APO-CLS-007` | `unsupported_payment_flow` | classify / unsupported | The requirement entry's flow is present and not `authorization`. |
| `APO-CLS-008` | `source_kind_conflict` | classify / unknown | Fixed source-label semantics conflict with strong shape evidence. |
| `APO-CLS-009` | `header_kind_conflict` | classify / unknown | HTTP-header semantics conflict with strong shape evidence. |
| `APO-CLS-010` | `extension_uninterpreted` | classify / informational | One or more extensions are retained but not interpreted or validated. |
| `APO-CLS-011` | `unsafe_understood_number` | classify / unsupported | An understood numeric field cannot be converted under the lexeme-length/safe-integer guard. |
| `APO-CLS-012` | `no_supported_mechanism` | classify / unsupported | A requirement-bearing envelope has no supported entry, including empty `accepts`. |
| `APO-CLS-013` | `unsupported_requirements_shape` | classify / unsupported | An `accepts[]` entry or `accepted` value lacks the primitive anchor families needed for mechanism classification. |
| `APO-OUT-001` | `finding_limit_exceeded` | output / stop | Finding 1,001 exists; this marker replaces item 1,000 after retaining the first 999. |

## Ordering and output cap

Document order is input order. Within a document, findings sort by phase in the order `envelope`, `bounds`, `parse`, `classify`, `output`; then by JSON Pointer using fixed code-unit comparison with `null` before non-null; then by rule ID. Aggregate findings follow document order. Hash-map iteration order must not determine semantics.

When finding 1,001 exists, retain the first 999 findings under that order and emit `APO-OUT-001` as item 1,000 with `pointer: null`. For an interaction, the cap applies to the combined set, `documents[].findings` contains only retained findings, and aggregate findings are their exact flattened equivalent. The marker uses the triggering document's source and no later finding is exposed.

Parser errors without a reliable path use `pointer: null`. JSON Pointers use RFC 6901 `~0` and `~1` escaping and parsed array indices.

A code may not be reused for a different meaning. Adding or changing a code or message requires a new rule/vector revision.

## No-verdict semantics

`supported` and `partially_supported` describe only profile coverage. `unsupported` does not mean malformed, malformed does not mean fraud, and missing optional evidence is not failure. No overall `VALID`, `INVALID`, or `CANNOT_DETERMINE` property exists in the Stage 1 result contracts.
