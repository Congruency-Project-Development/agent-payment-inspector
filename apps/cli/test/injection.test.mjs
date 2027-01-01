import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { stringify } from "lossless-json";

const cli = path.resolve("apps/cli/dist/main.js");
const validCase = JSON.parse(readFileSync("test-vectors/stage2/cases/relationships.json", "utf8")).cases.find((entry) => entry.id === "valid-complete-evidence");
const active = JSON.parse(readFileSync("test-vectors/stage2/cases/active-content.json", "utf8")).cases[0];
function invoke(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: null, maxBuffer: 4 * 1024 * 1024 });
}
function hostileCase() {
  const input = structuredClone(validCase);
  const request = input.inputs[0].input;
  const requirements = input.inputs[1].input;
  const payload = input.inputs[2].input;
  request.url = active.canaries[6];
  request.method = active.canaries[4];
  requirements.resource.description = active.canaries[0];
  requirements.resource.serviceName = active.canaries[1];
  requirements.accepts[0].extra.name = active.canaries[2];
  requirements.accepts[0].extra.version = active.canaries[3];
  payload.payload.signature = active.canaries[7];
  payload.payload.authorization.nonce = active.canaries[8];
  return input;
}

for (const format of ["json", "text"]) {
  test(`${format}: terminal, secret, formula, prompt, URL and markup canaries never pass through`, () => {
    const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-injection-"));
    try {
      const args = ["validate", "--format", format, "--evaluation-time", validCase.options.evaluationTime];
      for (const entry of hostileCase().inputs) {
        const filename = path.join(directory, `${entry.source}.json`);
        writeFileSync(filename, stringify(entry.input));
        args.push("--input", `${entry.source}=${filename}`);
      }
      const result = invoke(args);
      assert.ok([0, 2, 3].includes(result.status), result.stderr.toString());
      const stdout = result.stdout.toString("utf8");
      const stderr = result.stderr.toString("utf8");
      for (const canary of active.canaries) {
        assert.equal(stdout.includes(canary), false, `${format} stdout canary: ${canary}`);
        assert.equal(stderr.includes(canary), false, `${format} stderr canary: ${canary}`);
        assert.equal(stdout.includes(JSON.stringify(canary).slice(1, -1)), false, `${format} escaped canary: ${canary}`);
      }
      assert.equal(stdout.includes("\u001b"), false);
      assert.equal(stdout.includes("\u0007"), false);
      assert.equal(stderr.length, 0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

test("text output uses allowlisted pointers or a static redaction marker", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-pointer-"));
  try {
    const input = hostileCase();
    const args = ["validate", "--format", "text", "--evaluation-time", validCase.options.evaluationTime];
    for (const entry of input.inputs) {
      const filename = path.join(directory, `${entry.source}.json`);
      writeFileSync(filename, stringify(entry.input));
      args.push("--input", `${entry.source}=${filename}`);
    }
    const result = invoke(args);
    assert.ok([0, 2, 3].includes(result.status));
    const pointers = [...result.stdout.toString().matchAll(/Pointer: ([^\n]+)/g)].map((match) => match[1]);
    for (const pointer of pointers) {
      assert.ok(active.validPointers.includes(pointer) || pointer === "[redacted]", pointer);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
