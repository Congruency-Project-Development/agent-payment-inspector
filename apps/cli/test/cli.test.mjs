import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";

import {
  createRedactedExport,
  serializeDiagnosticExport,
  validateInteraction,
} from "@congruency-project/agent-payment-inspector-validator";
import { stringify } from "lossless-json";

const cli = path.resolve("apps/cli/dist/main.js");
const vectorRoot = path.resolve("test-vectors/stage2");
const relationships = JSON.parse(readFileSync(path.join(vectorRoot, "cases/relationships.json"), "utf8")).cases;
const adapters = JSON.parse(readFileSync(path.join(vectorRoot, "cases/adapters.json"), "utf8"));
const encoder = new TextEncoder();

function canonical(value) {
  return JSON.stringify(Array.isArray(value) ? value.map((entry) => JSON.parse(canonical(entry)))
    : value !== null && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, JSON.parse(canonical(value[key]))]))
      : value);
}
function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}
function vector(id) {
  return structuredClone(relationships.find((entry) => entry.id === id));
}
function invoke(args, input) {
  return spawnSync(process.execPath, [cli, ...args], {
    input,
    encoding: null,
    maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
  });
}
function withInputs(vectorCase, evaluationTime, callback) {
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-"));
  try {
    const args = ["validate"];
    for (const entry of vectorCase.inputs) {
      const filename = path.join(directory, `${entry.source}.json`);
      writeFileSync(filename, stringify(entry.input));
      args.push("--input", `${entry.source}=${filename}`);
    }
    if (evaluationTime !== null) args.push("--evaluation-time", evaluationTime);
    return callback(args, directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
function sharedBytes(vectorCase, evaluationTime) {
  const inputs = vectorCase.inputs.map((entry) => ({
    source: entry.source,
    encoding: "utf8-json",
    bytes: encoder.encode(stringify(entry.input)),
  }));
  return validateInteraction(inputs, evaluationTime === null ? {} : { evaluationTime })
    .then(createRedactedExport)
    .then(serializeDiagnosticExport);
}

test("adapter manifest binds file, cases, and hand-derived digests", () => {
  const manifest = JSON.parse(readFileSync(path.join(vectorRoot, "manifest.json"), "utf8"));
  assert.deepEqual(manifest.task4CaseFiles, [{ path: "cases/adapters.json", sha256: sha256(readFileSync(path.join(vectorRoot, "cases/adapters.json"))) }]);
  const metadata = new Map(manifest.task4Cases.map((entry) => [entry.id, entry]));
  const cliCases = adapters.cases.filter((entry) => entry.class === "adapter_cli");
  assert.equal(metadata.size, cliCases.length);
  for (const vectorCase of cliCases) {
    const entry = metadata.get(vectorCase.id);
    assert.ok(entry, vectorCase.id);
    assert.equal(entry.revision, "1.2.0");
    assert.equal(entry.sourceClass, "independently_authored_synthetic");
    assert.equal(entry.inputSha256, sha256(canonical({ vector: vectorCase.vector ?? null, evaluationTime: vectorCase.evaluationTime ?? null })));
    assert.equal(entry.expectedOutputSha256, sha256(canonical(vectorCase.expected)));
    assert.equal(entry.candidateSha256, sha256(canonical(vectorCase)));
  }
});

for (const vectorCase of adapters.cases.filter((entry) => entry.expected.jsonMatchesSharedBytes)) {
  test(`${vectorCase.id}: spawned JSON equals shared bytes and exit ${vectorCase.expected.exitCode}`, async () => {
    const input = vector(vectorCase.vector);
    await withInputs(input, vectorCase.evaluationTime, async (args) => {
      const result = invoke(args);
      assert.equal(result.status, vectorCase.expected.exitCode, result.stderr.toString());
      const expected = await sharedBytes(input, vectorCase.evaluationTime);
      assert.equal(result.stdout.toString("utf8"), expected);
      assert.deepEqual(result.stdout, Buffer.from(expected, "utf8"));
      assert.equal(result.stderr.length, 0);
      assert.equal(JSON.parse(result.stdout.toString()).conclusion, vectorCase.expected.conclusion);
    });
  });
}

test("six regular files validate with six structured input descriptors", () => {
  const input = vector("valid-complete-evidence");
  input.inputs.push(
    { source: "facilitator_response", input: { isValid: true } },
    { source: "settlement_response", input: { success: true, transaction: `0x${"c".repeat(64)}`, network: "eip155:8453" } },
    { source: "fulfilment_response", input: { delivered: true } },
  );
  withInputs(input, "1970-01-01T00:00:59Z", (args) => {
    const result = invoke(args);
    assert.equal(result.status, 0, result.stderr.toString());
    const output = JSON.parse(result.stdout.toString());
    assert.equal(output.inputs.length, 6);
    assert.equal(output.conclusion, "VALID");
  });
});

test("one stdin and five files validate without mixing input channels", () => {
  const input = vector("valid-complete-evidence");
  input.inputs.push(
    { source: "facilitator_response", input: { isValid: true } },
    { source: "settlement_response", input: { success: true, transaction: `0x${"c".repeat(64)}`, network: "eip155:8453" } },
    { source: "fulfilment_response", input: { delivered: true } },
  );
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-stdin-"));
  try {
    const args = ["validate"];
    let stdin;
    for (const entry of input.inputs) {
      const bytes = stringify(entry.input);
      if (entry.source === "payment_authorisation") {
        stdin = bytes;
        args.push("--input", `${entry.source}=-`);
      } else {
        const filename = path.join(directory, `${entry.source}.json`);
        writeFileSync(filename, bytes);
        args.push("--input", `${entry.source}=${filename}`);
      }
    }
    args.push("--evaluation-time", "1970-01-01T00:00:59Z");
    const result = invoke(args, stdin);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(JSON.parse(result.stdout.toString()).inputs.length, 6);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("invalid arguments fail statically without usage echoes", () => {
  const cases = [
    [], ["inspect"], ["validate"], ["validate", "--unknown"],
    ["validate", "--input"], ["validate", "--input", "bad"],
    ["validate", "--input", "unknown=-"],
    ["validate", "--input", "resource_request=-", "--input", "resource_request=-"],
    ["validate", "--input", "resource_request=-", "--input", "payment_requirements=-"],
    ["validate", "--input", "resource_request=-", "--format", "yaml"],
    ["validate", "--input", "resource_request=-", "--evaluation-time"],
    ["validate", "--input", "resource_request=-", "--write-export", "out"],
    ["validate", "--input", "resource_request=-", "--confirm-sha256", "0".repeat(64)],
    ["validate", "--input", "resource_request=-", "--write-export", "out", "--confirm-sha256", "bad"],
  ];
  for (const args of cases) {
    const result = invoke(args, "{}");
    assert.equal(result.status, 4, args.join(" "));
    assert.equal(result.stdout.length, 0, args.join(" "));
    assert.match(result.stderr.toString(), /^error: [a-z_]+\n$/);
    assert.equal(result.stderr.toString().includes("yaml"), false);
  }
});

test("duplicate singleton options fail statically before reading input", () => {
  const cases = [
    ["validate", "--input", "resource_request=-", "--format", "json", "--format", "text"],
    ["validate", "--input", "resource_request=-", "--evaluation-time", "1970-01-01T00:00:00Z", "--evaluation-time", "1970-01-01T00:00:59Z"],
  ];
  for (const args of cases) {
    const result = invoke(args, "not-json");
    assert.equal(result.status, 4, args.join(" "));
    assert.equal(result.stdout.length, 0, args.join(" "));
    assert.equal(result.stderr.toString(), "error: duplicate_argument\n", args.join(" "));
  }
});

test("duplicate export options reject conflicting destinations and digests", async () => {
  await withInputs(vector("valid-complete-evidence"), "1970-01-01T00:00:59Z", async (args, directory) => {
    const diagnostic = JSON.parse(invoke(args).stdout.toString());
    const first = path.join(directory, "first.json");
    const second = path.join(directory, "second.json");
    const exportArgs = [...args, "--write-export", first, "--confirm-sha256", diagnostic.exportSha256];
    for (const duplicate of [
      ["--write-export", second],
      ["--confirm-sha256", "0".repeat(64)],
    ]) {
      const result = invoke([...exportArgs, ...duplicate]);
      assert.equal(result.status, 4, duplicate.join(" "));
      assert.equal(result.stdout.length, 0, duplicate.join(" "));
      assert.equal(result.stderr.toString(), "error: duplicate_argument\n", duplicate.join(" "));
      assert.throws(() => readFileSync(first), { code: "ENOENT" });
      assert.throws(() => readFileSync(second), { code: "ENOENT" });
    }
  });
});

test("more than six inputs is rejected before reading stdin", () => {
  const labels = ["resource_request", "payment_requirements", "payment_authorisation", "facilitator_response", "settlement_response", "fulfilment_response"];
  const args = ["validate", ...labels.flatMap((source) => ["--input", `${source}=-`])];
  const result = invoke(args, "{}");
  assert.equal(result.status, 4);
  assert.equal(result.stdout.length, 0);
  assert.match(result.stderr.toString(), /^error: [a-z_]+\n$/);
});

test("text mode gives the reason next to a conclusion that the signature or an extension decides", () => {
  for (const [id, notices] of [
    ["signature-other-chain", ["The signature does not match the payer. It may be forged, made for another payment, or come from a smart wallet, which this tool cannot check offline."]],
    ["signature-high-s", ["The signature has a form that common token contracts refuse from an ordinary account. The payer could be a smart wallet, which this tool cannot check offline."]],
    ["signature-length-unsupported", ["The signature is not 65 bytes long. It may come from a smart wallet, which this tool cannot check offline."]],
    ["known-and-unknown-extensions", ["The documents carry an x402 extension that this tool does not support. It could change what the payment means.", "These x402 extensions were not checked: bazaar. The server can refuse the payment under their rules."]],
  ]) {
    withInputs(vector(id), "1970-01-01T00:00:59Z", (args) => {
      const lines = invoke([...args, "--format", "text"]).stdout.toString().split("\n");
      assert.equal(lines[0], "Conclusion: CANNOT DETERMINE");
      assert.deepEqual(lines.filter((line) => line.startsWith("Notice: ")), notices.map((notice) => `Notice: ${notice}`), id);
      assert.equal(lines[1], `Notice: ${notices[0]}`, id);
    });
  }
  // A contradiction decides this case, so the signature is not given as the reason.
  withInputs(vector("zero-payer"), "1970-01-01T00:00:59Z", (args) => {
    const text = invoke([...args, "--format", "text"]).stdout.toString();
    assert.match(text, /^Conclusion: INVALID\n/);
    assert.match(text, /APO-REL-016/);
    assert.equal(text.includes("Notice:"), false);
  });
});

test("text mode names unchecked offers and extensions next to the conclusion", () => {
  for (const [id, notice, pointer] of [
    ["other-offers-not-checked", "Notice: The server also made offers outside the supported scope. They were not checked. Offer number: 1, 3.", "Pointer: /accepts/2/network"],
    ["known-extensions-not-checked", "Notice: These x402 extensions were not checked: bazaar, payment-identifier. The server can refuse the payment under their rules.", "Pointer: /extensions/bazaar"],
  ]) {
    withInputs(vector(id), "1970-01-01T00:00:59Z", (args) => {
      const result = invoke([...args, "--format", "text"]);
      assert.equal(result.status, 0, result.stderr.toString());
      const lines = result.stdout.toString().split("\n");
      assert.deepEqual(lines.slice(0, 2), ["Conclusion: VALID", notice]);
      assert.ok(lines.includes(pointer), pointer);
    });
  }
});

test("text mode says next to the conclusion that the server's resource was not checked", () => {
  const notice = "Notice: The server's resource was not supplied, so it was not checked.";
  for (const [id, shown] of [["standalone-requirements-valid", true], ["valid-complete-evidence", false]]) {
    withInputs(vector(id), "1970-01-01T00:00:59Z", (args) => {
      const result = invoke([...args, "--format", "text"]);
      assert.equal(result.status, 0, result.stderr.toString());
      const lines = result.stdout.toString().split("\n");
      assert.equal(lines[0], "Conclusion: VALID");
      assert.equal(lines[1] === notice, shown, id);
      assert.equal(lines.includes(notice), shown, id);
    });
  }
});

test("text mode preserves static conclusion and limitation copy", () => {
  withInputs(vector("valid-complete-evidence"), "1970-01-01T00:00:59Z", (args) => {
    const result = invoke([...args, "--format", "text"]);
    assert.equal(result.status, 0, result.stderr.toString());
    const text = result.stdout.toString();
    assert.match(text, /Conclusion: VALID\n/);
    assert.match(text, /Limitation: evidence_consistency_only\n/);
    assert.match(text, /Limitation: signature_checked_offline_only\n/);
    assert.match(text, /Limitation: historical_replay_not_evaluated\n/);
    assert.equal(text.includes("example.test"), false);
    assert.equal(text.includes("0xa8f5"), false);
    assert.equal(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text), false);
  });
});
