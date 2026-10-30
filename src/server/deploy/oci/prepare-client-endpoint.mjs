#!/usr/bin/env node
// Local-only endpoint candidate from the immutable, hash-verified 1.2.5 artifact.
// No build from dirty source, console upload, network request or version selection.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";

const require = createRequire(new URL("../../../client/package.json", import.meta.url));
const { AppsInTossBundle } = require("@apps-in-toss/ait-format");
const [sourceArgument, destinationArgument] = process.argv.slice(2);
assert.ok(sourceArgument && destinationArgument, "Usage: node prepare-client-endpoint.mjs <retained-1.2.5.ait> <new-private-directory>");
const sourcePath = resolve(sourceArgument);
const destination = resolve(destinationArgument);
const originalHash = "4bdcbb348122877b45e5521167e2d4af881d69d19bd63c87352361f26d347459";
const oldHost = "prod.3.39.21.210.sslip.io";
const newHost = "prod.168.107.10.139.sslip.io";
const oldUrl = `wss://${oldHost}/ws`;
const newUrl = `wss://${newHost}/ws`;
const hash = data => createHash("sha256").update(data).digest("hex");
const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();
const original = await readFile(sourcePath);
assert.equal(hash(original), originalHash, "Input is not the retained 1.2.5 artifact matching current release evidence");
const reader = AppsInTossBundle.reader(original);
assert.equal(reader.appName, "leemae-timing");
assert.equal(reader.readSignature(), null, "A signed artifact must not be rewritten without a signing workflow");
assert.equal(reader.metadata.sdkVersion, "3.4.0");
assert.equal(reader.metadata.packageJson.version, "1.2.5");
const buildBefore = JSON.parse(decoder.decode(await reader.readEntry("sources/timing-build.json")));
assert.equal(buildBefore.profile, "production");
assert.equal(buildBefore.authMode, "toss");
assert.equal(buildBefore.clientFallbackEnabled, false);
assert.equal(buildBefore.serverWsUrl, oldUrl);

const expectedEndpointEntries = new Set([
  "sources/assets/index-DqGyQasv.js", "sources/index.html", "sources/timing-build.json",
]);
const deploymentId = AppsInTossBundle.generateUUID7();
const originals = new Map();
const replacements = new Map();
let originalSourceBytes = 0;
let candidateSourceBytes = 0;
for (const name of reader.listEntries()) {
  const data = await reader.readEntry(name);
  originals.set(name, data);
  let output = data;
  if (expectedEndpointEntries.has(name)) {
    const text = decoder.decode(data);
    assert.equal(text.split(oldHost).length - 1, 1, `Unexpected endpoint occurrence count in ${name}`);
    output = encoder.encode(text.replaceAll(oldHost, newHost));
  } else {
    assert.equal(Buffer.from(data).includes(Buffer.from(oldHost)), false, `Endpoint unexpectedly appears in ${name}`);
  }
  replacements.set(name, output);
  if (name.startsWith("sources/")) {
    originalSourceBytes += data.length;
    candidateSourceBytes += output.length;
  }
}
assert.equal(originals.size, 17);
for (const name of expectedEndpointEntries) assert.ok(originals.has(name));
const bundleBefore = JSON.parse(decoder.decode(originals.get("bundle.json")));
assert.equal(bundleBefore.deploymentId, reader.deploymentId);
assert.equal(bundleBefore.byteLength, originalSourceBytes);
const bundleAfter = { ...bundleBefore, deploymentId, byteLength: candidateSourceBytes };
replacements.set("bundle.json", encoder.encode(JSON.stringify(bundleAfter)));

const writer = AppsInTossBundle.writer({
  appName: reader.appName,
  deploymentId,
  formatVersion: reader.formatVersion,
  createdBy: reader.bundle.createdBy,
});
writer.setMetadata(reader.metadata);
for (const permission of reader.permissions) writer.addPermission(permission.name, permission.access);
for (const entry of reader.bundle.index) {
  writer.addFile(entry.name, replacements.get(entry.name), { compress: entry.compMethod !== 0 });
}
const output = await writer.toBuffer();
const candidate = AppsInTossBundle.reader(output);
assert.deepEqual(candidate.listEntries(), reader.listEntries());
assert.deepEqual(candidate.metadata, reader.metadata);
assert.deepEqual(candidate.permissions, reader.permissions);
assert.equal(candidate.deploymentId, deploymentId);
assert.notEqual(candidate.deploymentId, reader.deploymentId);

const changes = [];
let unchanged = 0;
for (const name of reader.listEntries()) {
  const before = originals.get(name);
  const after = await candidate.readEntry(name);
  assert.equal(hash(after), hash(replacements.get(name)));
  assert.equal(Buffer.from(after).includes(Buffer.from(oldHost)), false);
  const index = candidate.bundle.index.find(entry => entry.name === name);
  assert.equal(index.sha256Hex, hash(after));
  assert.equal(Number(index.uncompressedSize), after.length);
  if (expectedEndpointEntries.has(name)) {
    assert.equal(decoder.decode(after).replaceAll(newHost, oldHost), decoder.decode(before));
    changes.push({ entry: name, kind: "exact-host-substitution-only", beforeSha256: hash(before), afterSha256: hash(after), beforeBytes: before.length, afterBytes: after.length });
  } else if (name === "bundle.json") {
    const rebuilt = JSON.parse(decoder.decode(after));
    assert.deepEqual({ ...rebuilt, deploymentId: bundleBefore.deploymentId, byteLength: bundleBefore.byteLength }, bundleBefore);
    changes.push({ entry: name, kind: "generated-deployment-id-and-source-byte-length-only", beforeSha256: hash(before), afterSha256: hash(after) });
  } else {
    assert.deepEqual(after, before);
    unchanged++;
  }
}
assert.equal(unchanged, 13);
const buildAfter = JSON.parse(decoder.decode(await candidate.readEntry("sources/timing-build.json")));
assert.deepEqual({ ...buildAfter, serverWsUrl: oldUrl }, buildBefore);
assert.equal(buildAfter.serverWsUrl, newUrl);
const sourceHashAfter = hash(await readFile(sourcePath));
assert.equal(sourceHashAfter, originalHash, "Original artifact changed during preparation");

// Exclusive output directory and files: cannot overwrite an existing artifact.
await mkdir(destination, { mode: 0o700 });
const artifactName = "leemae-timing-v1.2.5-oci-endpoint-candidate.ait";
const artifactPath = join(destination, artifactName);
await writeFile(artifactPath, output, { mode: 0o600, flag: "wx" });
const evidence = {
  schemaVersion: 1,
  purpose: "local-candidate-not-uploaded-or-released",
  createdAtUtc: new Date().toISOString(),
  sourceArtifact: sourcePath,
  sourceSha256: originalHash,
  sourceDeploymentId: reader.deploymentId,
  sourceProvenance: "retained 1.2.5 artifact matching release-note hash and parent-observed current console version 20260917-25 (released 2026-09-17 10:45 KST); verify exact current-release deployment ID before upload",
  sourceCommit: null,
  appVersion: "1.2.5",
  sdkVersion: "3.4.0",
  oldServerWsUrl: oldUrl,
  newServerWsUrl: newUrl,
  candidateArtifact: artifactPath,
  candidateSha256: hash(output),
  candidateBytes: output.length,
  candidateDeploymentId: deploymentId,
  entryCount: candidate.listEntries().length,
  byteIdenticalEntries: unchanged,
  applicationChanges: "only the exact hostname substitution in compiled JS, CSP and build metadata",
  packageMetadataUnchanged: true,
  permissionsUnchanged: true,
  originalArtifactUnchanged: true,
  changes,
  requiredBeforeRelease: ["confirm current console baseline", "test exact deployment in Toss including an already-used device", "review and release through Apps in Toss"],
};
await writeFile(join(destination, "endpoint-diff-proof.json"), JSON.stringify(evidence, null, 2) + "\n", { mode: 0o600, flag: "wx" });
console.log(JSON.stringify({ artifactPath, deploymentId, appVersion: evidence.appVersion, sha256: evidence.candidateSha256, unchangedEntries: unchanged, endpointChangedEntries: 3, generatedMetadataChangedEntries: 1, uploaded: false }, null, 2));
