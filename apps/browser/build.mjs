import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const browserRoot = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(browserRoot, "../..");
const output = path.join(browserRoot, "dist");
const maximumBytes = 2 * 1024 * 1024;

await rm(output, { recursive: true, force: true });
await mkdir(path.join(output, "assets/browser"), { recursive: true });
await cp(path.join(browserRoot, "dist-src"), path.join(output, "assets/browser"), {
  recursive: true,
  filter: (source) => stat(source).then((entry) => entry.isDirectory() || source.endsWith(".js")),
});
await cp(path.join(repositoryRoot, "packages/core/dist"), path.join(output, "assets/core"), {
  recursive: true,
  filter: (source) => stat(source).then((entry) => entry.isDirectory() || source.endsWith(".js")),
});
await cp(path.join(repositoryRoot, "packages/validator/dist"), path.join(output, "assets/validator"), {
  recursive: true,
  filter: (source) => stat(source).then((entry) => entry.isDirectory() || source.endsWith(".js")),
});
await cp(path.join(repositoryRoot, "node_modules/lossless-json/lib/esm"), path.join(output, "assets/lossless-json"), {
  recursive: true,
  filter: (source) => stat(source).then((entry) => entry.isDirectory()
    || (source.endsWith(".js") && !source.endsWith(".test.js")) || source.endsWith(".json")),
});
// Copies only the modules that the signature check imports, not the whole of each package.
const nobleModules = new Set();
async function copyNobleModule(name) {
  if (nobleModules.has(name)) return;
  nobleModules.add(name);
  const source = path.join(repositoryRoot, "node_modules/@noble", name);
  await cp(source, path.join(output, `assets/noble-${name}`));
  for (const [, specifier] of (await readFile(source, "utf8")).matchAll(/^(?:import|export)\b[^;]*?\sfrom '([^']+)';/gm)) {
    if (specifier.startsWith("@noble/")) await copyNobleModule(specifier.slice("@noble/".length));
    else if (specifier.startsWith(".")) await copyNobleModule(path.posix.join(path.posix.dirname(name), specifier));
    else throw new Error(`unexpected_dependency:${specifier}`);
  }
}
await copyNobleModule("curves/secp256k1.js");
await copyNobleModule("hashes/sha3.js");
await cp(path.join(browserRoot, "styles.css"), path.join(output, "styles.css"));
await cp(path.join(browserRoot, "privacy.html"), path.join(output, "privacy.html"));
await cp(path.join(repositoryRoot, "LICENSE"), path.join(output, "LICENSE.txt"));
await cp(path.join(repositoryRoot, "NOTICE"), path.join(output, "NOTICE.txt"));

const template = await readFile(path.join(browserRoot, "index.html"), "utf8");
const importMap = template.match(/<script type="importmap">([\s\S]*?)<\/script>/)?.[1];
if (!importMap) throw new Error("import_map_missing");
const importMapHash = createHash("sha256").update(importMap).digest("base64");
const html = template.replace("__IMPORT_MAP_CSP_HASH__", importMapHash);
if (html.includes("__IMPORT_MAP_CSP_HASH__")) throw new Error("csp_hash_failed");
await writeFile(path.join(output, "index.html"), html, "utf8");
const pagePolicy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
if (!pagePolicy) throw new Error("page_policy_missing");
const hostHeaders = (await readFile(path.join(browserRoot, "_headers"), "utf8")).replace("__PAGE_CSP__", pagePolicy);

async function filesBelow(directory, prefix = "") {
  const entries = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) entries.push(...await filesBelow(path.join(directory, entry.name), relative));
    else entries.push(relative);
  }
  return entries;
}

const files = (await filesBelow(output)).filter((entry) => entry !== "asset-manifest.json").sort();
const assets = [];
for (const relative of files) {
  const bytes = await readFile(path.join(output, relative));
  assets.push({
    path: relative,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  });
}
// The host consumes _headers instead of serving it, so it is recorded separately from the served assets.
await writeFile(path.join(output, "_headers"), hostHeaders, "utf8");
const totalBytes = assets.reduce((total, entry) => total + entry.bytes, 0);
const manifest = {
  schema: "apo-stage2-static-assets:1.0.0",
  importMapSha256Base64: importMapHash,
  hostHeadersSha256: createHash("sha256").update(hostHeaders).digest("hex"),
  totalBytes,
  maximumBytes,
  assets,
};
await writeFile(path.join(output, "asset-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
let actualBytes = 0;
for (const relative of await filesBelow(output)) actualBytes += (await stat(path.join(output, relative))).size;
if (actualBytes > maximumBytes) throw new RangeError(`static_asset_budget_exceeded:${actualBytes}`);
console.log(`STATIC_BROWSER_ASSETS files=${assets.length + 2} listedBytes=${totalBytes} totalBytes=${actualBytes} budget=${maximumBytes}`);
