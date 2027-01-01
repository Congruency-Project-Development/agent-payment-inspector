import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const readme = readFileSync(path.join(root, "README.md"), "utf8");
const json = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8"));

function readmeCommand(evaluationTime) {
  const block = [...readme.matchAll(/```sh\n(node apps\/cli\/dist\/[\s\S]*?)```/g)]
    .map((match) => match[1]).find((text) => text.includes(evaluationTime));
  assert.ok(block, `README has no command for ${evaluationTime}`);
  const [, ...args] = block.replaceAll("\\\n", " ").trim().split(/\s+/);
  return spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
}

test("README quickstart commands produce the documented VALID and INVALID results", () => {
  const valid = readmeCommand("2027-01-15T08:00:00Z");
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /^Conclusion: VALID$/m);
  const expired = readmeCommand("2027-01-15T08:01:00Z");
  assert.equal(expired.status, 2, expired.stderr);
  assert.match(expired.stdout, /APO-REL-011/);
});

test("quickstart example files equal the official client vector", () => {
  const vector = json("test-vectors/stage2/cases/client-interop.json").cases.find((entry) => entry.id === "client-exact-eip3009");
  for (const entry of vector.inputs) {
    assert.deepEqual(json(`examples/valid/${entry.source.replaceAll("_", "-")}.json`), entry.input, entry.source);
  }
});
