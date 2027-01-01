import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { stringify } from "lossless-json";

const cli = path.resolve("apps/cli/dist/main.js");
const validCase = JSON.parse(readFileSync("test-vectors/stage2/cases/relationships.json", "utf8")).cases.find((entry) => entry.id === "valid-complete-evidence");
function invoke(args, input) {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: null, maxBuffer: 4 * 1024 * 1024 });
}
function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-io-"));
  const args = ["validate"];
  for (const entry of validCase.inputs) {
    const filename = path.join(directory, `${entry.source}.json`);
    writeFileSync(filename, stringify(entry.input));
    args.push("--input", `${entry.source}=${filename}`);
  }
  args.push("--evaluation-time", validCase.options.evaluationTime);
  return { directory, args };
}
function preview(args) {
  const result = invoke(args);
  assert.equal(result.status, 0, result.stderr.toString());
  return JSON.parse(result.stdout.toString());
}

test("regular-file and stdin reads stop at 1 MiB plus one with exit 5", () => {
  const { directory, args } = fixture();
  try {
    const oversized = path.join(directory, "oversized.json");
    writeFileSync(oversized, Buffer.alloc(1048577, 32));
    const fileResult = invoke(["validate", "--input", `resource_request=${oversized}`]);
    assert.equal(fileResult.status, 5);
    assert.equal(fileResult.stdout.length, 0);
    assert.equal(fileResult.stderr.toString(), "error: input_limit_exceeded\n");
    const stdinResult = invoke(["validate", "--input", "resource_request=-"], Buffer.alloc(1048577, 32));
    assert.equal(stdinResult.status, 5);
    assert.equal(stdinResult.stdout.length, 0);
    assert.equal(stdinResult.stderr.toString(), "error: input_limit_exceeded\n");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("missing, directory, and symlink inputs are I/O errors not INVALID", () => {
  const { directory } = fixture();
  try {
    const target = path.join(directory, "target.json");
    const link = path.join(directory, "link.json");
    writeFileSync(target, "{}");
    symlinkSync(target, link);
    for (const filename of [path.join(directory, "missing.json"), directory, link]) {
      const result = invoke(["validate", "--input", `resource_request=${filename}`]);
      assert.equal(result.status, 4);
      assert.equal(result.stdout.length, 0);
      assert.equal(result.stderr.toString(), "error: input_io_failed\n");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("confirmed export writes exact shared bytes with mode 0600", () => {
  const { directory, args } = fixture();
  try {
    const diagnostic = preview(args);
    const output = path.join(directory, "diagnostic.json");
    const result = invoke([...args, "--write-export", output, "--confirm-sha256", diagnostic.exportSha256]);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.length, 0);
    assert.equal(result.stderr.length, 0);
    const previewResult = invoke(args);
    assert.deepEqual(readFileSync(output), previewResult.stdout);
    assert.equal(statSync(output).mode & 0o777, 0o600);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("digest mismatch creates no file", () => {
  const { directory, args } = fixture();
  try {
    const output = path.join(directory, "diagnostic.json");
    const result = invoke([...args, "--write-export", output, "--confirm-sha256", "0".repeat(64)]);
    assert.equal(result.status, 4);
    assert.equal(result.stdout.length, 0);
    assert.equal(result.stderr.toString(), "error: export_digest_mismatch\n");
    assert.throws(() => statSync(output), { code: "ENOENT" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("existing output is never overwritten and symlink target is unchanged", () => {
  const { directory, args } = fixture();
  try {
    const diagnostic = preview(args);
    for (const output of [path.join(directory, "existing.json"), path.join(directory, "link.json")]) {
      if (output.endsWith("link.json")) symlinkSync(path.join(directory, "target.json"), output);
      else writeFileSync(output, "ORIGINAL");
      const result = invoke([...args, "--write-export", output, "--confirm-sha256", diagnostic.exportSha256]);
      assert.equal(result.status, 4);
      assert.equal(result.stdout.length, 0);
      assert.equal(result.stderr.toString(), "error: export_io_failed\n");
      if (!output.endsWith("link.json")) assert.equal(readFileSync(output, "utf8"), "ORIGINAL");
    }
    assert.throws(() => statSync(path.join(directory, "target.json")), { code: "ENOENT" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("regular files complete at exact 1 MiB and 2 MiB aggregate boundaries", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-aggregate-"));
  try {
    const first = path.join(directory, "first.json");
    const second = path.join(directory, "second.json");
    writeFileSync(first, Buffer.alloc(1048576, 32));
    writeFileSync(second, Buffer.alloc(1048576, 32));
    for (const inputs of [
      [`resource_request=${first}`],
      [`resource_request=${first}`, `payment_requirements=${second}`],
    ]) {
      const result = invoke(["validate", ...inputs.flatMap((input) => ["--input", input])]);
      assert.equal(result.status, 2, result.stderr.toString());
      assert.equal(result.stderr.length, 0);
      assert.equal(JSON.parse(result.stdout.toString()).conclusion, "INVALID");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("aggregate 2 MiB plus one rejects and later reads stop at the remainder", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-read-accounting-"));
  const log = path.join(directory, "reads.json");
  const preload = path.join(directory, "instrument.cjs");
  try {
    const files = ["first.json", "second.json", "third.json"].map((name) => path.join(directory, name));
    writeFileSync(files[0], Buffer.alloc(1048576, 32));
    writeFileSync(files[1], Buffer.alloc(1048576, 32));
    writeFileSync(files[2], Buffer.alloc(1048576, 32));
    writeFileSync(preload, `
const fs = require('node:fs');
const files = new Map();
const reads = new Map();
const open = fs.openSync;
const read = fs.readSync;
fs.openSync = function(filename, ...args) {
  const fd = open.call(this, filename, ...args);
  if (typeof filename === 'string' && filename.endsWith('.json')) files.set(fd, filename);
  return fd;
};
fs.readSync = function(fd, ...args) {
  const count = read.call(this, fd, ...args);
  const filename = files.get(fd);
  if (filename) reads.set(filename, (reads.get(filename) || 0) + count);
  return count;
};
process.on('exit', () => fs.writeFileSync(process.env.APO_READ_LOG, JSON.stringify(Object.fromEntries(reads))));
`);
    const labels = ["resource_request", "payment_requirements", "payment_authorisation"];
    const result = spawnSync(process.execPath, [cli, "validate", ...files.flatMap((filename, index) => ["--input", `${labels[index]}=${filename}`])], {
      encoding: null,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, NODE_OPTIONS: `--require=${preload}`, APO_READ_LOG: log },
    });
    assert.equal(result.status, 5, result.stderr.toString());
    assert.equal(result.stdout.length, 0);
    assert.equal(result.stderr.toString(), "error: input_limit_exceeded\n");
    const reads = JSON.parse(readFileSync(log, "utf8"));
    assert.equal(reads[files[0]], 1048576);
    assert.equal(reads[files[1]], 1048576);
    assert.equal(reads[files[2]], 1);
    assert.equal(Object.values(reads).reduce((sum, count) => sum + count, 0), 2097153);
    console.log(`CLI_AGGREGATE_READS first=${reads[files[0]]} second=${reads[files[1]]} later=${reads[files[2]]} total=${Object.values(reads).reduce((sum, count) => sum + count, 0)}`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("restrictive umask export has exact mode and bytes with no failure residue", () => {
  const { directory, args } = fixture();
  const run = (invokeArgs) => spawnSync("/bin/sh", ["-c", 'umask 0777; exec "$0" "$@"', process.execPath, cli, ...invokeArgs], {
    encoding: null,
    maxBuffer: 4 * 1024 * 1024,
  });
  try {
    const diagnostic = preview(args);
    const output = path.join(directory, "restricted.json");
    const result = run([...args, "--write-export", output, "--confirm-sha256", diagnostic.exportSha256]);
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.length, 0);
    assert.equal(result.stderr.length, 0);
    assert.deepEqual(readFileSync(output), invoke(args).stdout);
    assert.equal(statSync(output).mode & 0o777, 0o600);
    const rejected = path.join(directory, "rejected.json");
    const mismatch = run([...args, "--write-export", rejected, "--confirm-sha256", "0".repeat(64)]);
    assert.equal(mismatch.status, 4);
    assert.throws(() => statSync(rejected), { code: "ENOENT" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("unwritable export parent is an I/O error and creates no file", (context) => {
  if (process.getuid?.() === 0) return context.skip("permission bits are not enforced for root");
  const { directory, args } = fixture();
  const denied = path.join(directory, "denied");
  try {
    const diagnostic = preview(args);
    mkdirSync(denied, { mode: 0o500 });
    chmodSync(denied, 0o500);
    const output = path.join(denied, "diagnostic.json");
    const result = invoke([...args, "--write-export", output, "--confirm-sha256", diagnostic.exportSha256]);
    assert.equal(result.status, 4);
    assert.equal(result.stdout.length, 0);
    assert.equal(result.stderr.toString(), "error: export_io_failed\n");
    assert.throws(() => statSync(output), { code: "ENOENT" });
  } finally {
    chmodSync(denied, 0o700);
    rmSync(directory, { recursive: true, force: true });
  }
});
