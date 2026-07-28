import { useEffect, useMemo, useRef, useState } from "react";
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
  titles: Title[];
  loadState: "loading" | "ready" | "error";
  unlockedAchievementIds?: string[];
  playSound?: (effect: SoundEffectName) => void;
}

export function CollectionView({
  onClose,
  equippedTitle,
  onEquip,
  titles: catalogTitles,
  loadState,
  unlockedAchievementIds,
  playSound,
}: CollectionViewProps) {
  const [fallbackUnlockedIds, setFallbackUnlockedIds] = useState<string[]>([]);
  const [filter, setFilter] = useState<"all" | TitleCategory>("all");
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const unlockedTitleIds = readUnlockedTitleIds();
    setFallbackUnlockedIds(unlockedTitleIds);
    writeUnlockedTitleIds(unlockedTitleIds);
  }, []);

  const titles = useMemo(
    () => catalogTitles.filter(isEnabledTitle),
    [catalogTitles],
  );

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocused?.focus();
    };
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
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="collection-heading"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="absolute inset-0 z-40 flex flex-col bg-[#090a10]/95 backdrop-blur-lg text-white"
    >
      {/* Header */}
      <header className="ait-native-header flex items-center justify-between px-5 pb-3 border-b border-white/5 z-10">
        <div>
          <p className="text-[10px] font-extrabold tracking-widest text-[#858594] uppercase">Title Collection</p>
          <h2 id="collection-heading" className="text-2xl font-black text-white">칭호 도감</h2>
        </div>
        <button
          ref={closeButtonRef}
          onClick={onClose}
          aria-label="도감 닫기"
          className="h-11 w-11 rounded-full bg-white/5 hover:bg-white/10 text-xl font-bold flex items-center justify-center transition-all cursor-pointer"
        >
          ×
        </button>
      </header>

      {/* Filter Tabs */}
      <div className="px-5 pt-4 pb-2 flex gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label="칭호 분류">
        {(["all", "Tier", "Mastery", "Achievement", "Meme"] as const).map((cat) => {
          const labels = { all: "전체", Tier: "티어", Mastery: "숙련", Achievement: "업적", Meme: "밈" };
          return (
            <button
              key={cat}
              role="tab"
              aria-selected={filter === cat}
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
          <div
            className="w-24 bg-white/5 h-2 rounded-full overflow-hidden border border-white/5"
            role="progressbar"
            aria-label="칭호 수집 진행도"
            aria-valuemin={0}
            aria-valuemax={titles.length}
            aria-valuenow={unlockedIds.filter(id => titles.some(t => t.titleId === id)).length}
          >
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
      <div className="ait-safe-bottom-lg flex-1 overflow-y-auto overscroll-contain px-5 pt-2">
        {loadState === "loading" && (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-center" role="status">
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-white/10 border-t-cyan-300" aria-hidden="true" />
            <p className="text-sm font-bold text-slate-300">칭호를 불러오는 중이에요</p>
          </div>
        )}
        {loadState === "error" && (
          <div className="flex min-h-48 flex-col items-center justify-center gap-2 rounded-2xl border border-white/8 bg-white/[0.02] px-5 text-center" role="alert">
            <span className="text-2xl" aria-hidden="true">📚</span>
            <p className="text-sm font-extrabold text-white">칭호 목록을 불러오지 못했어요</p>
            <p className="text-xs leading-relaxed text-slate-400">도감을 닫았다가 네트워크 연결 후 다시 열어 주세요.</p>
          </div>
        )}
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
                  aria-label={`${title.isNew ? "신규, " : ""}${title.titleName}, ${isUnlocked ? isEquipped ? "현재 장착 중" : "해금됨" : "잠김"}`}
                  aria-pressed={isUnlocked ? isEquipped : undefined}
                  onClick={() => isUnlocked && onEquip(title.titleName, title.titleId)}
                  className={`relative flex min-h-[11.25rem] flex-col gap-2 overflow-hidden rounded-2xl border p-3.5 text-left transition-all ${
                    isEquipped
                      ? "bg-white/[0.04] border-2 shadow-lg"
                      : isUnlocked
                      ? "bg-white/[0.02] border-white/10 cursor-pointer hover:bg-white/[0.05]"
                      : "bg-[#090a10] border-white/5 cursor-not-allowed"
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
                      className="shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-black uppercase"
                      style={{
                        color: isUnlocked ? title.badgeColor : "#858594",
                        borderColor: isUnlocked ? `${title.badgeColor}30` : "rgba(255,255,255,0.08)",
                        backgroundColor: isUnlocked ? `${title.badgeColor}08` : "rgba(255,255,255,0.03)",
                      }}
                    >
                      {title.category}
                    </span>

                    <div className="flex min-w-0 shrink-0 items-center justify-end gap-1">
                      {title.isNew && (
                        <span
                          aria-hidden="true"
                          className="shrink-0 rounded-full border border-emerald-100/70 bg-emerald-300 px-[5px] pb-0.5 pt-[3px] text-[9px] font-black leading-none tracking-[0.15px] text-slate-950 shadow-[inset_0_-1px_0_rgba(0,0,0,0.12)]"
                        >
                          NEW
                        </span>
                      )}
                      {!isUnlocked ? (
                        <span className="text-xs" aria-hidden="true">🔒</span>
                      ) : isEquipped ? (
                        <span
                          className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-black text-black"
                          style={{ color: "#000" }}
                        >
                          EQUIPPED
                        </span>
                      ) : null}
                    </div>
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
                    <p className="mt-1 line-clamp-2 text-xs leading-snug text-slate-400">
                      {isUnlocked ? title.description : "잠겨 있는 칭호입니다."}
                    </p>
                  </div>

                  {/* Bottom: Criteria description */}
                  <div
                    className="flex min-h-10 w-full items-center justify-center overflow-hidden rounded-md border px-1.5 py-1 text-center text-[11px] font-bold leading-tight"
                    style={{
                      color: isUnlocked ? title.badgeColor : "#52525b",
                      borderColor: isUnlocked ? `${title.badgeColor}15` : "rgba(255,255,255,0.03)",
                      backgroundColor: isUnlocked ? `${title.badgeColor}05` : "rgba(255,255,255,0.01)",
                    }}
                  >
                    <span className="line-clamp-2">{getTitleConditionLabel(title)}</span>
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
