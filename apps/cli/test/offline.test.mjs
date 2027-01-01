import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { stringify } from "lossless-json";

const repositoryRoot = path.resolve(".");
const cli = path.resolve("apps/cli/dist/main.js");
const validCase = JSON.parse(readFileSync("test-vectors/stage2/cases/relationships.json", "utf8")).cases.find((entry) => entry.id === "valid-complete-evidence");
function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(filename) : [filename];
  });
}
function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), "apo-cli-offline-"));
  const args = [cli, "validate"];
  for (const entry of validCase.inputs) {
    const filename = path.join(directory, `${entry.source}.json`);
    writeFileSync(filename, stringify(entry.input));
    args.push("--input", `${entry.source}=${filename}`);
  }
  args.push("--evaluation-time", validCase.options.evaluationTime);
  return { directory, args };
}

test("CLI source has no network, subprocess, dynamic-code, telemetry, clock, or persistence APIs", () => {
  const forbidden = [
    /(?:node:)?(?:http|https|net|tls|dgram|dns|undici|ws|socket\.io)["']/,
    /\bfetch\s*\(|\b(?:XMLHttpRequest|WebSocket|EventSource)\s*\(/,
    /\b(?:child_process|spawn|execFile|fork|eval|Function)\b/,
    /\b(?:localStorage|sessionStorage|indexedDB|serviceWorker)\b/,
    /\bnew\s+Date\b|\bDate\s*(?:\.|\()|\bperformance\s*\.|\bMath\s*\.\s*random\b/,
    /\b(?:telemetry|analytics|updateConfig|update-check)\b/i,
  ];
  const files = sourceFiles(path.join(repositoryRoot, "apps/cli/src")).filter((filename) => filename.endsWith(".ts"));
  assert.equal(files.length, 4);
  for (const filename of files) {
    const text = readFileSync(filename, "utf8");
    for (const pattern of forbidden) assert.equal(pattern.test(text), false, `${filename}: ${pattern}`);
  }
  console.log(`CLI_OFFLINE_STATIC_SCAN files=${files.length} forbiddenMatches=0`);
});

test("validation succeeds with runtime network entry points denied and writes no unrelated files", () => {
  const { directory, args } = fixture();
  const deny = path.join(directory, "deny-network.cjs");
  writeFileSync(deny, `
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const fail = () => { throw new Error('NETWORK_ENTRY_POINT_DENIED'); };
net.Socket.prototype.connect = fail;
net.createConnection = fail;
net.connect = fail;
http.request = fail;
http.get = fail;
https.request = fail;
https.get = fail;
globalThis.fetch = fail;
`);
  try {
    const before = readdirSync(directory).sort();
    const result = spawnSync(process.execPath, args, {
      encoding: null,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, NODE_OPTIONS: `--require=${deny}` },
    });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(JSON.parse(result.stdout.toString()).conclusion, "VALID");
    assert.deepEqual(readdirSync(directory).sort(), before);
    console.log("CLI_OFFLINE_REPLAY networkCalls=0 unrelatedWrites=0 runtimeNetworkDenied=true");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("actual macOS OS denial rejects a documentation-range socket and CLI remains green", (context) => {
  if (process.platform !== "darwin") return context.skip("OS denial probe currently implemented for macOS sandbox-exec only");
  const probe = spawnSync("sandbox-exec", ["-p", "(version 1)(allow default)(deny network-outbound)", process.execPath, "-e", `
const net = require('node:net');
const socket = net.connect({host:'192.0.2.1',port:9});
socket.once('connect', () => { console.error('UNEXPECTED_CONNECT'); process.exit(2); });
socket.once('error', (error) => { console.log('OS_NETWORK_DENIAL code=' + error.code); process.exit(0); });
setTimeout(() => process.exit(3), 2000);
`], { encoding: "utf8", timeout: 10000 });
  if (probe.error || probe.status === null) return context.skip(`sandbox-exec unavailable: ${String(probe.error)}`);
  assert.equal(probe.status, 0, probe.stderr);
  assert.match(probe.stdout, /OS_NETWORK_DENIAL code=(EPERM|EACCES|ENETUNREACH|EHOSTUNREACH)/);
  const { directory, args } = fixture();
  try {
    const result = spawnSync("sandbox-exec", ["-p", "(version 1)(allow default)(deny network-outbound)", process.execPath, ...args], { encoding: null, maxBuffer: 4 * 1024 * 1024, timeout: 20000 });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(JSON.parse(result.stdout.toString()).conclusion, "VALID");
    console.log("CLI_OS_OFFLINE_REPLAY connected=false conclusion=VALID");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
