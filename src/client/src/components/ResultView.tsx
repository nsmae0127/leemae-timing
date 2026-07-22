import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import type { RoundResultPayload, TimingTier } from "../protocol";
import {
  findBestUnlockedTitle,
  getTitleConditionLabel,
  isEnabledTitle,
  type Title,
} from "../game/titleCatalog";
import { addUnlockedTitleId } from "../game/clientStateStore";
import type { SoundEffectName } from "../sound/soundEffects";

interface ResultViewProps {
  result: RoundResultPayload;
  gameMode: "ranking" | "story";
  retryPending?: boolean;
  selectedStageDetails?: {
    stageId: number;
    stageName: string;
    toleranceStar1Ms: number;
    toleranceStar2Ms: number;
    toleranceStar3Ms: number;
  };
  onRetry: () => void;
  onNextStage?: () => void;
  rankingTicketRewardActions?: ReactNode;
  catalogTitles: Title[];
  equipTitle?: (titleName: string, titleId: string) => void;
  playSound?: (effect: SoundEffectName) => void;
}

const TIER_PRESENTATION: Record<TimingTier, string> = {
  timeMaster: "🏆 타임 마스터",
  gold: "🥇 골드",
  silver: "🥈 실버",
  bronze: "🥉 브론즈",
  participant: "🎯 참가 기록",
  unranked: "— 순위 없음",
};

// ResultView is temporarily unmounted while the ranking panel is open. Keep the
// acknowledgement outside the component so the same server-confirmed unlock is
// not announced again when the user returns to the result screen.
const acknowledgedTitleUnlocks = new Set<string>();

export function ResultView({
  result,
  gameMode,
  retryPending = false,
  selectedStageDetails,
  onRetry,
  onNextStage,
  rankingTicketRewardActions,
  catalogTitles,
  equipTitle,
  playSound,
}: ResultViewProps) {
  const signedErrorMs = result.elapsedMs - result.targetDurationMs;
  const scoreMs = result.scoreMs;

  const [unlockedTitle, setUnlockedTitle] = useState<Title | null>(null);
  const [isFlipped, setIsFlipped] = useState(false);
  const [isEquipped, setIsEquipped] = useState(false);
  const [showCardPopup, setShowCardPopup] = useState(false);
  const playSoundRef = useRef(playSound);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const titleUnlockKeyRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    playSoundRef.current = playSound;
  }, [playSound]);

  const closeTitlePopup = useCallback(() => {
    if (titleUnlockKeyRef.current) {
      acknowledgedTitleUnlocks.add(titleUnlockKeyRef.current);
    }
    playSoundRef.current?.("tap");
    setShowCardPopup(false);
    setIsFlipped(false);
  }, []);

  useEffect(() => {
    if (!showCardPopup) return;

    const appRoot = document.getElementById("root");
    const rootWasInert = appRoot?.hasAttribute("inert") ?? false;
    const previousBodyOverflow = document.body.style.overflow;
    appRoot?.setAttribute("inert", "");
    document.body.style.overflow = "hidden";

    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusTimer = window.setTimeout(() => closeButtonRef.current?.focus(), 0);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeTitlePopup();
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
      if (!rootWasInert) appRoot?.removeAttribute("inert");
      document.body.style.overflow = previousBodyOverflow;
      previouslyFocused?.focus();
    };
  }, [closeTitlePopup, showCardPopup]);

  // 1. Calculate stars
  const starCount = useMemo(() => {
    if (gameMode === "story" && selectedStageDetails) {
      if (typeof result.stageStars === "number") {
        return Math.min(3, Math.max(0, result.stageStars));
      }
      if (scoreMs <= selectedStageDetails.toleranceStar3Ms) return 3;
      if (scoreMs <= selectedStageDetails.toleranceStar2Ms) return 2;
      if (scoreMs <= selectedStageDetails.toleranceStar1Ms) return 1;
      return 0;
    } else {
      // Daily ranking star boundaries
      if (scoreMs <= 50) return 3;
      if (scoreMs <= 150) return 2;
      if (scoreMs <= 250) return 1;
      return 0;
    }
  }, [scoreMs, gameMode, result.stageStars, selectedStageDetails]);

  useEffect(() => {
    const timerId = window.setTimeout(() => {
      if (starCount >= 3 || result.tier === "timeMaster" || result.tier === "gold") {
        playSoundRef.current?.("resultPerfect");
      } else if (starCount >= 1 || result.tier === "silver") {
        playSoundRef.current?.("resultGood");
      } else {
        playSoundRef.current?.("resultMiss");
      }
    }, 120);

    return () => window.clearTimeout(timerId);
  }, [result.roundId, result.tier, starCount]);

  // 2. Use the app-level catalog and show only server-confirmed new unlocks.
  useEffect(() => {
    let isMounted = true;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const newAchievementIds = result.newAchievements?.map(achievement => achievement.id) ?? [];
    const targetTitle = findBestUnlockedTitle(
      catalogTitles.filter(isEnabledTitle),
      newAchievementIds,
    );
    if (targetTitle) {
      const unlockKey = `${result.roundId}:${targetTitle.titleId}`;
      titleUnlockKeyRef.current = unlockKey;
      setUnlockedTitle(targetTitle);
      if (!acknowledgedTitleUnlocks.has(unlockKey)) {
        timerId = setTimeout(() => {
          if (isMounted) {
            playSoundRef.current?.("titleUnlock");
            setShowCardPopup(true);
          }
        }, 1800);
      }

      addUnlockedTitleId(targetTitle.titleId);
    }

    return () => {
      isMounted = false;
      if (timerId) clearTimeout(timerId);
    };
  }, [catalogTitles, result]);

  // 3. Determine if title is Gold tier or above
  const isGoldOrAbove = useMemo(() => {
    if (!unlockedTitle) return false;
    return ["전설", "영웅", "희귀"].includes(unlockedTitle.rarity) ||
      unlockedTitle.category === "Tier" ||
      unlockedTitle.category === "Mastery";
  }, [unlockedTitle]);

  // 4. Trigger cross-fire confetti on flip
  useEffect(() => {
    if (isFlipped && isGoldOrAbove && unlockedTitle) {
      const colors = [unlockedTitle.badgeColor, "#ffffff", "#ff8ad8", "#ffd166"];
      let disposed = false;
      let secondFireTimer: number | undefined;

      void import("canvas-confetti").then(({ default: confetti }) => {
        if (disposed) return;

        const fire = (x: number, angle: number) => {
          confetti({
            particleCount: 55,
            angle,
            spread: 60,
            startVelocity: 45,
            origin: { x, y: 0.65 },
            colors,
            disableForReducedMotion: true,
          });
        };

        fire(0, 55);
        secondFireTimer = window.setTimeout(() => fire(1, 125), 180);
      });

      return () => {
        disposed = true;
        window.clearTimeout(secondFireTimer);
      };
    }
  }, [isFlipped, isGoldOrAbove, unlockedTitle]);

  const handleEquip = () => {
    if (unlockedTitle && equipTitle) {
      if (titleUnlockKeyRef.current) {
        acknowledgedTitleUnlocks.add(titleUnlockKeyRef.current);
      }
      playSoundRef.current?.("equip");
      equipTitle(unlockedTitle.titleName, unlockedTitle.titleId);
      setIsEquipped(true);
      setTimeout(() => {
        setShowCardPopup(false);
        setIsFlipped(false);
        setIsEquipped(false);
      }, 1000);
    }
  };

  const handleRetry = () => {
    if (retryPending) return;
    playSoundRef.current?.("navigate");
    onRetry();
  };

  const handleNextStage = () => {
    if (retryPending) return;
    playSoundRef.current?.("navigate");
    onNextStage?.();
  };

  return (
    <>
      <div
        className="result-scroll flex min-h-0 flex-1 flex-col justify-between overflow-y-auto overscroll-contain py-5 h-full w-full"
        aria-busy={retryPending}
      >
        {/* Top visual scoreboard */}
        <div className="text-center flex-1 flex flex-col justify-center items-center select-none pt-4">
          {/* Stars animation */}
          <div className="result-stars flex gap-2 mb-6 justify-center h-10 items-center">
            {Array.from({ length: 3 }).map((_, idx) => (
              <motion.span
                key={idx}
                initial={{ scale: 0, rotate: -30 }}
                animate={
                  idx < starCount
                    ? { scale: [0, 1.3, 1], rotate: 0 }
                    : { scale: 1, opacity: 0.15 }
                }
                transition={{
                  type: "spring",
                  stiffness: 300,
                  damping: 15,
                  delay: idx * 0.15,
                }}
                className={`text-3xl ${idx < starCount ? "text-amber-400 drop-shadow-[0_0_12px_rgba(251,191,36,0.6)]" : "text-slate-600"}`}
              >
                ★
              </motion.span>
            ))}
          </div>

          {/* Stopwatch display */}
          <div className="clay-stopwatch-outer">
            <div className="stopwatch-crown" />
            <div className="stopwatch-neck" />
            <div className="stopwatch-ear-left" />
            <div className="stopwatch-ear-right" />
            <div className="clay-stopwatch-body shadow-2xl">
              <div className="stopwatch-face">
                <div className="eye left-eye"><div className="pupil" /></div>
                <div className="mouth" />
                <div className="eye right-eye"><div className="pupil" /></div>
              </div>
              <div className="stopwatch-lcd result-stopwatch-lcd">
                <span className="text-[11px] font-black tracking-[0.1em] text-sky-200 uppercase mb-1">
                  {gameMode === "story" ? "스테이지 결과" : "랭킹전 결과"}
                </span>
                
                <h1 className="lcd-digits result-lcd-digits whitespace-nowrap font-black leading-none tracking-normal text-white timer-glow shadow-cyan-500/10" style={{ fontVariantNumeric: "tabular-nums" }}>
                  <span className="whitespace-nowrap" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {signedErrorMs >= 0 ? "+" : "−"}{Math.abs(signedErrorMs / 1000).toFixed(3)}
                    <span className="ml-0.5 text-base font-black text-white/90">초</span>
                  </span>
                </h1>
                
                <span className="text-[11px] font-bold tracking-[0.1em] mt-1.5 text-[#ff8fa5] uppercase">
                  {result.isPerfect ? "완벽한 감각!" : "판독 완료"}
                </span>
              </div>
            </div>
          </div>

          {/* Stats grid */}
          <div className="result-stats mx-auto mt-6 grid max-w-xs grid-cols-2 gap-3 text-left text-sm w-full">
            <div className="clay-card-dark p-4 flex flex-col items-center text-center">
              <p className="mb-1 text-[11px] font-bold text-[#858594] uppercase tracking-widest">내 기록</p>
              <p className="font-mono text-lg font-extrabold tabular-nums text-white" style={{ fontVariantNumeric: "tabular-nums" }}>
                {(result.elapsedMs / 1000).toFixed(3)}초
              </p>
            </div>
            <div className="clay-card-dark p-4 flex flex-col items-center text-center">
              <p className="mb-1 text-[11px] font-bold text-[#858594] uppercase tracking-widest">판정 등급</p>
              <p className="text-sm font-extrabold text-white tracking-wide">
                {TIER_PRESENTATION[result.tier]}
              </p>
            </div>
          </div>

          {gameMode === "ranking" && (
            <div
              className="mx-auto mt-3 flex w-full max-w-xs items-center justify-between rounded-2xl border border-white/8 bg-white/[0.025] px-4 py-3 text-left"
              role="status"
            >
              <div>
                <p className="text-xs font-extrabold text-white">
                  {result.isPersonalBest ? "🎉 개인 최고 기록" : result.leaderboardRecorded ? "랭킹 기록 반영 완료" : "참가 기록"}
                </p>
                <p className="mt-1 text-xs text-[#a4a4af]">
                  {result.leaderboardRecorded ? "서버 검증을 통과한 기록입니다." : "이번 기록은 순위표에 반영되지 않았습니다."}
                </p>
                {result.leaderboardRecorded && (
                  <p className={`mt-1 text-xs font-extrabold ${
                    (result.leaderboardRankDelta ?? 0) > 0
                      ? "text-emerald-300"
                      : (result.leaderboardRankDelta ?? 0) < 0
                      ? "text-rose-300"
                      : "text-slate-400"
                  }`}>
                    {typeof result.leaderboardRankDelta === "number" && result.leaderboardRankDelta > 0
                      ? `▲ ${result.leaderboardRankDelta}위 상승`
                      : typeof result.leaderboardRankDelta === "number" && result.leaderboardRankDelta < 0
                      ? `▼ ${Math.abs(result.leaderboardRankDelta)}위 하락`
                      : result.previousLeaderboardRank == null && result.leaderboardRank != null
                      ? "첫 랭킹 진입"
                      : "순위 유지"}
                  </p>
                )}
              </div>
              <span className="shrink-0 pl-3 text-lg font-black text-cyan-300">
                {typeof result.leaderboardRank === "number" ? `#${result.leaderboardRank}` : "—"}
              </span>
            </div>
          )}

          {result.starMilestoneTicketGranted && (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ delay: 0.45, type: "spring", stiffness: 260, damping: 20 }}
              className="clay-card-dark mx-auto mt-3 flex w-full max-w-xs items-center justify-between px-4 py-3"
            >
              <div className="text-left">
                <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
                  별 {result.starMilestoneThreshold ?? ""}개 보상
                </p>
                <p className="text-sm font-extrabold text-white">추가 플레이 +1</p>
                <p className="mt-0.5 text-[11px] font-semibold text-emerald-300">일일 랭킹 반영</p>
              </div>
              <div className="text-right">
                <p className="text-2xl">🎟️</p>
                {typeof result.remainingTickets === "number" && (
                  <p className="text-[11px] font-bold text-[#858594]">보유 {result.remainingTickets}장</p>
                )}
              </div>
            </motion.div>
          )}


        </div>

        {/* Footer controls */}
        <div className="mt-auto w-full">
          {retryPending ? (
            gameMode === "story" && starCount >= 1 && onNextStage ? (
              <div className="grid w-full grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled
                  aria-busy="true"
                  className="clay-button-coral !text-sm flex cursor-wait items-center justify-center gap-2"
                >
                  <span
                    className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/25 border-t-white"
                    aria-hidden="true"
                  />
                  <span role="status" aria-live="polite">재도전 준비 중…</span>
                </button>
                <button
                  type="button"
                  disabled
                  className="clay-button-blue !text-base flex items-center justify-center"
                >
                  다음 단계
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled
                aria-busy="true"
                className="clay-button-coral flex cursor-wait items-center justify-center gap-2"
              >
                <span
                  className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-white/25 border-t-white"
                  aria-hidden="true"
                />
                <span role="status" aria-live="polite">재도전 준비 중…</span>
              </button>
            )
          ) : gameMode === "ranking" && rankingTicketRewardActions ? (
            rankingTicketRewardActions
          ) : gameMode === "story" && starCount >= 1 && onNextStage ? (
            <div className="grid grid-cols-2 gap-3 w-full">
              <motion.button
                whileTap={{ scale: 0.95 }}
                onClick={handleRetry}
                className="clay-button-coral cursor-pointer !text-base flex items-center justify-center"
              >
                다시 도전
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onClick={handleNextStage}
                className="clay-button-blue cursor-pointer !text-base flex items-center justify-center"
              >
                다음 단계
              </motion.button>
            </div>
          ) : (
            <motion.button
              whileTap={{ scale: 0.95 }}
              onClick={handleRetry}
              className="clay-button-coral cursor-pointer"
            >
              다시 도전
            </motion.button>
          )}
        </div>
      </div>

      {/* 3D Card Flip Overlay popup */}
      {typeof document !== "undefined" && createPortal(
        <AnimatePresence>
          {showCardPopup && unlockedTitle && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="title-unlock-heading"
            aria-describedby="title-unlock-description"
            className="title-unlock-dialog ait-native-overlay fixed inset-0 z-[100] flex min-h-dvh flex-col items-center overflow-y-auto overscroll-contain bg-black/90 px-5 backdrop-blur-md select-none"
          >
            <button
              ref={closeButtonRef}
              type="button"
              onClick={closeTitlePopup}
              aria-label="칭호 해금 창 닫기"
              className="sticky top-0 z-20 ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-slate-900/90 text-xl font-bold text-white shadow-lg transition hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
            >
              ×
            </button>

            {/* Ambient Background Glow matching the unlocked title badge color */}
            <div
              className="absolute w-64 h-64 rounded-full filter blur-[90px] opacity-25 pointer-events-none"
              style={{ backgroundColor: unlockedTitle.badgeColor }}
            />

            <h2 id="title-unlock-heading" className="mt-1 text-center text-2xl font-black mb-1 bg-gradient-to-r from-white to-slate-400 bg-clip-text text-transparent">
              ✨ 새로운 칭호 해금!
            </h2>
            <p id="title-unlock-description" className="mb-5 text-center text-xs font-medium text-slate-300">
              {!isFlipped ? "카드를 탭하여 해금된 칭호를 확인하세요" : "획득한 칭호 정보"}
            </p>

            {/* 3D Card Container (Elastic entry: stiffness: 400, damping: 15) */}
            <motion.button
              type="button"
              initial={{ y: "100%", opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: "100%", opacity: 0 }}
              transition={{ type: "spring", stiffness: 400, damping: 15 }}
              aria-label={isFlipped ? `해금된 칭호 ${unlockedTitle.titleName}` : "칭호 카드를 뒤집어 확인하기"}
              className="card-container shrink-0 cursor-pointer rounded-[2rem] border-0 bg-transparent p-0 text-inherit focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300"
              onClick={() => {
                if (!isFlipped) {
                  playSoundRef.current?.("cardFlip");
                  setIsFlipped(true);
                }
              }}
            >
              <motion.div
                className="card-inner"
                animate={{ rotateY: isFlipped ? 180 : 0 }}
                transition={{ type: "spring", stiffness: 140, damping: 18 }}
              >
                {/* CARD BACK */}
                <div className="card-face card-back justify-between">
                  <div className="flex flex-col items-center justify-center flex-1 w-full gap-4">
                    {/* Glowing clock dial ornament */}
                    <div className="relative w-20 h-20 rounded-full border-4 border-[#3a82f6]/40 flex items-center justify-center shadow-[0_0_20px_rgba(58,130,246,0.3)] animate-pulse">
                      <span className="text-2xl">⏱️</span>
                      <div className="absolute inset-0 rounded-full border-t-4 border-cyan-400 animate-spin" style={{ animationDuration: "2.8s" }} />
                    </div>
                    <span className="text-[11px] font-bold text-cyan-400 uppercase tracking-widest">TIMING MASTER</span>
                  </div>

                  <div className="text-center w-full pb-4">
                    <p className="text-sm font-extrabold text-white animate-bounce">
                      TAP TO FLIP
                    </p>
                    <p className="text-xs text-slate-400 mt-1 font-semibold">
                      터치하여 카드 뒤집기
                    </p>
                  </div>
                </div>

                {/* CARD FRONT */}
                <div
                  className="card-face card-front justify-between"
                  style={{
                    borderColor: unlockedTitle.badgeColor + "40",
                    boxShadow: `0 15px 35px rgba(0, 0, 0, 0.5), 0 0 25px ${unlockedTitle.badgeColor}15, inset 0 2px 2px rgba(255, 255, 255, 0.1)`,
                  }}
                >
                  <div className="w-full flex justify-between items-center border-b border-white/5 pb-2">
                    <span
                      className="text-[11px] font-black uppercase px-2 py-0.5 rounded-full border"
                      style={{
                        color: unlockedTitle.badgeColor,
                        borderColor: unlockedTitle.badgeColor + "30",
                        backgroundColor: unlockedTitle.badgeColor + "10",
                      }}
                    >
                      {unlockedTitle.category}
                    </span>
                    <span className="text-base">
                      {unlockedTitle.category === "Tier" ? "🏆" : unlockedTitle.category === "Mastery" ? "💎" : unlockedTitle.category === "Achievement" ? "🎖️" : "🕊️"}
                    </span>
                  </div>

                  <div className="flex-1 flex flex-col justify-center items-center text-center my-4 w-full">
                    {/* Glowing badge circle */}
                    <div
                      className="w-14 h-14 rounded-full flex items-center justify-center mb-4 border-2 shadow-inner"
                      style={{
                        borderColor: unlockedTitle.badgeColor + "60",
                        backgroundColor: unlockedTitle.badgeColor + "10",
                        boxShadow: `0 0 15px ${unlockedTitle.badgeColor}20`,
                      }}
                    >
                      <span className="text-xl" style={{ textShadow: `0 0 10px ${unlockedTitle.badgeColor}` }}>
                        ✨
                      </span>
                    </div>

                    <h3
                      className="text-xl font-black mb-3 tracking-tight text-center"
                      style={{ color: unlockedTitle.badgeColor }}
                    >
                      {unlockedTitle.titleName}
                    </h3>

                    <p className="text-xs text-[#a4a4af] leading-relaxed max-w-[190px]">
                      {unlockedTitle.description}
                    </p>
                  </div>

                  <div
                    className="w-full text-center py-2.5 rounded-xl border text-xs font-bold tracking-wide"
                    style={{
                      color: unlockedTitle.badgeColor,
                      borderColor: unlockedTitle.badgeColor + "20",
                      backgroundColor: unlockedTitle.badgeColor + "08",
                    }}
                  >
                    {getTitleConditionLabel(unlockedTitle)}
                  </div>
                </div>
              </motion.div>
            </motion.button>

            {/* Action buttons (revealed after flip) */}
            <div className="title-card-actions min-h-16 mt-5 w-full max-w-[17rem]">
              <AnimatePresence>
                {isFlipped && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 10 }}
                    className="flex gap-2.5"
                  >
                    <button
                      onClick={handleEquip}
                      disabled={isEquipped}
                      className="flex-1 h-11 bg-gradient-to-r from-[#4f8bf9] to-[#2563eb] border-2 border-[#7cb3ff] text-white font-extrabold rounded-xl text-xs shadow-lg shadow-blue-500/20 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {isEquipped ? (
                        <>
                          <span>✔️</span> 장착 완료!
                        </>
                      ) : (
                        <>
                          <span>🎖️</span> 바로 장착하기
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => {
                        closeTitlePopup();
                      }}
                      className="px-4 h-11 bg-white/10 border border-white/10 text-slate-300 font-extrabold rounded-xl text-xs active:scale-95 transition-all cursor-pointer"
                    >
                      닫기
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
            <span className="sr-only" aria-live="polite">{isEquipped ? "칭호 장착 완료" : ""}</span>
          </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
