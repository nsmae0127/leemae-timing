import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { messageTypes } from "../../src/client/src/protocol";

describe("client/server protocol parity", () => {
  it("mirrors every C# WebSocket message type in TypeScript", () => {
    const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    const contracts = readFileSync(
      resolve(repositoryRoot, "src/server/Timing.Contracts/ProtocolContracts.cs"),
      "utf8",
    );
    const csharpMessageTypeBlock = contracts.match(
      /public static class MessageTypes\s*\{(?<body>[\s\S]*?)\n    \}/,
    )?.groups?.body;
    expect(csharpMessageTypeBlock).toBeDefined();

    const serverTypes = [...csharpMessageTypeBlock!.matchAll(/=\s*"([^"]+)";/g)]
      .map(match => match[1])
      .sort();
    const clientTypes = Object.values(messageTypes).sort();

    expect(clientTypes).toEqual(serverTypes);
  });
});
