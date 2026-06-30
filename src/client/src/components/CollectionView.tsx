import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  getTitleConditionLabel,
  isEnabledTitle,
  toLocalTitleIds,
  type Title,
  type TitleCategory,
} from "../game/titleCatalog";
import { readUnlockedTitleIds, writeUnlockedTitleIds } from "../game/clientStateStore";
import type { SoundEffectName } from "../sound/soundEffects";

interface CollectionViewProps {
  onClose: () => void;
  equippedTitle: string;
  onEquip: (titleName: string, titleId: string) => void;
  unlockedAchievementIds?: string[];
  playSound?: (effect: SoundEffectName) => void;
}

export function CollectionView({
  onClose,
  equippedTitle,
  onEquip,
  unlockedAchievementIds,
  playSound,
}: CollectionViewProps) {
  const [titles, setTitles] = useState<Title[]>([]);
  const [fallbackUnlockedIds, setFallbackUnlockedIds] = useState<string[]>([]);
  const [filter, setFilter] = useState<"all" | TitleCategory>("all");

  useEffect(() => {
    fetch("/data/titles.json")
      .then((res) => res.json())
      .then((data: Title[]) => {
        setTitles(data.filter(isEnabledTitle));
      })
      .catch((err) => console.error("Failed to load titles for collection view:", err));

    const unlockedTitleIds = readUnlockedTitleIds();
    setFallbackUnlockedIds(unlockedTitleIds);
    writeUnlockedTitleIds(unlockedTitleIds);
  }, []);

  const unlockedIds = useMemo(() => {
    if (unlockedAchievementIds !== undefined) {
      return toLocalTitleIds(titles, unlockedAchievementIds);
    }

    return fallbackUnlockedIds;
  }, [fallbackUnlockedIds, titles, unlockedAchievementIds]);

  const filteredTitles = titles.filter((t) => filter === "all" || t.category === filter);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-40 flex flex-col bg-[#090a10]/95 backdrop-blur-lg text-white"
    >
      {/* Header */}
      <header className="flex items-center justify-between px-5 pb-3 pt-[max(1rem,env(safe-area-inset-top))] border-b border-white/5 z-10">
        <div>
          <p className="text-[10px] font-extrabold tracking-widest text-[#858594] uppercase">Title Collection</p>
          <h2 className="text-2xl font-black text-white">칭호 도감</h2>
        </div>
        <button
          onClick={onClose}
          aria-label="도감 닫기"
          className="h-11 w-11 rounded-full bg-white/5 hover:bg-white/10 text-xl font-bold flex items-center justify-center transition-all cursor-pointer"
        >
          ×
        </button>
      </header>

      {/* Filter Tabs */}
      <div className="px-5 pt-4 pb-2 flex gap-1.5 overflow-x-auto no-scrollbar">
        {(["all", "Tier", "Mastery", "Achievement", "Meme"] as const).map((cat) => {
          const labels = { all: "전체", Tier: "티어", Mastery: "숙련", Achievement: "업적", Meme: "밈" };
          return (
            <button
              key={cat}
              onClick={() => {
                playSound?.("tap");
                setFilter(cat);
              }}
              className={`min-h-11 px-4 py-2 text-xs font-extrabold rounded-full transition-all border cursor-pointer ${
                filter === cat
                  ? "bg-white text-black border-white shadow-md font-black"
                  : "bg-white/5 text-[#858594] border-white/5 hover:bg-white/10"
              }`}
            >
              {labels[cat]}
            </button>
          );
        })}
      </div>

      {/* Total Progress */}
      <div className="px-5 py-2">
        <div className="bg-white/[0.02] border border-white/5 rounded-2xl p-4 flex justify-between items-center">
          <div>
            <p className="text-xs text-[#858594] font-bold">수집 진행도</p>
            <p className="text-xl font-black mt-1">
              {unlockedIds.filter(id => titles.some(t => t.titleId === id)).length} <span className="text-sm text-slate-500 font-semibold">/ {titles.length}개 해금</span>
            </p>
          </div>
          <div className="w-24 bg-white/5 h-2 rounded-full overflow-hidden border border-white/5">
            <div
              className="bg-gradient-to-r from-cyan-400 to-[#3a82f6] h-full rounded-full"
              style={{
                width: `${titles.length ? (unlockedIds.filter(id => titles.some(t => t.titleId === id)).length / titles.length) * 100 : 0}%`,
              }}
            />
          </div>
        </div>
      </div>

      {/* Title Grid List */}
      <div className="flex-1 overflow-y-auto px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-2">
        <div className="grid grid-cols-2 gap-3">
          <AnimatePresence mode="popLayout">
            {filteredTitles.map((title) => {
              const isUnlocked = unlockedIds.includes(title.titleId);
              const isEquipped = equippedTitle === title.titleName;

              return (
                <motion.button
                  key={title.titleId}
                  layout
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  disabled={!isUnlocked}
                  onClick={() => isUnlocked && onEquip(title.titleName, title.titleId)}
                  className={`relative flex min-h-[11.25rem] flex-col gap-2 overflow-hidden rounded-2xl border p-3.5 text-left transition-all ${
                    isEquipped
                      ? "bg-white/[0.04] border-2 shadow-lg"
                      : isUnlocked
                      ? "bg-white/[0.02] border-white/10 cursor-pointer hover:bg-white/[0.05]"
                      : "bg-[#090a10] border-white/5 opacity-40 pointer-events-none"
                  }`}
                  style={{
                    borderColor: isEquipped
                      ? title.badgeColor
                      : isUnlocked
                      ? `${title.badgeColor}25`
                      : "rgba(255,255,255,0.05)",
                    boxShadow: isEquipped
                      ? `0 0 15px ${title.badgeColor}20, inset 0 0 10px ${title.badgeColor}08`
                      : undefined,
                  }}
                >
                  {/* Subtle Background Radial Glow for unlocked titles */}
                  {isUnlocked && (
                    <div
                      className="absolute -right-6 -bottom-6 w-16 h-16 rounded-full filter blur-[20px] opacity-15 pointer-events-none"
                      style={{ backgroundColor: title.badgeColor }}
                    />
                  )}

                  {/* Top line: category and lock status */}
                  <div className="flex w-full items-center justify-between gap-2">
                    <span
                      className="shrink-0 rounded-md border px-2 py-0.5 text-[8px] font-black uppercase"
                      style={{
                        color: isUnlocked ? title.badgeColor : "#858594",
                        borderColor: isUnlocked ? `${title.badgeColor}30` : "rgba(255,255,255,0.08)",
                        backgroundColor: isUnlocked ? `${title.badgeColor}08` : "rgba(255,255,255,0.03)",
                      }}
                    >
                      {title.category}
                    </span>

                    {!isUnlocked ? (
                      <span className="text-[10px]">🔒</span>
                    ) : isEquipped ? (
                      <span
                        className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[9px] font-black text-black"
                        style={{ color: "#000" }}
                      >
                        EQUIPPED
                      </span>
                    ) : null}
                  </div>

                  {/* Middle: Title Name */}
                  <div className="min-h-0 flex-1 py-1">
                    <h3
                      className={`truncate text-base font-black leading-tight tracking-normal ${
                        isUnlocked ? "text-white" : "text-slate-500"
                      }`}
                      style={{ color: isUnlocked ? title.badgeColor : undefined }}
                    >
                      {title.titleName}
                    </h3>
                    <p className="mt-1 line-clamp-2 text-[10px] leading-snug text-slate-400">
                      {isUnlocked ? title.description : "잠겨 있는 칭호입니다."}
                    </p>
                  </div>

                  {/* Bottom: Criteria description */}
                  <div
                    className="flex min-h-6 w-full items-center justify-center overflow-hidden rounded-md border px-1.5 text-center text-[8px] font-bold leading-none"
                    style={{
                      color: isUnlocked ? title.badgeColor : "#52525b",
                      borderColor: isUnlocked ? `${title.badgeColor}15` : "rgba(255,255,255,0.03)",
                      backgroundColor: isUnlocked ? `${title.badgeColor}05` : "rgba(255,255,255,0.01)",
                    }}
                  >
                    <span className="truncate">{getTitleConditionLabel(title)}</span>
                  </div>
                </motion.button>
              );
            })}
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
}
