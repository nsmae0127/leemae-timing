import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { createFallbackWorlds } from "./fallbackData";
import { resolveSelectedStage } from "./progressionRules";
import type { World } from "./stageTypes";

export function useStageCatalog(
  selectedStageId: number,
  setSelectedStageId: Dispatch<SetStateAction<number>>,
) {
  const [worlds, setWorlds] = useState<World[]>([]);

  useEffect(() => {
    let disposed = false;

    fetch("/data/stages.json")
      .then(res => res.json())
      .then(data => {
        if (disposed) return;

        if (data.worlds) {
          setWorlds(data.worlds);
          if (data.worlds[0]?.stages[0]?.stageId) {
            setSelectedStageId(data.worlds[0].stages[0].stageId);
          }
        }
      })
      .catch(err => {
        if (disposed) return;

        console.error("Failed to fetch stages.json, using fallbacks:", err);
        setWorlds(createFallbackWorlds());
        setSelectedStageId(101);
      });

    return () => {
      disposed = true;
    };
  }, [setSelectedStageId]);

  const selectedStageDetails = useMemo(
    () => resolveSelectedStage(worlds, selectedStageId),
    [worlds, selectedStageId],
  );

  return { worlds, selectedStageDetails };
}
