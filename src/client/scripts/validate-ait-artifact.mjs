import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { AppsInTossBundle } from "@apps-in-toss/ait-format";

export function validateBuildProfile(metadata, profile, version) {
  assert.ok(profile === "production" || profile === "qa", "Unknown artifact profile.");
  assert.equal(metadata.appVersion, version, "Artifact version differs from source; rebuild first.");
  assert.equal(metadata.sdkVersion, "3.4.0", "Unexpected SDK version.");
  assert.equal(metadata.profile, profile, "Artifact profile mismatch; rebuild using the correct wrapper.");
  assert.equal(metadata.authMode, profile === "production" ? "toss" : "toss-qa", "Artifact authentication mode mismatch.");
  assert.equal(metadata.clientFallbackEnabled, false, "Client fallback must be disabled.");
  assert.ok(metadata.serverWsUrl === (profile === "production"
    ? "wss://prod.168.107.10.139.sslip.io/ws"
    : "wss://3.39.21.210.sslip.io/ws"), profile === "production"
    ? "Production artifacts must use the OCI endpoint wss://prod.168.107.10.139.sslip.io/ws; update the production environment and rebuild. Retired AWS endpoints are not accepted."
    : "Artifact server does not match the registered deployment.");
}

export async function validateArtifact(path, profile) {
  const clientPackage = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const bytes = await readFile(path);
  const reader = AppsInTossBundle.reader(bytes);
  assert.equal(reader.appName, "leemae-timing");
  assert.equal(reader.metadata?.sdkVersion, clientPackage.dependencies["@apps-in-toss/web-framework"]);
  const decode = value => new TextDecoder().decode(value);
  const buildMetadata = JSON.parse(decode(await reader.readEntry("sources/timing-build.json")));
  validateBuildProfile(buildMetadata, profile, clientPackage.version);
  for (const name of reader.listEntries().filter(name => name.startsWith("sources/") && name.endsWith(".js"))) {
    const source = decode(await reader.readEntry(name));
    assert.ok(!/__aitDevtools|AIT DevTools|@apps-in-toss\/devtools/.test(source), "Devtools must not be packaged.");
    if (profile === "production") {
      assert.ok(!source.includes("wss://3.39.21.210.sslip.io/ws"), "QA endpoint found in production artifact.");
      assert.ok(!/wss:\/\/prod\.(?:3\.39\.21\.210|13\.124\.169\.109)\.sslip\.io\/ws/.test(source), "Retired AWS endpoint found in production artifact; rebuild for OCI.");
    }
  }
  return {
    appVersion: buildMetadata.appVersion,
    sdkVersion: reader.metadata.sdkVersion,
    profile,
    deploymentId: reader.deploymentId,
    entries: reader.listEntries().length,
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [path, profile] = process.argv.slice(2);
  assert.ok(path && profile, "Usage: node validate-ait-artifact.mjs <artifact.ait> <production|qa>");
  console.log(JSON.stringify(await validateArtifact(path, profile), null, 2));
}
