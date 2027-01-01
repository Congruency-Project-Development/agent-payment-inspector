import assert from "node:assert/strict";
import test from "node:test";

import { decodeBase64 } from "../dist/base64.js";
import { decodeInputDocument } from "../dist/input.js";
import { preflightJson } from "../dist/json-bounds.js";
import { DEFAULT_RESOURCE_LIMITS } from "../dist/limits.js";

const encoder = new TextEncoder();
const source = "resource_request";

function ascii(text) {
  return Uint8Array.from([...text].map((character) => character.charCodeAt(0)));
}

function rawDocument(text, extra = {}) {
  return { source, encoding: "utf8-json", bytes: encoder.encode(text), ...extra };
}

function base64Document(text, header) {
  const effectiveHeader = arguments.length < 2 ? "PAYMENT-REQUIRED" : header;
  return {
    source,
    encoding: "base64-json",
    bytes: ascii(text),
    ...(effectiveHeader === undefined ? {} : { header: effectiveHeader }),
  };
}

function assertFinding(result, ruleId, messageKey, phase, effect) {
  assert.equal(result.ok, false);
  assert.equal("text" in result, false);
  assert.deepEqual(result.finding, {
    ruleId,
    messageKey,
    phase,
    source,
    pointer: null,
    effect,
  });
}

function assertBoundsFinding(result, ruleId, messageKey) {
  assert.deepEqual(result, {
    ruleId,
    messageKey,
    phase: "bounds",
    source,
    pointer: null,
    effect: "stop",
  });
}

test("valid raw JSON decodes as UTF-8 without changing the input bytes", () => {
  const input = rawDocument('{"text":"héllo 🙂"}');
  const before = input.bytes.slice();
  const result = decodeInputDocument(input, DEFAULT_RESOURCE_LIMITS);
  assert.deepEqual(result, { ok: true, text: '{"text":"héllo 🙂"}', decodedBytes: 22 });
  assert.deepEqual(input.bytes, before);
});

test("raw JSON accepts declared HTTP header metadata", () => {
  const result = decodeInputDocument(
    rawDocument("{}", { header: "PAYMENT-RESPONSE" }),
    DEFAULT_RESOURCE_LIMITS,
  );
  assert.deepEqual(result, { ok: true, text: "{}", decodedBytes: 2 });
});

test("all three v2 base64 headers decode standard base64 JSON", () => {
  for (const header of ["PAYMENT-REQUIRED", "PAYMENT-SIGNATURE", "PAYMENT-RESPONSE"]) {
    const result = decodeInputDocument(base64Document("eyJ4IjoxfQ==", header), DEFAULT_RESOURCE_LIMITS);
    assert.deepEqual(result, { ok: true, text: '{"x":1}', decodedBytes: 7 });
  }
});

test("base64 without a declared header returns the static envelope finding", () => {
  const result = decodeInputDocument(base64Document("e30=", undefined), DEFAULT_RESOURCE_LIMITS);
  assertFinding(result, "APO-ENV-007", "header_required_for_base64", "envelope", "unsupported");
});

test("base64 rejects undeclared HTTP payment header values at runtime", () => {
  for (const header of ["NOT-A-PAYMENT-HEADER", "payment-required", "", null, 42]) {
    const result = decodeInputDocument(base64Document("e30=", header), DEFAULT_RESOURCE_LIMITS);
    assertFinding(result, "APO-ENV-007", "header_required_for_base64", "envelope", "unsupported");
  }
});

test("raw JSON rejects undeclared HTTP payment header metadata at runtime", () => {
  const result = decodeInputDocument(
    rawDocument("{}", { header: "NOT-A-PAYMENT-HEADER" }),
    DEFAULT_RESOURCE_LIMITS,
  );
  assertFinding(result, "APO-ENV-007", "header_required_for_base64", "envelope", "unsupported");
});

test("invalid alphabet, URL-safe characters, and whitespace are rejected", () => {
  const cases = ["!!!!", "----", "____", "e3 0=", "e\t30=", "e30=\n", "e30=\r", "e30= ", "e=30", "e===", "e30==="];
  for (const value of cases) {
    const result = decodeInputDocument(base64Document(value), DEFAULT_RESOURCE_LIMITS);
    assertFinding(result, "APO-PRS-001", "invalid_base64", "parse", "stop");
  }
});

test("impossible base64 lengths are rejected", () => {
  for (const value of ["A", "AB", "ABC", "abcde", "e30"]) {
    const result = decodeInputDocument(base64Document(value), DEFAULT_RESOURCE_LIMITS);
    assertFinding(result, "APO-PRS-001", "invalid_base64", "parse", "stop");
  }
});

test("non-zero base64 trailing bits are rejected while canonical encodings pass", () => {
  for (const value of ["AB==", "AAB="]) {
    const result = decodeInputDocument(base64Document(value), DEFAULT_RESOURCE_LIMITS);
    assertFinding(result, "APO-PRS-001", "invalid_base64", "parse", "stop");
  }
  assert.deepEqual(decodeBase64(ascii("AA=="), 1), { ok: true, bytes: Uint8Array.of(0) });
  assert.deepEqual(decodeBase64(ascii("AAA="), 2), { ok: true, bytes: Uint8Array.of(0, 0) });
});

test("fatal UTF-8 rejects malformed raw and base64 sequences without raw errors", () => {
  const raw = decodeInputDocument(
    { source, encoding: "utf8-json", bytes: Uint8Array.of(0xc3, 0x28) },
    DEFAULT_RESOURCE_LIMITS,
  );
  assertFinding(raw, "APO-PRS-002", "invalid_utf8", "parse", "stop");
  const encoded = decodeInputDocument(base64Document("ww=="), DEFAULT_RESOURCE_LIMITS);
  assertFinding(encoded, "APO-PRS-002", "invalid_utf8", "parse", "stop");
});

test("encoded document size passes at 1 MiB and stops at 1 MiB plus one", () => {
  const atLimit = rawDocument(`{}${" ".repeat(1_048_574)}`);
  assert.equal(atLimit.bytes.length, 1_048_576);
  const accepted = decodeInputDocument(atLimit, DEFAULT_RESOURCE_LIMITS);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.text.length, 1_048_576);

  const overLimit = rawDocument(`{}${" ".repeat(1_048_575)}`);
  assert.equal(overLimit.bytes.length, 1_048_577);
  const rejected = decodeInputDocument(overLimit, DEFAULT_RESOURCE_LIMITS);
  assertFinding(rejected, "APO-ENV-001", "encoded_document_bytes_exceeded", "envelope", "stop");
});

test("base64 decoded-length guard stops before returning an over-limit allocation", () => {
  assert.deepEqual(decodeBase64(ascii("e30="), 2), {
    ok: true,
    bytes: Uint8Array.of(123, 125),
  });
  assert.deepEqual(decodeBase64(ascii("e30="), 1), {
    ok: false,
    error: "decoded_document_bytes_exceeded",
  });
});

test("prospective decoded length passes at 1 MiB and stops at 1 MiB plus one", () => {
  const maximum = DEFAULT_RESOURCE_LIMITS.maxDecodedBytesPerDocument;
  const atLimitEncoded = encoder.encode(`${"A".repeat(1_398_102)}==`);
  assert.equal(atLimitEncoded.length, 1_398_104);
  const accepted = decodeBase64(atLimitEncoded, maximum);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.bytes.length, 1_048_576);

  const overLimitEncoded = encoder.encode(`${"A".repeat(1_398_103)}=`);
  assert.equal(overLimitEncoded.length, 1_398_104);
  assert.deepEqual(decodeBase64(overLimitEncoded, maximum), {
    ok: false,
    error: "decoded_document_bytes_exceeded",
  });
});

test("container depth 32 passes and depth 33 returns the bounds finding", () => {
  const atLimit = `${"[".repeat(32)}0${"]".repeat(32)}`;
  const overLimit = `${"[".repeat(33)}0${"]".repeat(33)}`;
  assert.equal(preflightJson(atLimit, source, DEFAULT_RESOURCE_LIMITS), null);
  assertBoundsFinding(
    preflightJson(overLimit, source, DEFAULT_RESOURCE_LIMITS),
    "APO-BND-001",
    "depth_exceeded",
  );
});

test("10,000 array items pass and 10,001 return the bounds finding", () => {
  const atLimit = `[${"0,".repeat(9_999)}0]`;
  const overLimit = `[${"0,".repeat(10_000)}0]`;
  assert.equal(preflightJson(atLimit, source, DEFAULT_RESOURCE_LIMITS), null);
  assertBoundsFinding(
    preflightJson(overLimit, source, DEFAULT_RESOURCE_LIMITS),
    "APO-BND-002",
    "array_items_exceeded",
  );
});

test("65,536 UTF-8 string bytes pass and 65,537 return the bounds finding", () => {
  assert.equal(preflightJson(JSON.stringify("a".repeat(65_536)), source, DEFAULT_RESOURCE_LIMITS), null);
  assertBoundsFinding(
    preflightJson(JSON.stringify("a".repeat(65_537)), source, DEFAULT_RESOURCE_LIMITS),
    "APO-BND-003",
    "string_bytes_exceeded",
  );
});

test("multibyte characters and escapes are counted at the exact UTF-8 cut", () => {
  const cases = [
    { body: `${"a".repeat(65_534)}é`, accepted: true },
    { body: `${"a".repeat(65_535)}é`, accepted: false },
    { body: `${"a".repeat(65_532)}🙂`, accepted: true },
    { body: `${"a".repeat(65_533)}🙂`, accepted: false },
  ];
  for (const { body, accepted } of cases) {
    const result = preflightJson(JSON.stringify(body), source, DEFAULT_RESOURCE_LIMITS);
    if (accepted) {
      assert.equal(result, null);
    } else {
      assertBoundsFinding(result, "APO-BND-003", "string_bytes_exceeded");
    }
  }

  assert.equal(
    preflightJson(`"${"a".repeat(65_534)}\\u00e9"`, source, DEFAULT_RESOURCE_LIMITS),
    null,
  );
  assertBoundsFinding(
    preflightJson(`"${"a".repeat(65_535)}\\u00e9"`, source, DEFAULT_RESOURCE_LIMITS),
    "APO-BND-003",
    "string_bytes_exceeded",
  );
  assertBoundsFinding(
    preflightJson(`"${"a".repeat(65_533)}\\ud83d\\ude00"`, source, DEFAULT_RESOURCE_LIMITS),
    "APO-BND-003",
    "string_bytes_exceeded",
  );
});

test("decoded object keys obey the same UTF-8 string limit", () => {
  const result = preflightJson(`{"${"a".repeat(65_537)}":0}`, source, DEFAULT_RESOURCE_LIMITS);
  assertBoundsFinding(result, "APO-BND-003", "string_bytes_exceeded");
});

test("braces, brackets, and escapes inside strings do not alter structural depth", () => {
  const text = '{"text":"[{}] \\" \\\\ \\n \\u007d \\ud83d\\ude00","array":["]","{"]}';
  assert.equal(preflightJson(text, source, DEFAULT_RESOURCE_LIMITS), null);
});

test("malformed preflight input returns only the static parse finding", () => {
  const cases = [
    "",
    "   \n",
    '{"a":',
    "{} {}",
    '{"a" 1}',
    "[1 2]",
    '"\\x"',
    "[01]",
    '"unterminated',
    "[}",
    '{"a":1,}',
  ];
  for (const text of cases) {
    assert.deepEqual(preflightJson(text, source, DEFAULT_RESOURCE_LIMITS), {
      ruleId: "APO-PRS-003",
      messageKey: "malformed_json",
      phase: "parse",
      source,
      pointer: null,
      effect: "stop",
    });
  }
});

test("iterative preflight handles 10,000 nested containers without recursive stack growth", () => {
  const depth = 10_000;
  const text = `${"[".repeat(depth)}0${"]".repeat(depth)}`;
  const limits = { ...DEFAULT_RESOURCE_LIMITS, maxDepth: depth };
  assert.equal(preflightJson(text, source, limits), null);
});
