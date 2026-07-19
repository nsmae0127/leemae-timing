import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useTimingGame } from "../game/useTimingGame";
import { ResultView } from "./ResultView";
import { CollectionView } from "./CollectionView";
import { HomeScreen } from "./HomeScreen";
import { StorySelectScreen } from "./StorySelectScreen";
import { StopwatchLCD } from "./StopwatchLCD";
import { RankingPointsSheet } from "./RankingPointsSheet";
import { isStoryStageLocked } from "../game/progressionRules";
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

const spring = { type: "spring", stiffness: 400, damping: 15 } as const;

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
    if (game.worlds.length === 0) return null;
    const allStages = game.worlds.flatMap((w) => w.stages);
    const currentIndex = allStages.findIndex((s) => s.stageId === game.selectedStage);
    if (currentIndex !== -1 && currentIndex < allStages.length - 1) {
      return allStages[currentIndex + 1].stageId;
    }
    return null;
  }, [game.worlds, game.selectedStage]);

  const isBossStage = currentStage ? (currentStage.stageId % 5 === 0) : false;
  const dailyChallenge = game.bootstrap?.dailyChallenge;
  const nextDailyChallenge = game.bootstrap?.nextDailyChallenge;
  const dailyTargetDurationMs = dailyChallenge?.targetDurationMs ?? 10_000;
  const dailyGimmickStartMs = dailyChallenge?.gimmickStartMs ?? Math.max(0, dailyTargetDurationMs - 3_000);

  const targetText = game.gameMode === "story" && currentStage
    ? `${(currentStage.targetDurationMs / 1000).toFixed(3)}초`
    : `${(dailyTargetDurationMs / 1000).toFixed(3)}초`;
  const activeTargetText = game.activeRound
    ? `${(game.activeRound.targetDurationMs / 1000).toFixed(3)}초`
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
    ? `${(currentStage.blindStartMs / 1000).toFixed(1)}초`
    : "";

  const handlePointerDown = () => {
    activateAudio();
    if (game.gameMode === "ranking" && (game.bootstrap?.playerState.remainingTickets ?? 0) <= 0) {
      playSound("error");
      return;
    }
    playSound("start");
    game.startRound();
  };

  const handleStopRound = useCallback(() => {
    if (stopTriggeredRef.current || game.gameState !== "PLAYING") return;
    stopTriggeredRef.current = true;
    activateAudio();
    playSound("stop");
    game.stopRound();
  }, [activateAudio, game, playSound]);

  const handleSelectMode = useCallback((mode: "ranking" | "story") => {
    activateAudio();
    playSound("navigate");
    game.selectMode(mode);
  }, [activateAudio, game, playSound]);

  const currentStageNum = currentStage ? currentStage.stageId - 100 : 1;
  const totalStageCount = useMemo(() => {
    return game.worlds.reduce((sum, world) => sum + world.stages.length, 0);
  }, [game.worlds]);
  const currentProgressStageNumber = totalStageCount > 0
    ? Math.min(Math.max(game.currentStageId - 100, 1), totalStageCount)
    : Math.max(game.currentStageId - 100, 1);
  const remainingTickets = game.bootstrap?.playerState.remainingTickets ?? 0;
  const shareBonusTicketsGrantedToday =
    game.bootstrap?.playerState.shareBonusTicketsGrantedToday ?? 0;
  const hasClaimedShareTicketToday = shareBonusTicketsGrantedToday >= 1;
  const adBonusTicketsGrantedToday =
    game.bootstrap?.playerState.adBonusTicketsGrantedToday ?? 0;
  const hasClaimedAdTicketToday = adBonusTicketsGrantedToday >= 1;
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
        return { value: `${Math.round(player.weeklyPoints)}pt`, rank: player.weeklyPointRank };
      case "monthly":
        return { value: `${Math.round(player.monthlyPoints)}pt`, rank: player.monthlyPointRank };
      case "alltime":
        return { value: `${Math.round(player.alltimePoints)}pt`, rank: player.alltimePointRank };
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

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md select-none flex-col overflow-hidden bg-transparent text-white relative">
      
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
                showToast(`보유 티켓 ${remainingTickets}장`);
              }}
              aria-label={`플레이 티켓 ${remainingTickets}장`}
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
              onSelectMode={handleSelectMode}
            />
          )}

          {/* STORY SELECT STATE VIEWPORT */}
          {game.gameState === "STORY_SELECT" && (
            <StorySelectScreen
              key="story_select"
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
          )}
          
          {/* READY STATE VIEWPORT */}
          {(game.gameState === "READY" || game.gameState === "STARTING") && (
            <motion.div
              key="ready"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              className="flex h-full min-h-0 flex-1 flex-col justify-between overflow-y-auto overscroll-contain py-4 min-[380px]:py-6"
            >
              {/* LCD target display & Info Card */}
              <div className="text-center flex-1 flex flex-col justify-center items-center py-4">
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
                  <div className="mt-8 max-w-xs px-2">
                    <p className="text-base font-black text-amber-300">
                      🏆 데일리 랭킹전
                    </p>
                    <p className="text-xs text-[#a4a4af] mt-2.5 leading-relaxed">
                      오늘의 목표는 {targetText}입니다.<br />
                      {dailyChallenge?.description ?? "마지막 3초 구간에서 숫자가 가려집니다."}
                    </p>
                    <span className={`inline-block mt-3 text-[11px] font-extrabold uppercase px-2.5 py-1 rounded-full ${getDailyGimmickBadgeClass(dailyChallenge?.gimmickType)}`}>
                      {dailyChallenge?.title ?? "블라인드"} : {(dailyGimmickStartMs / 1000).toFixed(1)}초부터 발동
                    </span>
                    {nextDailyChallenge && (
                      <div className="mx-auto mt-4 w-full max-w-[17rem] rounded-2xl border border-violet-300/15 bg-violet-300/[0.06] px-3.5 py-3 text-left">
                        <p className="text-[10px] font-black uppercase tracking-[0.14em] text-violet-200">
                          🌙 내일의 랭킹전
                        </p>
                        <p className="mt-1.5 text-sm font-extrabold text-white">
                          {(nextDailyChallenge.targetDurationMs / 1000).toFixed(3)}초 · {nextDailyChallenge.title}
                        </p>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                          {nextDailyChallenge.description}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Main Action trigger button */}
              <div className="space-y-3">
                {game.gameMode === "ranking" && remainingTickets <= 0 ? (
                  <>
                    {game.canClaimShareTicket && (
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        transition={spring}
                        disabled={game.shareTicketClaiming || game.adTicketClaiming}
                        onClick={() => {
                          activateAudio();
                          playSound("tap");
                          void game.claimShareTicket();
                        }}
                        aria-label="친구에게 공유하고 랭킹 반영 티켓 1장 받기"
                        className="clay-button-blue cursor-pointer flex min-h-11 items-center justify-center gap-2 disabled:pointer-events-none disabled:opacity-60"
                      >
                        <span>{game.shareTicketClaiming ? "공유 확인 중…" : "공유하고 티켓 받기"}</span>
                        <span className="flex items-center gap-1 bg-white/10 px-2 py-0.5 rounded-full text-xs font-bold border border-white/15">
                          <span>🎟️</span>
                          <span>+1</span>
                        </span>
                      </motion.button>
                    )}

                    {game.canClaimAdTicket && (
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        transition={spring}
                        disabled={
                          game.shareTicketClaiming ||
                          game.adTicketClaiming ||
                          (!game.adTicketRewardPending &&
                            (game.adTicketStatus === "loading" ||
                              game.adTicketStatus === "showing"))
                        }
                        onClick={() => {
                          activateAudio();
                          playSound("tap");
                          void game.claimAdTicket();
                        }}
                        aria-label="보상형 광고를 보고 랭킹전 티켓 1장 받기"
                        className={`${game.canClaimShareTicket ? "clay-button-dark" : "clay-button-blue"} cursor-pointer flex min-h-11 items-center justify-center gap-2 disabled:pointer-events-none disabled:opacity-60`}
                      >
                        <span>
                          {game.adTicketClaiming
                            ? "광고 보상 확인 중…"
                            : game.adTicketRewardPending
                            ? "광고 보상 티켓 받기"
                            : game.adTicketStatus === "loading"
                            ? "광고 준비 중…"
                            : game.adTicketStatus === "idle"
                            ? "광고 다시 불러오기"
                            : "광고 보고 티켓 받기"}
                        </span>
                        <span className="flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-xs font-bold">
                          <span>🎟️</span>
                          <span>+1</span>
                        </span>
                      </motion.button>
                    )}

                    {!game.canClaimShareTicket && !game.canClaimAdTicket && (
                      <motion.button
                        disabled
                        className="clay-button-blue cursor-not-allowed opacity-60 disabled:pointer-events-none"
                      >
                        {hasClaimedShareTicketToday && hasClaimedAdTicketToday
                          ? "오늘 보상 티켓 모두 받음"
                          : hasClaimedShareTicketToday
                          ? "오늘 공유 보상 받음"
                          : "오늘 티켓 소진"}
                      </motion.button>
                    )}
                  </>
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={handlePointerDown}
                    disabled={game.gameState === "STARTING" || !isServerReady}
                    className="clay-button-blue cursor-pointer disabled:pointer-events-none"
                  >
                    {game.gameState === "STARTING"
                      ? "시작 신호 기다리는 중…"
                      : !isServerReady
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
                  timerText={game.blind ? "?.???" : (game.elapsedMs / 1000).toFixed(3)}
                  subText={playingSubText}
                  isGlitch={game.blind || (game.gimmickActive && isGlitchGimmick(game.gimmickType))}
                  isGlow={!game.blind}
                  glowColorClass="timer-glow text-white"
                  timerAnimation={timerAnimation}
                  timerTransition={timerTransition}
                />
                
                <p className="text-xs font-semibold text-[#a4a4af] h-6 mt-4">
                  {game.blind ? "이제 감각에 집중하여 정지하세요!" : "목표 초에 정지 버튼을 누르세요!"}
                </p>
              </div>

              <div>
                <motion.button
                  whileTap={{ scale: 0.94 }}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    handleStopRound();
                  }}
                  onClick={handleStopRound}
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
          {game.gameState === "RESULT" && game.result && (
            <motion.div
              key="result"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex-1 flex flex-col h-full"
            >
              <ResultView
                result={game.result}
                gameMode={game.gameMode}
                selectedStageDetails={currentStage || undefined}
                onRetry={game.retry}
                onNextStage={nextStageId ? () => game.selectMode("story", nextStageId) : undefined}
                equipTitle={game.equipTitle}
                playSound={playSound}
              />
            </motion.div>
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
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-[11px] font-bold tracking-widest text-[#858594] uppercase">Leaderboard</p>
                  <h2 className="text-2xl font-black">실시간 전광판</h2>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      playSound("tap");
                      game.loadLeaderboard(activeRankTab);
                    }}
                    aria-label="랭킹 새로고침"
                    disabled={game.leaderboardLoading || !isServerReady}
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-base font-bold transition-all hover:bg-white/10 active:scale-95 cursor-pointer"
                  >
                    ↻
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playSound("tap");
                      game.closeRanking();
                    }}
                    aria-label="랭킹 닫기"
                    className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-xl font-bold transition-all hover:bg-white/10 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              </div>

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

              <div className="mb-3 grid gap-2">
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
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-expanded={showRankingPoints}
                  disabled={!dailyRankingPointPolicy}
                  onClick={() => {
                    if (!dailyRankingPointPolicy) return;
                    playSound("tap");
                    setShowRankingPoints(true);
                  }}
                  className="flex min-h-11 w-full items-center justify-between rounded-2xl border border-cyan-300/20 bg-white/[0.035] px-4 text-left transition hover:bg-white/[0.07] active:scale-[0.99]"
                >
                  <span className="min-w-0">
                    <span className="block text-sm font-extrabold text-cyan-200">일일 순위별 포인트 보기</span>
                    <span className="mt-0.5 block text-[11px] font-semibold text-slate-400">자정 이후 순차 반영 기준 확인</span>
                  </span>
                  <span className="ml-3 shrink-0 text-xl text-cyan-300" aria-hidden="true">›</span>
                </button>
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
                            <small className="ml-1 text-xs text-[#a4a4af]">pt</small>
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
            unlockedAchievementIds={game.bootstrap?.achievementProfile.unlockedAchievements.map(achievement => achievement.id)}
            playSound={playSound}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showRankingPoints && dailyRankingPointPolicy && (
          <RankingPointsSheet
            policy={dailyRankingPointPolicy}
            onClose={closeRankingPoints}
          />
        )}
      </AnimatePresence>

    </div>
  );
}
