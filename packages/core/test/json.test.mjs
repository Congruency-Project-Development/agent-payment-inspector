import assert from "node:assert/strict";
import test from "node:test";

import { isLosslessNumber } from "lossless-json";
import { parseJson } from "../dist/json-parse.js";

const source = "resource_request";

function assertFinding(result, ruleId, messageKey) {
  assert.deepEqual(result, {
    ok: false,
    finding: {
      ruleId,
      messageKey,
      phase: "parse",
      source,
      pointer: null,
      effect: "stop",
    },
  });
}

test("parses valid primitive JSON values", () => {
  const cases = [
    ["null", null],
    ["true", true],
    ["false", false],
    ['"2"', "2"],
    ['"héllo 🙂"', "héllo 🙂"],
  ];

  for (const [text, expected] of cases) {
    const result = parseJson(text, source);
    assert.equal(result.ok, true, text);
    assert.deepEqual(result.value, expected, text);
  }
});

test("parses nested containers without reviving date-like strings", () => {
  const result = parseJson(
    '{"array":[null,true,"2"],"empty":{},"date":"2026-01-02T03:04:05.000Z"}',
    source,
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.value, {
    array: [null, true, "2"],
    empty: {},
    date: "2026-01-02T03:04:05.000Z",
  });
  assert.equal(typeof result.value.date, "string");
});

test("preserves exact numeric lexemes without understood-field conversion", () => {
  const result = parseJson(
    '{"integer":2,"decimal":2.0,"string":"2","unsafe":9007199254740993,"huge":1e10000,"negativeZero":-0,"maxTimeoutSeconds":1.5}',
    source,
  );

  assert.equal(result.ok, true);
  const expected = {
    integer: "2",
    decimal: "2.0",
    unsafe: "9007199254740993",
    huge: "1e10000",
    negativeZero: "-0",
    maxTimeoutSeconds: "1.5",
  };
  for (const [key, lexeme] of Object.entries(expected)) {
    assert.equal(isLosslessNumber(result.value[key]), true, key);
    assert.equal(result.value[key].toString(), lexeme, key);
    assert.notEqual(typeof result.value[key], "number", key);
  }
  assert.equal(result.value.string, "2");
  assert.equal(isLosslessNumber(result.value.string), false);
});

test("returns the static malformed finding for trailing content", () => {
  for (const text of ["null true", "{} {}", "2 3", '"2" trailing']) {
    assertFinding(parseJson(text, source), "APO-PRS-003", "malformed_json");
  }
});

test("returns the static malformed finding for malformed escapes", () => {
  for (const text of ['"\\x"', '"\\u12xz"', '{"a":"\\q"}', '"unterminated\\']) {
    assertFinding(parseJson(text, source), "APO-PRS-003", "malformed_json");
  }
});

test("rejects duplicate keys whose values are equal", () => {
  const cases = [
    '{"a":1,"a":1}',
    '{"a":{"x":1},"a":{"x":1}}',
    '{"a":[true,null],"a":[true,null]}',
    '{"__proto__":{"x":1},"__proto__":{"x":1}}',
  ];
  for (const text of cases) {
    assertFinding(parseJson(text, source), "APO-PRS-004", "duplicate_key");
  }
});

test("rejects duplicate keys whose values differ", () => {
  for (const text of ['{"a":1,"a":2}', '{"a":1,"a":1.0}', '{"a":null,"a":false}']) {
    assertFinding(parseJson(text, source), "APO-PRS-004", "duplicate_key");
  }
});

test("rejects escaped-equivalent duplicate names", () => {
  const cases = [
    '{"a":1,"\\u0061":1}',
    '{"\\u005f_proto__":1,"__proto__":2}',
    '{"constructor":1,"\\u0063onstructor":1}',
  ];
  for (const text of cases) {
    assertFinding(parseJson(text, source), "APO-PRS-004", "duplicate_key");
  }
});

test("rejects duplicates inside nested objects and arrays", () => {
  const result = parseJson('{"outer":[{"inner":1,"inner":1}]}', source);
  assertFinding(result, "APO-PRS-004", "duplicate_key");
});

test("preserves prototype-named keys as own data without prototype changes", () => {
  const result = parseJson(
    '{"__proto__":{"safe":true},"constructor":{"prototype":{"safe":true}},"prototype":"own data"}',
    source,
  );

  assert.equal(result.ok, true);
  const candidate = result.value;
  assert.equal(Object.getPrototypeOf(candidate), Object.prototype);
  assert.deepEqual(Object.keys(candidate), ["__proto__", "constructor", "prototype"]);
  assert.deepEqual(Object.getOwnPropertyDescriptor(candidate, "__proto__").value, { safe: true });
  assert.deepEqual(Object.getOwnPropertyDescriptor(candidate, "constructor").value, {
    prototype: { safe: true },
  });
  assert.equal(Object.getOwnPropertyDescriptor(candidate, "prototype").value, "own data");
  assert.equal({}.safe, undefined);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.getPrototypeOf({}).polluted, undefined);
});
