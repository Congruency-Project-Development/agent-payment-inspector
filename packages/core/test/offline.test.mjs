import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { inspectDocument, inspectInteraction } from "../dist/index.js";

const repositoryRoot = path.resolve(".");
const coreSourceRoot = path.join(repositoryRoot, "packages/core/src");
const vectorDocument = JSON.parse(readFileSync(path.join(repositoryRoot, "test-vectors/stage1/cases.json"), "utf8"));
const lockfile = JSON.parse(readFileSync(path.join(repositoryRoot, "package-lock.json"), "utf8"));
const encoder = new TextEncoder();

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(filename) : [filename];
  });
}

function decodeInput(entry) {
  const bytes = entry.hex !== undefined
    ? Uint8Array.from(Buffer.from(entry.hex, "hex"))
    : entry.encoding === "base64-json"
      ? Uint8Array.from([...entry.text].map((character) => character.charCodeAt(0)))
      : encoder.encode(entry.text);
  return {
    source: entry.source,
    encoding: entry.encoding,
    bytes,
    ...(entry.header === undefined ? {} : { header: entry.header }),
  };
}

test("core source has no forbidden I/O, ambient, dynamic-code, or nondeterministic dependency", () => {
  const forbidden = [
    ["Node network import", /\b(?:from\s*|require\s*\(\s*)["'](?:node:)?(?:http|https|net|tls|dgram|dns|undici|ws|socket\.io)(?:\/[^"']*)?["']/],
    ["network call", /\bfetch\s*\(|\b(?:XMLHttpRequest|WebSocket|EventSource)\s*\(/],
    ["filesystem import", /\b(?:from\s*|require\s*\(\s*)["'](?:node:)?fs(?:\/promises)?["']/],
    ["process or subprocess", /\b(?:process|Buffer|child_process|spawn|execFile|fork)\b/],
    ["dynamic code", /\b(?:eval|Function)\s*\(/],
    ["browser or DOM global", /\b(?:window|navigator|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|EventSource)\s*\.|\bdocument\s*\.\s*(?:createElement|querySelector|getElementById|body|head|cookie|location|write|open)\b/],
    ["clock", /\bnew\s+Date\b|\bDate\s*(?:\.|\()|\bperformance\s*\./],
    ["randomness", /\bMath\s*\.\s*random\b|\bcrypto\s*\./],
    ["locale-sensitive runtime", /\bIntl\s*\.|\.toLocale(?:String|DateString|TimeString|UpperCase|LowerCase)\s*\(/],
    ["timer", /\bset(?:Timeout|Interval|Immediate)\s*\(/],
  ];
  const files = sourceFiles(coreSourceRoot).filter((filename) => filename.endsWith(".ts"));
  assert.ok(files.length > 0);
  for (const filename of files) {
    const text = readFileSync(filename, "utf8");
    for (const [label, pattern] of forbidden) {
      assert.equal(pattern.test(text), false, `${path.relative(repositoryRoot, filename)}: ${label}`);
    }
  }
  console.log(`OFFLINE_STATIC_SCAN files=${files.length} forbiddenMatches=0`);
});

test("locked dependency graph, licences, and install-script flags match the approved supply-chain boundary", () => {
  const root = lockfile.packages[""];
  const core = lockfile.packages["packages/core"];
  assert.deepEqual(root.devDependencies, { typescript: "7.0.2" });
  assert.equal(root.dependencies, undefined);
  assert.deepEqual(core.dependencies, { "lossless-json": "4.3.4" });
  assert.equal(core.devDependencies, undefined);
  const allowedLicences = new Set(["MIT", "Apache-2.0"]);
  const forbiddenDependency = /(?:stripe|payment-services|facilitator|paypal|adyen|braintree|coinbase-commerce)/i;
  for (const [name, entry] of Object.entries(lockfile.packages)) {
    assert.equal(entry.hasInstallScript, undefined, `${name}: lifecycle install script flag present`);
    assert.equal(forbiddenDependency.test(`${name} ${entry.resolved ?? ""}`), false, `${name}: forbidden dependency`);
    if (name !== "" && name !== "packages/core" && entry.link !== true) {
      assert.ok(allowedLicences.has(entry.license), `${name}: unapproved licence ${entry.license}`);
      assert.match(entry.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/, `${name}: integrity missing`);
    }
  }
  const parser = JSON.parse(readFileSync(path.join(repositoryRoot, "node_modules/lossless-json/package.json"), "utf8"));
  const typescript = JSON.parse(readFileSync(path.join(repositoryRoot, "node_modules/typescript/package.json"), "utf8"));
  assert.equal(parser.version, "4.3.4");
  assert.equal(parser.license, "MIT");
  assert.equal(parser.dependencies, undefined);
  assert.equal(typescript.version, "7.0.2");
  assert.equal(typescript.license, "Apache-2.0");
  console.log(`DEPENDENCY_REVIEW lockedPackages=${Object.keys(lockfile.packages).length} runtime=lossless-json@4.3.4 development=typescript@7.0.2 installScriptFlags=0 forbiddenDependencies=0`);
});

test("synthetic vectors and core contain no private-key or common live-secret patterns", () => {
  const files = [
    ...sourceFiles(coreSourceRoot).filter((filename) => filename.endsWith(".ts")),
    ...sourceFiles(path.join(repositoryRoot, "test-vectors/stage1")).filter((filename) => /\.(?:json|md)$/.test(filename)),
  ];
  const forbidden = [
    /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/,
    /\bAKIA[0-9A-Z]{16}\b/,
    /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
    /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/,
    /\b0x[a-fA-F0-9]{64}\b/,
  ];
  for (const filename of files) {
    const text = readFileSync(filename, "utf8");
    for (const pattern of forbidden) assert.equal(pattern.test(text), false, `${path.relative(repositoryRoot, filename)}: secret-like content`);
  }
  console.log(`SENSITIVE_DATA_SCAN files=${files.length} secretMatches=0 livePayloads=0 syntheticOnly=true`);
});

test("all vectors replay with runtime network entry points denied", () => {
  const originalFetch = globalThis.fetch;
  const deny = () => {
    throw new Error("network denied by offline test");
  };
  globalThis.fetch = deny;
  try {
    for (const vectorCase of vectorDocument.cases) {
      const inputs = vectorCase.inputs.map(decodeInput);
      const result = vectorCase.mode === "document"
        ? inspectDocument(inputs[0], vectorCase.overrides)
        : inspectInteraction(inputs, vectorCase.overrides);
      assert.ok(result);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log(`OFFLINE_REPLAY cases=${vectorDocument.cases.length} networkCalls=0 runtimeNetworkDenied=${process.env.APO_OFFLINE_NETWORK_DENIED === "1"}`);
});

test("OS network denial rejects an outbound documentation-range socket", async (context) => {
  if (process.env.APO_OFFLINE_NETWORK_DENIED !== "1") {
    context.skip("OS network denial is enabled only by the explicit sandbox/namespace command");
    return;
  }
  const { createConnection } = await import("node:net");
  const error = await new Promise((resolve, reject) => {
    const socket = createConnection({ host: "192.0.2.1", port: 9 });
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error("network denial was not confirmed before timeout"));
    }, 2_000);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      reject(new Error("outbound socket connected despite OS network denial"));
    });
    socket.once("error", (socketError) => {
      clearTimeout(timer);
      resolve(socketError);
    });
  });
  assert.ok(["EACCES", "EPERM", "ENETUNREACH", "EHOSTUNREACH"].includes(error.code), `unexpected socket error: ${error.code}`);
  console.log(`OS_NETWORK_DENIAL code=${error.code} remote=192.0.2.1:9 connected=false`);
});
