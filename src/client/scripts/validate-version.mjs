import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const clientRoot = fileURLToPath(new URL("../", import.meta.url));
const packageText = await readFile(new URL("../package.json", import.meta.url), "utf8");
const clientPackage = JSON.parse(packageText);
const semanticVersionPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

if (!semanticVersionPattern.test(clientPackage.version)) {
  throw new Error(`package.json contains an invalid semantic version: ${clientPackage.version}`);
}

let manifest;
try {
  const [manifestText, buildPropsText] = await Promise.all([
    readFile(new URL("../../../version.json", import.meta.url), "utf8"),
    readFile(new URL("../../../Directory.Build.props", import.meta.url), "utf8"),
  ]);
  manifest = JSON.parse(manifestText);

  if (!semanticVersionPattern.test(manifest.version)) {
    throw new Error(`version.json contains an invalid semantic version: ${manifest.version}`);
  }

  if (clientPackage.version !== manifest.version) {
    throw new Error(
      `Client version ${clientPackage.version} does not match version.json ${manifest.version}.`,
    );
  }

  const dotnetVersion = buildPropsText.match(/<Version>([^<]+)<\/Version>/)?.[1];
  if (dotnetVersion !== manifest.version) {
    throw new Error(
      `.NET version ${dotnetVersion ?? "(missing)"} does not match version.json ${manifest.version}.`,
    );
  }

  if (manifest.channel === "qa" && !manifest.version.includes("-qa.")) {
    throw new Error("QA versions must use a -qa.N prerelease suffix.");
  }
} catch (error) {
  if ((error instanceof Error && "code" in error && error.code === "ENOENT")) {
    manifest = undefined;
  } else {
    throw error;
  }
}

console.log(`version=${clientPackage.version}`);
console.log(`client=${clientRoot}`);
console.log(`repositoryVersionCheck=${manifest ? "complete" : "not-in-client-deployment-context"}`);
