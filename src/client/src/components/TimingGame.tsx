import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useTimingGame } from "../game/useTimingGame";
import { isRankingPromotionEntryPath } from "../routing";
import { HomeScreen } from "./HomeScreen";
import { StopwatchLCD } from "./StopwatchLCD";
import {
  RankingPromotionStartAction,
  shouldShowRankingPromotionInvitation,
} from "./RankingPromotion";
import { RankingTicketRewardActions } from "./RankingTicketRewardActions";
import { NextDailyChallengePreview } from "./NextDailyChallengePreview";
import { RankingHeader } from "./RankingHeader";
import {
  isStoryStageLocked,
  resolveNextUnlockedStoryStageId,
} from "../game/progressionRules";
import {
  formatCompactSeconds,
  formatDailyTargetDuration,
  formatStoryTargetDuration,
} from "../game/durationFormat";
import {
  RANKING_AD_TICKET_DAILY_LIMIT,
  RANKING_TICKET_TOAST_LABEL,
  SHARE_TICKET_DAILY_LIMIT,
} from "../game/ticketRules";
import { isRankingTicketRewardWindowOpen } from "../game/rankingTicketRewardActions";
import {
  getDailyGimmickBadgeClass,
  getGimmickDisplayName,
  getGimmickActiveLabel,
  getTimerAnimation,
  getTimerTransition,
  isBlindGimmick,
  isGlitchGimmick,
} from "./gimmickPresentation";
import {
  playSoundEffect,
  readSoundEnabled,
  unlockAudio,
  writeSoundEnabled,
  type SoundEffectName,
} from "../sound/soundEffects";

const ResultView = lazy(() => import("./ResultView").then(module => ({
  default: module.ResultView,
})));
const CollectionView = lazy(() => import("./CollectionView").then(module => ({
  default: module.CollectionView,
})));
const StorySelectScreen = lazy(() => import("./StorySelectScreen").then(module => ({
  default: module.StorySelectScreen,
})));
const RankingPointsSheet = lazy(() => import("./RankingPointsSheet").then(module => ({
  default: module.RankingPointsSheet,
})));

function DeferredViewFallback({ label }: { label: string }) {
  return (
    <div className="flex min-h-48 flex-1 flex-col items-center justify-center gap-3 text-center" role="status">
      <span className="h-9 w-9 animate-spin rounded-full border-2 border-white/10 border-t-cyan-300" aria-hidden="true" />
      <p className="text-sm font-bold text-slate-300">{label}</p>
    </div>
  );
}

function DeferredOverlayFallback({ label }: { label: string }) {
  return (
    <div className="ait-native-overlay absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-[#090a10]/95 text-center" role="status">
      <span className="h-9 w-9 animate-spin rounded-full border-2 border-white/10 border-t-cyan-300" aria-hidden="true" />
      <p className="text-sm font-bold text-slate-300">{label}</p>
    </div>
  );
}

export function TimingGame() {
  const game = useTimingGame();
  
  const [showCollection, setShowCollection] = useState(false);
  const [showRankingPoints, setShowRankingPoints] = useState(false);
  const [activeRankTab, setActiveRankTab] = useState<"daily" | "weekly" | "monthly" | "alltime">("daily");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() => readSoundEnabled());
  const previousGameStateRef = useRef(game.gameState);
  const previousGimmickActiveRef = useRef(false);
  const previousBlindRef = useRef(false);
  const previousTicketsRef = useRef<number | undefined>(undefined);
  const rankingPromotionEntryHandledRef = useRef(false);
  const stopTriggeredRef = useRef(false);
  const lastConnectionErrorToastRef = useRef<string | null>(null);

  const showToast = (message: string) => {
    setToastMessage(message);
  };

  const playSound = useCallback((effect: SoundEffectName) => {
    playSoundEffect(effect, soundEnabled);
  }, [soundEnabled]);

  const closeRankingPoints = useCallback(() => {
    playSound("tap");
    setShowRankingPoints(false);
  }, [playSound]);

  const activateAudio = useCallback(() => {
    if (soundEnabled) {
      void unlockAudio();
    }
  }, [soundEnabled]);

  const toggleSound = useCallback(() => {
    const nextEnabled = !soundEnabled;

    if (soundEnabled) {
      playSoundEffect("tap", true);
    }

    writeSoundEnabled(nextEnabled);
    setSoundEnabled(nextEnabled);

    if (nextEnabled) {
      void unlockAudio().then(() => playSoundEffect("tap", true));
    }
  }, [soundEnabled]);

  useEffect(() => {
    if (!toastMessage) return;
    const handleOutsideClick = () => {
      setToastMessage(null);
    };
    const timer = setTimeout(() => {
      document.addEventListener("click", handleOutsideClick);
    }, 50);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", handleOutsideClick);
    };
  }, [toastMessage]);

  useEffect(() => {
    if (game.error) {
      lastConnectionErrorToastRef.current = game.error;
      showToast(game.error);
      playSound("error");
    }
  }, [game.error, playSound]);

  useEffect(() => {
    if (!game.connected || !game.clockSynchronized || game.error) return;
    setToastMessage(current =>
      current === lastConnectionErrorToastRef.current ? null : current,
    );
    lastConnectionErrorToastRef.current = null;
  }, [game.clockSynchronized, game.connected, game.error]);

  const currentStage = useMemo(() => {
    for (const w of game.worlds) {
      const match = w.stages.find((s) => s.stageId === game.selectedStage);
      if (match) return match;
    }
    return game.worlds[0]?.stages[0] || null;
  }, [game.worlds, game.selectedStage]);

  const nextStageId = useMemo(() => {
    return resolveNextUnlockedStoryStageId(
      game.worlds,
      game.selectedStage,
      game.currentStageId,
    );
  }, [game.currentStageId, game.selectedStage, game.worlds]);

  const isBossStage = currentStage ? (currentStage.stageId % 5 === 0) : false;
  const dailyChallenge = game.bootstrap?.dailyChallenge;
  const nextDailyChallenge = game.bootstrap?.nextDailyChallenge;
  const dailyTargetDurationMs = dailyChallenge?.targetDurationMs ?? 10_000;
  const dailyGimmickStartMs = dailyChallenge?.gimmickStartMs ?? Math.max(0, dailyTargetDurationMs - 3_000);

  const targetText = game.gameMode === "story" && currentStage
    ? formatStoryTargetDuration(currentStage.targetDurationMs)
    : formatDailyTargetDuration(dailyTargetDurationMs);
  const activeTargetText = game.activeRound
    ? game.gameMode === "story"
      ? formatStoryTargetDuration(game.activeRound.targetDurationMs)
      : formatDailyTargetDuration(game.activeRound.targetDurationMs)
    : targetText;
  const timerAnimation = getTimerAnimation(game.gimmickType, game.gimmickActive, game.blind);
  const timerTransition = getTimerTransition(game.gimmickType, game.gimmickActive, game.blind);
  const playingSubText = game.blind
    ? "블라인드!"
    : game.gimmickActive
    ? getGimmickActiveLabel(game.gimmickType)
    : "측정 중...";
  const currentStageHasGimmick = currentStage?.gimmickType && currentStage.gimmickType !== "None";
  const currentStageGimmickName = getGimmickDisplayName(currentStage?.gimmickType);
  const currentStageGimmickStartText = currentStage
    ? formatCompactSeconds(currentStage.blindStartMs)
    : "";

  const handlePointerDown = () => {
    activateAudio();
    if (game.shareInteractionLocked) return;
    if (game.gameMode === "ranking" && (game.bootstrap?.playerState.remainingTickets ?? 0) <= 0) {
      playSound("error");
      return;
    }
    playSound("start");
    game.startRound();
  };

  const handleStopRound = useCallback((inputAtPerformanceMs = performance.now()) => {
    if (stopTriggeredRef.current || game.gameState !== "PLAYING") return;
    stopTriggeredRef.current = true;
    game.stopRound(inputAtPerformanceMs);
    activateAudio();
    playSound("stop");
  }, [activateAudio, game, playSound]);

  const handleSelectMode = useCallback((mode: "ranking" | "story") => {
    activateAudio();
    playSound("navigate");
    game.selectMode(mode);
  }, [activateAudio, game, playSound]);

  useEffect(() => {
    if (rankingPromotionEntryHandledRef.current) return;
    rankingPromotionEntryHandledRef.current = true;
    if (isRankingPromotionEntryPath(window.location.pathname)) {
      game.selectMode("ranking");
    }
  }, [game.selectMode]);

  const currentStageNum = currentStage ? currentStage.stageId - 100 : 1;
  const totalStageCount = useMemo(() => {
    return game.worlds.reduce((sum, world) => sum + world.stages.length, 0);
  }, [game.worlds]);
  const hasNewStoryContent = useMemo(
    () => game.worlds.some(world => world.isNew),
    [game.worlds],
  );
  const currentProgressStageNumber = totalStageCount > 0
    ? Math.min(Math.max(game.currentStageId - 100, 1), totalStageCount)
    : Math.max(game.currentStageId - 100, 1);
  const remainingTickets = game.bootstrap?.playerState.remainingTickets ?? 0;
  const shareBonusTicketsGrantedToday =
    game.bootstrap?.playerState.shareBonusTicketsGrantedToday ?? 0;
  const shareRewardsRemaining = Math.max(
    0,
    SHARE_TICKET_DAILY_LIMIT - shareBonusTicketsGrantedToday,
  );
  const hasExhaustedShareRewardsToday =
    shareRewardsRemaining === 0;
  const isServerReady = game.connected && game.clockSynchronized;
  const dailyRankingPointPolicy = game.dailyRankingPointPolicy;

  const rankingSummary = useMemo(() => {
    const player = game.bootstrap?.playerState;
    if (!player) return { value: "기록 없음", rank: undefined as number | null | undefined };

    switch (activeRankTab) {
      case "daily":
        return {
          value: typeof player.personalBestScoreMs === "number"
            ? `${Math.round(player.personalBestScoreMs)}ms`
            : "기록 없음",
          rank: player.leaderboardRank,
        };
      case "weekly":
        return { value: `${Math.round(player.weeklyPoints)}점`, rank: player.weeklyPointRank };
      case "monthly":
        return { value: `${Math.round(player.monthlyPoints)}점`, rank: player.monthlyPointRank };
      case "alltime":
        return { value: `${Math.round(player.alltimePoints)}점`, rank: player.alltimePointRank };
    }
  }, [activeRankTab, game.bootstrap?.playerState]);

  const onBack = 
    game.gameState === "STORY_SELECT" ? game.goHome :
    game.gameState === "READY" ? (game.gameMode === "story" ? game.goStorySelect : game.goHome) :
    game.gameState === "RANKING" ? game.closeRanking :
    game.gameState === "RESULT" ? game.goHome :
    undefined;

  useEffect(() => {
    if (previousGameStateRef.current !== game.gameState) {
      if (game.gameState === "PLAYING") {
        stopTriggeredRef.current = false;
        playSound("roundStart");
      }
      previousGameStateRef.current = game.gameState;
    }
  }, [game.gameState, playSound]);

  useEffect(() => {
    if (game.gameState !== "RANKING") {
      setShowRankingPoints(false);
    }
  }, [game.gameState]);

  useEffect(() => {
    if (game.gameState !== "PLAYING") {
      previousBlindRef.current = false;
      previousGimmickActiveRef.current = false;
      return;
    }

    if (game.blind && !previousBlindRef.current) {
      playSound("blind");
    } else if (game.gimmickActive && !previousGimmickActiveRef.current) {
      playSound("gimmick");
    }

    previousBlindRef.current = game.blind;
    previousGimmickActiveRef.current = game.gimmickActive;
  }, [game.blind, game.gameState, game.gimmickActive, playSound]);

  useEffect(() => {
    const tickets = game.bootstrap?.playerState.remainingTickets;
    const previousTickets = previousTicketsRef.current;

    if (typeof tickets === "number" && typeof previousTickets === "number" && tickets > previousTickets) {
      playSound("ticket");
    }

    previousTicketsRef.current = tickets;
  }, [game.bootstrap?.playerState.remainingTickets, playSound]);

  const rankingTicketRewardWindowOpen = isRankingTicketRewardWindowOpen({
    gameMode: game.gameMode,
    gameState: game.gameState,
    hasActiveRound: Boolean(game.activeRound),
  });
  const rankingTicketRewardActions =
    rankingTicketRewardWindowOpen && remainingTickets <= 0 ? (
    <RankingTicketRewardActions
      remainingTickets={remainingTickets}
      canClaimShareTicket={game.canClaimShareTicket}
      shareTicketClaiming={game.shareTicketClaiming}
      shareTicketRewardPending={game.shareTicketRewardPending}
      shareRewardsRemaining={shareRewardsRemaining}
      hasExhaustedShareRewardsToday={hasExhaustedShareRewardsToday}
      onClaimShareTicket={() => {
        activateAudio();
        playSound("tap");
        void game.claimShareTicket();
      }}
      canClaimAdTicket={game.canClaimAdTicket}
      adTicketClaiming={game.adTicketClaiming}
      adTicketStatus={game.adTicketStatus}
      adTicketRewardPending={game.adTicketRewardPending}
      adBonusTicketsGrantedToday={
        game.bootstrap?.playerState.adBonusTicketsGrantedToday ?? 0
      }
      maximumAdBonusTickets={
        game.bootstrap?.playerState.maximumAdBonusTickets ??
        RANKING_AD_TICKET_DAILY_LIMIT
      }
      onClaimAdTicket={() => {
        activateAudio();
        playSound("tap");
        void game.claimAdTicket();
      }}
      onAlternativeRewardsOpen={game.recordAlternativeRewardSheetOpened}
    />
  ) : undefined;
  const showRankingPromotionInvitation =
    game.rankingPromotionEnabled &&
    shouldShowRankingPromotionInvitation(game.rankingPromotionStatus);

  return (
    <div className={`mx-auto flex min-h-dvh w-full max-w-md select-none flex-col overflow-hidden bg-transparent text-white relative ${game.gameState === "PLAYING" ? "gameplay-active" : ""}`}>
      
      {/* AUTHORITATIVE HEADER (TDS Style) */}
      <header className="app-header z-30 grid grid-cols-1 gap-2 border-b border-white/5 pb-3 text-sm min-[390px]:grid-cols-[minmax(0,1fr)_auto] min-[390px]:items-center min-[390px]:gap-0">
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-1.5 font-bold text-slate-200 min-[390px]:gap-2 min-[390px]:pr-2.5">
          {onBack ? (
            <button 
              onClick={() => {
                playSound("tap");
                onBack();
              }}
              aria-label="뒤로 가기" 
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/8 bg-white/5 text-lg font-bold transition-all hover:bg-white/10 active:scale-90 min-[390px]:mr-1 cursor-pointer"
            >
              ←
            </button>
          ) : (
            <span
              role="status"
              aria-label={isServerReady ? "서버 연결됨" : "서버 연결 중"}
              className={`h-2 w-2 shrink-0 rounded-full ${isServerReady ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]" : "animate-pulse bg-amber-400"}`}
            />
          )}
          
          <button
            onClick={() => {
              if (game.gameState === "HOME" || game.gameState === "READY" || game.gameState === "STORY_SELECT") {
                activateAudio();
                playSound("tap");
                setShowCollection(true);
              }
            }}
            disabled={game.gameState === "PLAYING" || game.gameState === "STARTING" || game.gameState === "CALCULATING"}
            aria-label={`칭호 도감 열기, 현재 칭호 ${game.equippedTitle}`}
            className="flex min-h-11 min-w-11 max-w-[9.5rem] items-center justify-center gap-1.5 rounded-full border border-white/8 bg-white/5 px-0 py-2 text-xs font-black transition-all hover:bg-white/10 active:scale-95 min-[390px]:justify-start min-[390px]:px-3.5 cursor-pointer"
            style={{ color: game.getTitleColor(game.equippedTitle) }}
          >
            <span>✨</span>
            <span className="sr-only min-[390px]:not-sr-only min-[390px]:max-w-[100px] min-[390px]:truncate">{game.equippedTitle}</span>
          </button>
        </div>
        <div className="grid min-w-0 grid-cols-3 gap-1 min-[390px]:flex min-[390px]:shrink-0 min-[390px]:gap-2">
          <button
            onClick={toggleSound}
            aria-label={soundEnabled ? "사운드 끄기" : "사운드 켜기"}
            className="clay-card-dark flex min-h-11 w-full min-w-0 items-center justify-center rounded-full border border-white/8 text-sm shadow-sm transition-all hover:bg-white/5 active:scale-95 min-[390px]:w-11 cursor-pointer"
          >
            <span>{soundEnabled ? "🔊" : "🔇"}</span>
          </button>
          <div className="relative">
            <button
              onClick={() => {
                playSound("tap");
                showToast(RANKING_TICKET_TOAST_LABEL);
              }}
              aria-label={`데일리 랭킹전 티켓 ${remainingTickets}장`}
              className="clay-card-dark flex min-h-11 w-full min-w-0 items-center justify-center gap-1 rounded-full border border-white/8 px-2 py-2 text-xs font-semibold shadow-sm transition-all hover:bg-white/5 active:scale-95 min-[390px]:w-auto min-[390px]:min-w-11 min-[390px]:px-3.5 cursor-pointer"
            >
              <span>🎟️</span>
              <span>{game.bootstrap?.playerState.remainingTickets ?? 0}</span>
            </button>
            <AnimatePresence>
              {toastMessage && (
                <motion.div
                  initial={{ opacity: 0, y: 4, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.95 }}
                  role="status"
                  aria-live="polite"
                  className="ticket-toast absolute right-0 top-full z-50 mt-2 w-max rounded-xl border border-white/10 bg-slate-900/95 px-3 py-2 text-right text-xs font-extrabold leading-relaxed text-[#5ee7ff] shadow-xl backdrop-blur-sm pointer-events-none"
                >
                  <div className="absolute right-4 -top-1 w-2 h-2 bg-slate-900 border-t border-l border-white/10 rotate-45" />
                  {toastMessage}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <button
            onClick={() => {
              activateAudio();
              playSound("navigate");
              setActiveRankTab("daily");
              game.loadLeaderboard("daily");
              game.openRanking();
            }}
            aria-label={`랭킹 열기, 현재 일일 순위 ${game.bootstrap?.playerState.leaderboardRank ?? "없음"}`}
            className="clay-card-dark flex min-h-11 w-full min-w-0 items-center justify-center gap-1 rounded-full border border-white/8 px-2 py-2 text-xs font-semibold shadow-sm transition-all hover:bg-white/5 min-[390px]:w-auto min-[390px]:min-w-11 min-[390px]:px-3.5 cursor-pointer"
          >
            <span className="text-[#ffd166]">#</span>
            <span>{game.bootstrap?.playerState.leaderboardRank ?? "-"}</span>
          </button>
        </div>
      </header>

      {!isServerReady && (
        <div
          className="mx-3 mt-2 flex items-center gap-3 rounded-2xl border border-amber-300/20 bg-amber-300/[0.08] px-3 py-2.5 min-[360px]:mx-5"
          role={game.connectionState === "offline" ? "alert" : "status"}
          aria-live="polite"
        >
          <span className="text-lg" aria-hidden="true">
            {game.connectionState === "offline" ? "📡" : "⏳"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-extrabold text-white">
              {game.connectionState === "reconnecting"
                ? "서버에 다시 연결하고 있어요"
                : game.connectionState === "offline"
                ? "서버 연결이 끊겼어요"
                : "게임 시작 준비 중이에요"}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-amber-100/70">
              {game.connectionState === "offline"
                ? "네트워크를 확인한 뒤 다시 시도해 주세요."
                : "연결과 서버 시간 동기화가 끝나면 바로 시작할 수 있어요."}
            </p>
          </div>
          {(game.connectionState === "offline" || game.connectionState === "reconnecting") && (
            <button
              type="button"
              onClick={game.retryConnection}
              className="min-h-11 shrink-0 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-extrabold text-white transition active:scale-95"
            >
              재시도
            </button>
          )}
        </div>
      )}

      <section className="app-content relative flex min-h-0 flex-1 flex-col px-3 min-[360px]:px-5">
        <AnimatePresence mode="wait">
          
          {/* HOME STATE VIEWPORT */}
          {game.gameState === "HOME" && (
            <HomeScreen
              key="home"
              rank={game.bootstrap?.playerState.leaderboardRank ?? undefined}
              currentStageNumber={currentProgressStageNumber}
              totalStageCount={totalStageCount > 0 ? totalStageCount : undefined}
              showNewStageBadge={hasNewStoryContent}
              rankingPromotionAmount={
                showRankingPromotionInvitation
                  ? game.rankingPromotionAmount
                  : undefined
              }
              onSelectMode={handleSelectMode}
            />
          )}

          {/* STORY SELECT STATE VIEWPORT */}
          {game.gameState === "STORY_SELECT" && (
            <Suspense key="story_select" fallback={<DeferredViewFallback label="스테이지를 준비하고 있어요" />}>
              <StorySelectScreen
                worlds={game.worlds}
                stars={game.stars}
                currentStageId={game.currentStageId}
                playSound={playSound}
                onSelectStage={(stageId) => {
                  if (isStoryStageLocked(stageId, game.currentStageId)) {
                    playSound("error");
                    showToast("이전 단계를 완료하면 도전할 수 있어요.");
                    return;
                  }
                  activateAudio();
                  game.selectMode("story", stageId);
                }}
              />
            </Suspense>
          )}
          
          {/* READY STATE VIEWPORT */}
          {(game.gameState === "READY" ||
            (game.gameState === "STARTING" && !game.retryStarting)) && (
            <motion.div
              key="ready"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="flex h-full min-h-0 flex-1 flex-col justify-between overflow-y-auto overscroll-contain py-4 min-[380px]:py-6"
            >
              {/* LCD target display & Info Card */}
              <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
                <StopwatchLCD
                  targetText="목표"
                  timerText={targetText}
                  subText={game.gameState === "STARTING" ? "시작 신호 대기" : isServerReady ? "준비!" : "연결 확인 중"}
                  isGlow
                  glowColorClass="timer-glow text-white"
                />

                {game.gameMode === "story" && currentStage ? (
                  <div className="mt-8 max-w-xs px-2">
                    <p className="text-base font-black text-cyan-300">
                      🎯 {currentStageNum}단계: {currentStage.stageName} {isBossStage && "👹"}
                    </p>
                    <p className="text-xs text-[#a4a4af] mt-2.5 leading-relaxed">
                      {currentStage.guideText}
                    </p>
                    {currentStageHasGimmick && currentStage && (
                      <span className="inline-block mt-3 rounded-full border border-red-500/20 bg-red-500/10 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-red-300">
                        ⚠️ {currentStageGimmickName} : {isBlindGimmick(currentStage.gimmickType)
                          ? `${currentStageGimmickStartText} 후 숫자 가려짐`
                          : `${currentStageGimmickStartText}부터 발동`}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="mt-6 max-w-xs px-2 min-[380px]:mt-8">
                    <p className="text-base font-black text-amber-300">
                      🏆 데일리 랭킹전
                    </p>
                    <p className="text-xs text-[#a4a4af] mt-2.5 leading-relaxed">
                      오늘의 목표는 {targetText}입니다.<br />
                      {dailyChallenge?.description ?? "마지막 3초 구간에서 숫자가 가려집니다."}
                    </p>
                    <span className={`inline-block mt-3 text-[11px] font-extrabold uppercase px-2.5 py-1 rounded-full ${getDailyGimmickBadgeClass(dailyChallenge?.gimmickType)}`}>
                      {dailyChallenge?.title ?? "블라인드"} : {formatCompactSeconds(dailyGimmickStartMs)}부터 발동
                    </span>
                    {nextDailyChallenge && (
                      <NextDailyChallengePreview challenge={nextDailyChallenge} />
                    )}
                  </div>
                )}
              </div>

              {/* Main Action trigger button */}
              <div>
                {game.gameState === "STARTING" ? (
                  <motion.button
                    disabled
                    className="clay-button-blue cursor-wait disabled:pointer-events-none"
                  >
                    시작 신호 기다리는 중…
                  </motion.button>
                ) : game.gameMode === "ranking" && rankingTicketRewardActions ? (
                  rankingTicketRewardActions
                ) : game.gameMode === "ranking" && showRankingPromotionInvitation ? (
                  <RankingPromotionStartAction
                    disabled={
                      !isServerReady ||
                      game.shareInteractionLocked
                    }
                    label={!isServerReady
                      ? "서버 연결 후 시작"
                      : "게임 시작하기"}
                    onStart={handlePointerDown}
                  />
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={handlePointerDown}
                    disabled={
                      !isServerReady ||
                      game.shareInteractionLocked
                    }
                    className="clay-button-blue cursor-pointer disabled:pointer-events-none"
                  >
                    {!isServerReady
                      ? "서버 연결 후 시작"
                      : "게임 시작하기"}
                  </motion.button>
                )}
              </div>
            </motion.div>
          )}

          {/* PLAYING STATE VIEWPORT */}
          {game.gameState === "PLAYING" && (
            <motion.div
              key="playing"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-1 flex-col justify-between py-6 h-full"
            >
              <div className="text-center flex-1 flex flex-col justify-center items-center">
                <StopwatchLCD
                  targetText={`목표 시간 ${activeTargetText}`}
                  timerText={game.blind ? "?.???" : "0.000"}
                  subText={playingSubText}
                  isGlitch={game.blind || (game.gimmickActive && isGlitchGimmick(game.gimmickType))}
                  isGlow={!game.blind}
                  glowColorClass="timer-glow text-white"
                  timerAnimation={timerAnimation}
                  timerTransition={timerTransition}
                  readElapsedMs={game.blind ? undefined : game.getElapsedMs}
                />
                
                <p className="text-xs font-semibold text-[#a4a4af] h-6 mt-4">
                  {game.blind ? "이제 감각에 집중하여 정지하세요!" : "목표 초에 정지 버튼을 누르세요!"}
                </p>
              </div>

              <div>
                <motion.button
                  whileTap={{ scale: 0.94 }}
                  onPointerDown={(event) => {
                    const inputAtPerformanceMs = performance.now();
                    event.preventDefault();
                    handleStopRound(inputAtPerformanceMs);
                  }}
                  onClick={() => handleStopRound()}
                  aria-label="타이머 정지"
                  className="clay-stop-button w-full min-h-[4.5rem] text-white font-extrabold text-lg shadow-xl cursor-pointer"
                >
                  정 지
                </motion.button>
              </div>
            </motion.div>
          )}

          {/* CALCULATING STATE VIEWPORT */}
          {game.gameState === "CALCULATING" && (
            <motion.div
              key="calculating"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex flex-1 flex-col items-center justify-center h-full"
            >
              <motion.div
                className="mb-6 h-12 w-12 rounded-full border-4 border-white/10 border-t-[#ff4d6d]"
                animate={{ rotate: 360 }}
                transition={{ duration: 0.8, repeat: Infinity, ease: "linear" }}
              />
              <h2 className="text-lg font-bold">오차 계산 중<span className="loading-dots" /></h2>
            </motion.div>
          )}

          {/* RESULT STATE VIEWPORT */}
          {(game.gameState === "RESULT" || game.retryStarting) && game.result && (
            <Suspense key="result" fallback={<DeferredViewFallback label="결과 화면을 준비하고 있어요" />}>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex-1 flex flex-col h-full"
              >
                <ResultView
                  result={game.result}
                  gameMode={game.gameMode}
                  retryPending={game.retryStarting}
                  selectedStageDetails={currentStage || undefined}
                  onRetry={game.retry}
                  onNextStage={nextStageId
                    ? () => void game.advanceToNextStoryStage(nextStageId)
                    : undefined}
                  rankingTicketRewardActions={
                    game.gameMode === "ranking" ? rankingTicketRewardActions : undefined
                  }
                  catalogTitles={game.titles}
                  equipTitle={game.equipTitle}
                  playSound={playSound}
                />
              </motion.div>
            </Suspense>
          )}

          {/* RANKING STATE VIEWPORT */}
          {game.gameState === "RANKING" && (
            <motion.div
              key="ranking"
              initial={{ x: 50, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 50, opacity: 0 }}
              className="flex min-h-0 flex-1 flex-col py-4"
            >
              <RankingHeader
                leaderboardLoading={game.leaderboardLoading}
                serverReady={isServerReady}
                pointPolicyAvailable={Boolean(dailyRankingPointPolicy)}
                pointPolicyOpen={showRankingPoints}
                onRefresh={() => {
                  playSound("tap");
                  game.loadLeaderboard(activeRankTab);
                }}
                onOpenPointPolicy={() => {
                  if (!dailyRankingPointPolicy) return;
                  playSound("tap");
                  setShowRankingPoints(true);
                }}
                onClose={() => {
                  playSound("tap");
                  game.closeRanking();
                }}
              />

              {/* Leaderboard sub-tabs */}
              <div className="mb-3 grid grid-cols-4 gap-1 rounded-2xl border border-white/5 bg-black/45 p-1" role="tablist" aria-label="랭킹 기간">
                {(["daily", "weekly", "monthly", "alltime"] as const).map((tab) => {
                  const labels = { daily: "일일", weekly: "주간", monthly: "월간", alltime: "통산" };
                  return (
                    <button
                      key={tab}
                      role="tab"
                      aria-selected={activeRankTab === tab}
                      onClick={() => {
                        playSound("tap");
                        setActiveRankTab(tab);
                        game.loadLeaderboard(tab);
                      }}
                      className={`min-h-11 py-2.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                        activeRankTab === tab
                          ? "bg-white/10 text-white shadow border border-white/5"
                          : "text-[#858594] hover:text-white"
                      }`}
                    >
                      {labels[tab]}
                    </button>
                  );
                })}
              </div>

              <div className="mb-3">
                <div className="flex items-center justify-between rounded-2xl border border-white/8 bg-white/[0.025] px-4 py-3">
                  <div>
                    <p className="text-xs font-bold text-[#a4a4af]">내 {activeRankTab === "daily" ? "최고 오차" : "누적 점수"}</p>
                    <p className="mt-0.5 font-mono text-lg font-black tabular-nums text-white">{rankingSummary.value}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold text-[#a4a4af]">현재 순위</p>
                    <p className="mt-0.5 text-lg font-black text-cyan-300">
                      {typeof rankingSummary.rank === "number" ? `#${rankingSummary.rank}` : "—"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Leaderboard Entries List */}
              <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1 pb-4" aria-busy={game.leaderboardLoading}>
                {game.leaderboardLoading && (
                  <li className="flex min-h-48 flex-col items-center justify-center gap-3 text-center" role="status">
                    <span className="h-9 w-9 animate-spin rounded-full border-2 border-white/10 border-t-cyan-300" aria-hidden="true" />
                    <p className="text-sm font-bold text-slate-300">랭킹을 불러오는 중이에요</p>
                  </li>
                )}
                {!game.leaderboardLoading && game.bootstrap?.leaderboard.entries.length === 0 && (
                  <li className="flex min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.015] px-6 text-center" role="status">
                    <span className="text-3xl" aria-hidden="true">🏁</span>
                    <p className="mt-3 text-base font-extrabold text-white">아직 등록된 기록이 없어요</p>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">첫 기록을 남기면 이곳에 바로 표시돼요.</p>
                  </li>
                )}
                {!game.leaderboardLoading && game.bootstrap?.leaderboard.entries.map((entry) => {
                  const isTopRank = entry.rank <= 3;
                  const rankColors = entry.rank === 1 ? "text-amber-300" : entry.rank === 2 ? "text-slate-300" : entry.rank === 3 ? "text-orange-300" : "text-[#858594]";
                  const boxStyle = entry.isCurrentUser
                    ? "border-cyan-300/35 bg-cyan-300/[0.08] shadow-[0_0_16px_rgba(94,231,255,0.08)]"
                    : isTopRank
                    ? "border-white/10 bg-gradient-to-r from-white/[0.04] to-transparent"
                    : "border-white/5 bg-white/[0.01]";

                  return (
                    <li
                      key={entry.userId}
                      aria-current={entry.isCurrentUser ? "true" : undefined}
                      className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 ${boxStyle}`}
                    >
                      <span className={`w-6 text-center text-lg font-black ${rankColors}`}>{entry.rank}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-white">
                          {entry.displayName || "익명 플레이어"}{entry.isCurrentUser ? " (나)" : ""}
                        </p>
                        {entry.equippedTitle && (
                          <p
                            className="mt-0.5 truncate text-[11px] font-bold"
                            style={{ color: game.getTitleColor(entry.equippedTitle) }}
                          >
                            {entry.equippedTitle}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-white">
                        {activeRankTab === "daily" ? (
                          <>
                            {Math.round(entry.scoreMs)}
                            <small className="ml-1 text-xs text-[#a4a4af]">ms</small>
                          </>
                        ) : (
                          <>
                            {Math.round(entry.scoreMs)}
                            <small className="ml-1 text-xs text-[#a4a4af]">점</small>
                          </>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </motion.div>
          )}

        </AnimatePresence>
      </section>

      {/* COLLECTION VIEW OVERLAY */}
      <AnimatePresence>
        {showCollection && (
          <Suspense fallback={<DeferredOverlayFallback label="칭호 도감을 준비하고 있어요" />}>
            <CollectionView
              onClose={() => {
                playSound("tap");
                setShowCollection(false);
              }}
              equippedTitle={game.equippedTitle}
              onEquip={(title, titleId) => {
                playSound("equip");
                game.equipTitle(title, titleId);
              }}
              titles={game.titles}
              loadState={game.titleCatalogState}
              unlockedAchievementIds={game.bootstrap?.achievementProfile.unlockedAchievements.map(achievement => achievement.id)}
              playSound={playSound}
            />
          </Suspense>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showRankingPoints && dailyRankingPointPolicy && (
          <Suspense fallback={<DeferredOverlayFallback label="포인트 안내를 준비하고 있어요" />}>
            <RankingPointsSheet
              policy={dailyRankingPointPolicy}
              onClose={closeRankingPoints}
            />
          </Suspense>
        )}
      </AnimatePresence>

    </div>
  );
}
