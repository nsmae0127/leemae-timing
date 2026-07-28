import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  mapLocalTitleIdToServerAchievementId,
  type Title,
} from "../../src/client/src/game/titleCatalog";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const titles = JSON.parse(
  readFileSync(resolve(repositoryRoot, "src/client/public/data/titles.json"), "utf8"),
) as Title[];

describe("title catalog data", () => {
  it("keeps every title and server achievement ID unique and mapped", () => {
    expect(titles).toHaveLength(34);
    expect(new Set(titles.map(title => title.titleId)).size).toBe(titles.length);
    expect(new Set(titles.map(title => title.serverId)).size).toBe(titles.length);

    for (const title of titles) {
      expect(mapLocalTitleIdToServerAchievementId(title.titleId)).toBe(title.serverId);
    }
  });

  it("adds progressive world four titles without replacing the stage 130 title", () => {
    const byServerId = new Map(titles.map(title => [title.serverId, title]));

    expect(byServerId.get("grandmaster130")?.conditionValue).toBe(130);
    expect(byServerId.get("riftWitness131")?.conditionValue).toBe(131);
    expect(byServerId.get("frozenWorld135")?.conditionValue).toBe(135);
    expect(byServerId.get("riftMaster140")?.conditionValue).toBe(140);

    const perfectTitle = byServerId.get("riftPerfect140");
    expect(perfectTitle?.conditionType).toBe("StageStars");
    expect(perfectTitle?.conditionValue).toBe(140);
    expect(perfectTitle?.conditionCount).toBe(3);

    expect(
      titles.filter(title => title.isNew).map(title => title.serverId).sort(),
    ).toEqual([
      "frozenWorld135",
      "riftMaster140",
      "riftPerfect140",
      "riftWitness131",
    ]);
  });
});
