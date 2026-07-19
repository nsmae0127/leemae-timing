import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { isStoryStageLocked } from "../game/progressionRules";
import type { World } from "../game/useTimingGame";
import type { SoundEffectName } from "../sound/soundEffects";

interface StorySelectScreenProps {
  worlds: World[];
  stars: Record<number, number>;
  currentStageId: number;
  onSelectStage: (stageId: number) => void;
  playSound?: (effect: SoundEffectName) => void;
}

export function StorySelectScreen({
  worlds,
  stars,
  currentStageId,
  onSelectStage,
  playSound,
}: StorySelectScreenProps) {
  const clearedCount = useMemo(() => {
    let count = 0;
    for (const world of worlds) {
      count += world.stages.filter((stage) => (stars[stage.stageId] ?? 0) > 0).length;
    }
    return count;
  }, [worlds, stars]);

  const totalStageCount = useMemo(() => {
    return worlds.reduce((sum, world) => sum + world.stages.length, 0);
  }, [worlds]);

  const totalPossibleStars = totalStageCount * 3;

  const totalStars = useMemo(() => {
    return worlds.reduce((sum, world) => {
      return sum + world.stages.reduce((worldSum, stage) => worldSum + (stars[stage.stageId] ?? 0), 0);
    }, 0);
  }, [worlds, stars]);

  const stageProgressPercent = Math.min(100, totalStageCount > 0 ? (clearedCount / totalStageCount) * 100 : 0);

  const defaultWorldIndex = useMemo(() => {
    if (worlds.length === 0) return 0;
    const index = worlds.findIndex((world) =>
      world.stages.some((stage) => stage.stageId === currentStageId)
    );
    return index !== -1 ? index : 0;
  }, [worlds, currentStageId]);

  const [activeWorldIndex, setActiveWorldIndex] = useState(defaultWorldIndex);
  const [selectedStageId, setSelectedStageId] = useState(currentStageId);

  useEffect(() => {
    setActiveWorldIndex(defaultWorldIndex);
    setSelectedStageId(currentStageId);
  }, [defaultWorldIndex, currentStageId]);

  const selectedStageDetails = useMemo(() => {
    for (const world of worlds) {
      const match = world.stages.find((stage) => stage.stageId === selectedStageId);
      if (match) return match;
    }
    return worlds[0]?.stages[0] || null;
  }, [worlds, selectedStageId]);

  const isBoss = selectedStageDetails
    ? ["TotalDarkness", "ComplexGlitch"].includes(selectedStageDetails.gimmickType) ||
      selectedStageDetails.stageId % 5 === 0
    : false;
  const isSelectedStageLocked = selectedStageDetails
    ? isStoryStageLocked(selectedStageDetails.stageId, currentStageId)
    : false;

  return (
    <motion.div 
      className="flex min-h-0 flex-1 flex-col py-4 h-full" 
      initial={{ x: 50, opacity: 0 }} 
      animate={{ x: 0, opacity: 1 }} 
      exit={{ x: -50, opacity: 0 }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto pr-1 pb-4">
        <div className="mb-4">
          <h2 className="text-2xl font-black">스테이지</h2>
        </div>

        <div className="clay-card-dark p-4 border border-white/5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-slate-300">전체 월드 진행도</div>
                <div className="mt-1 text-xs font-bold text-amber-200/85">
                  별 10개마다 랭킹 티켓 +1
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-xs font-black text-amber-400">⭐ {totalStars} / {totalPossibleStars}</div>
              </div>
            </div>

            <div
              className="relative h-5 overflow-hidden rounded-full border border-white/5 bg-white/5"
              role="progressbar"
              aria-label="전체 스테이지 진행도"
              aria-valuemin={0}
              aria-valuemax={totalStageCount}
              aria-valuenow={clearedCount}
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-[#3a82f6] to-amber-300"
                style={{ width: `${stageProgressPercent}%` }}
              />
              <div className="absolute inset-0 flex items-center justify-center text-[11px] font-black text-white/90 drop-shadow-[0_1px_1px_rgba(0,0,0,0.8)]">
                {Math.round(stageProgressPercent)}%
              </div>
            </div>
          </div>

          {worlds.length > 1 && (
            <div className="flex items-center justify-between bg-black/40 px-3 py-2.5 rounded-2xl border border-white/5 shadow-inner">
              <button
                aria-label="이전 월드"
                onClick={() => {
                  playSound?.("tap");
                  setActiveWorldIndex((prev) => Math.max(0, prev - 1));
                }}
                disabled={activeWorldIndex === 0}
                className="h-11 w-11 rounded-full bg-white/5 border border-white/8 hover:bg-white/10 disabled:opacity-20 disabled:pointer-events-none flex items-center justify-center font-extrabold transition-all cursor-pointer text-sm"
              >
                ←
              </button>
              <div className="text-center select-none" aria-live="polite">
                <span className="text-[10px] font-black text-cyan-400 uppercase tracking-widest block leading-none">WORLD {activeWorldIndex + 1}</span>
                <h3 className="text-xs font-black text-white mt-1 leading-none">{worlds[activeWorldIndex]?.worldName}</h3>
              </div>
              <button
                aria-label="다음 월드"
                onClick={() => {
                  playSound?.("tap");
                  setActiveWorldIndex((prev) => Math.min(worlds.length - 1, prev + 1));
                }}
                disabled={activeWorldIndex === worlds.length - 1}
                className="h-11 w-11 rounded-full bg-white/5 border border-white/8 hover:bg-white/10 disabled:opacity-20 disabled:pointer-events-none flex items-center justify-center font-extrabold transition-all cursor-pointer text-sm"
              >
                →
              </button>
            </div>
          )}

          <div className="grid grid-cols-5 gap-2">
            {worlds[activeWorldIndex]?.stages.map((stage) => {
              const stageNum = stage.stageId - 100;
              const starCount = stars[stage.stageId] ?? 0;
              const isCleared = starCount > 0;
              const isCurrent = stage.stageId === currentStageId;
              const isSelected = stage.stageId === selectedStageId;
              const isLocked = isStoryStageLocked(stage.stageId, currentStageId);

              return (
                <button
                  key={stage.stageId}
                  aria-label={`${stageNum}단계 ${stage.stageName}${isLocked ? ", 잠김, 내용 보기" : `, 별 ${starCount}개`}`}
                  aria-pressed={isSelected}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => {
                    playSound?.("tap");
                    setSelectedStageId(stage.stageId);
                  }}
                  className={`relative aspect-square rounded-2xl flex flex-col items-center justify-center border text-xs font-black transition-all cursor-pointer ${
                    isSelected && isLocked
                      ? "bg-cyan-500/10 border-cyan-400/50 text-slate-200 shadow-[0_0_12px_rgba(34,211,238,0.16)]"
                      : isSelected
                      ? "bg-cyan-500/20 border-cyan-400 text-white font-black shadow-[0_0_12px_rgba(34,211,238,0.4)]"
                      : isCurrent
                      ? "bg-[#3a82f6]/10 border-[#3a82f6]/40 text-[#5ee7ff] hover:bg-white/5"
                      : isCleared
                      ? "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
                      : "bg-white/[0.025] border-white/10 text-slate-500 hover:border-white/20 hover:bg-white/[0.06] hover:text-slate-300"
                  }`}
                >
                  <span>{stageNum}</span>
                  {isCleared && (
                    <div className="flex gap-0.5 text-[9px] text-amber-400 absolute bottom-1 leading-none" aria-hidden="true">
                      {Array.from({ length: starCount }).map((_, i) => (
                        <span key={i}>★</span>
                      ))}
                    </div>
                  )}
                  {isLocked && (
                    <span className="text-[10px] absolute bottom-1 leading-none opacity-40" aria-hidden="true">🔒</span>
                  )}
                  {isCurrent && !isSelected && (
                    <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-sky-500"></span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {selectedStageDetails && (
          <div className={`mt-5 p-4 rounded-[2rem] border transition-all duration-300 ${
            isBoss 
              ? "bg-gradient-to-b from-red-950/20 via-black/40 to-black/60 border-red-500/30 shadow-lg shadow-red-500/5" 
              : "clay-card-dark border-white/5"
          }`}>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-black">
                {selectedStageDetails.stageId - 100}단계 {isBoss && "👹 BOSS"}
              </span>
              {isSelectedStageLocked && (
                <span className="rounded-full border border-slate-500/20 bg-slate-500/10 px-2 py-0.5 text-[10px] font-extrabold text-slate-300">
                  🔒 미리보기 · 잠김
                </span>
              )}
              {getGimmickBadge(selectedStageDetails.gimmickType)}
            </div>
            <h3 className="font-extrabold text-base text-white mt-1">{selectedStageDetails.stageName}</h3>
            <p className="text-xs text-[#a4a4af] mt-1.5 leading-relaxed min-h-[2.5rem]">{selectedStageDetails.guideText}</p>

            <div className="flex justify-between items-center mt-3 pt-2.5 border-t border-white/5">
              <div className="text-xs text-[#858594]">
                목표 시간: <span className="font-mono font-bold text-white">{(selectedStageDetails.targetDurationMs / 1000).toFixed(3)}초</span>
              </div>
              <div className="text-xs text-[#858594]">
                획득 별: <span className="text-amber-400">{(stars[selectedStageDetails.stageId] ?? 0)} / 3개</span>
              </div>
            </div>

            <motion.button
              whileTap={{ scale: 0.96 }}
              disabled={isSelectedStageLocked}
              onClick={() => {
                playSound?.("navigate");
                onSelectStage(selectedStageDetails.stageId);
              }}
              className={`mt-4 flex min-h-[3.25rem] w-full items-center justify-center rounded-2xl border text-sm font-bold shadow-md transition-all ${
                isSelectedStageLocked
                  ? "cursor-not-allowed border-white/8 bg-white/5 text-slate-400 shadow-none"
                  : isBoss
                  ? "bg-gradient-to-r from-red-600 to-rose-700 text-white border border-red-400 shadow-red-600/20" 
                  : "cursor-pointer bg-gradient-to-r from-cyan-600 to-blue-700 text-white border-cyan-400 shadow-cyan-600/20"
              }`}
            >
              {isSelectedStageLocked
                ? "🔒 이전 단계 완료 후 도전"
                : `🎮 ${selectedStageDetails.stageId - 100}단계 도전하기`}
            </motion.button>
          </div>
        )}
      </div>
    </motion.div>
  );
}

function getGimmickBadge(gimmick: string) {
  switch (gimmick) {
    case "Blind":
      return <span className="text-[11px] bg-red-500/20 text-red-300 border border-red-500/20 px-2 py-0.5 rounded font-extrabold">블라인드</span>;
    case "TotalDarkness":
      return <span className="text-[11px] bg-red-500/20 text-red-300 border border-red-500/20 px-2 py-0.5 rounded font-extrabold">완전 암전</span>;
    case "Shake":
      return <span className="text-[11px] bg-blue-500/20 text-blue-300 border border-blue-500/20 px-2 py-0.5 rounded font-extrabold">흔들림</span>;
    case "BlurGlitch":
      return <span className="text-[11px] bg-yellow-500/20 text-yellow-300 border border-yellow-500/20 px-2 py-0.5 rounded font-extrabold">화면 블러</span>;
    case "GhostTrail":
      return <span className="text-[11px] bg-cyan-500/20 text-cyan-300 border border-cyan-500/20 px-2 py-0.5 rounded font-extrabold">잔상</span>;
    case "Pulse":
      return <span className="text-[11px] bg-purple-500/20 text-purple-300 border border-purple-500/20 px-2 py-0.5 rounded font-extrabold">맥동</span>;
    case "ComplexGlitch":
      return <span className="text-[11px] bg-rose-600/20 text-rose-300 border border-rose-500/20 px-2 py-0.5 rounded font-extrabold">복합 글리치</span>;
    default:
      return null;
  }
}
