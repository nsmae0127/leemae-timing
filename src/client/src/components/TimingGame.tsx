import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useTimingGame } from "../game/useTimingGame";
import { ResultView } from "./ResultView";
import { CollectionView } from "./CollectionView";
import { HomeScreen } from "./HomeScreen";
import { StorySelectScreen } from "./StorySelectScreen";
import { StopwatchLCD } from "./StopwatchLCD";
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
  const [activeRankTab, setActiveRankTab] = useState<"daily" | "weekly" | "monthly" | "alltime">("daily");
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() => readSoundEnabled());
  const previousGameStateRef = useRef(game.gameState);
  const previousGimmickActiveRef = useRef(false);
  const previousBlindRef = useRef(false);
  const previousTicketsRef = useRef<number | undefined>(undefined);

  const showToast = (message: string) => {
    setToastMessage(message);
  };

  const playSound = useCallback((effect: SoundEffectName) => {
    playSoundEffect(effect, soundEnabled);
  }, [soundEnabled]);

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
      showToast(game.error);
      playSound("error");
    }
  }, [game.error, playSound]);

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
  const useCalmTimerDisplay = game.gameState === "PLAYING" && !game.blind && !game.gimmickActive;
  const calmDisplayElapsedMs = Math.floor(game.elapsedMs / 50) * 50;
  const playingTimerText = game.blind
    ? "?.???"
    : ((useCalmTimerDisplay ? calmDisplayElapsedMs : game.elapsedMs) / 1000).toFixed(useCalmTimerDisplay ? 2 : 3);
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

  const handleStopRound = () => {
    activateAudio();
    playSound("stop");
    game.stopRound();
  };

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

  const onBack = 
    game.gameState === "STORY_SELECT" ? game.goHome :
    game.gameState === "READY" ? (game.gameMode === "story" ? game.goStorySelect : game.goHome) :
    game.gameState === "RANKING" ? game.goHome :
    game.gameState === "RESULT" ? game.goHome :
    undefined;

  useEffect(() => {
    if (previousGameStateRef.current !== game.gameState) {
      if (game.gameState === "PLAYING") {
        playSound("roundStart");
      }
      previousGameStateRef.current = game.gameState;
    }
  }, [game.gameState, playSound]);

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
      <header className="flex items-center justify-between px-5 pb-3 pt-[max(1rem,env(safe-area-inset-top))] text-sm z-30 border-b border-white/5">
        <div className="flex items-center gap-2 font-bold text-slate-200">
          {onBack ? (
            <button 
              onClick={() => {
                playSound("tap");
                onBack();
              }}
              aria-label="뒤로 가기" 
              className="mr-1 h-11 w-11 rounded-full bg-white/5 border border-white/8 flex items-center justify-center font-bold text-lg hover:bg-white/10 active:scale-90 transition-all cursor-pointer"
            >
              ←
            </button>
          ) : (
            <span className={`h-2 w-2 rounded-full ${game.connected ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]" : "animate-pulse bg-amber-400"}`} />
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
            className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/5 px-3.5 py-2 border border-white/8 hover:bg-white/10 active:scale-95 transition-all text-xs font-black cursor-pointer"
            style={{ color: game.getTitleColor(game.equippedTitle) }}
          >
            <span>✨</span>
            <span className="max-w-[100px] truncate">{game.equippedTitle}</span>
          </button>
        </div>
        <div className="flex gap-2">
          <button
            onClick={toggleSound}
            aria-label={soundEnabled ? "사운드 끄기" : "사운드 켜기"}
            className="clay-card-dark flex min-h-11 w-11 items-center justify-center rounded-full border border-white/8 text-sm shadow-sm transition-all hover:bg-white/5 active:scale-95 cursor-pointer"
          >
            <span>{soundEnabled ? "🔊" : "🔇"}</span>
          </button>
          <div className="relative">
            <button
              onClick={() => {
                playSound("tap");
                showToast("랭킹전 티켓");
              }}
              className="clay-card-dark flex min-h-11 items-center gap-1 rounded-full px-3.5 py-2 font-semibold text-xs border border-white/8 shadow-sm hover:bg-white/5 active:scale-95 transition-all cursor-pointer"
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
                  className="absolute right-0 top-full mt-2 z-50 bg-slate-900/95 border border-white/10 px-2.5 py-1.5 rounded-xl text-[10px] font-extrabold text-[#5ee7ff] shadow-xl backdrop-blur-sm whitespace-nowrap pointer-events-none"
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
            className="clay-card-dark flex min-h-11 items-center gap-1 rounded-full px-3.5 py-2 font-semibold text-xs border border-white/8 shadow-sm hover:bg-white/5 transition-all cursor-pointer"
          >
            <span className="text-[#ffd166]">#</span>
            <span>{game.bootstrap?.playerState.leaderboardRank ?? "-"}</span>
          </button>
        </div>
      </header>

      <section className="relative flex min-h-0 flex-1 flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <AnimatePresence mode="wait">
          
          {/* HOME STATE VIEWPORT */}
          {game.gameState === "HOME" && (
            <HomeScreen
              key="home"
              rank={game.bootstrap?.playerState.leaderboardRank}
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
              className="flex flex-1 flex-col justify-between py-6 h-full"
            >
              {/* LCD target display & Info Card */}
              <div className="text-center flex-1 flex flex-col justify-center items-center py-4">
                <StopwatchLCD
                  targetText="목표"
                  timerText={targetText}
                  subText="준비!"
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
                      <span className="inline-block mt-3 text-[9px] font-extrabold uppercase bg-red-500/10 text-red-300 border border-red-500/20 px-2.5 py-0.5 rounded-full tracking-wider animate-pulse">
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
                    <span className={`inline-block mt-3 text-[9px] font-extrabold uppercase px-2.5 py-0.5 rounded-full animate-pulse ${getDailyGimmickBadgeClass(dailyChallenge?.gimmickType)}`}>
                      {dailyChallenge?.title ?? "블라인드"} : {(dailyGimmickStartMs / 1000).toFixed(1)}초부터 발동
                    </span>
                  </div>
                )}
              </div>

              {/* Main Action trigger button */}
              <div className="space-y-4">
                {game.gameMode === "ranking" && (game.bootstrap?.playerState.remainingTickets ?? 0) <= 0 ? (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    transition={spring}
                    onClick={() => {
                      activateAudio();
                      playSound("tap");
                      void game.claimShareTicket();
                    }}
                    className="clay-button-blue cursor-pointer flex items-center justify-center gap-2"
                  >
                    <span>공유하기</span>
                    <span className="flex items-center gap-1 bg-white/10 px-2 py-0.5 rounded-full text-xs font-bold border border-white/15">
                      <span>🎟️</span>
                      <span>+1</span>
                    </span>
                  </motion.button>
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.96 }}
                    onClick={handlePointerDown}
                    disabled={game.gameState === "STARTING"}
                    className="clay-button-blue cursor-pointer disabled:pointer-events-none"
                  >
                    게임 시작하기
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
                  timerText={playingTimerText}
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
                  onClick={handleStopRound}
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
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-bold tracking-widest text-[#858594] uppercase">Leaderboard</p>
                  <h2 className="text-2xl font-black">실시간 전광판</h2>
                </div>
                <button
                  onClick={() => {
                    playSound("tap");
                    game.closeRanking();
                  }}
                  aria-label="랭킹 닫기"
                  className="h-11 w-11 rounded-full bg-white/5 hover:bg-white/10 text-xl font-bold flex items-center justify-center transition-all cursor-pointer"
                >
                  ×
                </button>
              </div>

              {/* Leaderboard sub-tabs */}
              <div className="grid grid-cols-4 gap-1 rounded-2xl bg-black/45 p-1 mb-4 border border-white/5">
                {(["daily", "weekly", "monthly", "alltime"] as const).map((tab) => {
                  const labels = { daily: "일일", weekly: "주간", monthly: "월간", alltime: "통산" };
                  return (
                    <button
                      key={tab}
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

              {/* Leaderboard Entries List */}
              <ol className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1 pb-4">
                {game.bootstrap?.leaderboard.entries.map((entry) => {
                  const isTopRank = entry.rank <= 3;
                  const rankColors = entry.rank === 1 ? "text-amber-300" : entry.rank === 2 ? "text-slate-300" : entry.rank === 3 ? "text-orange-300" : "text-[#777784]";
                  const boxStyle = isTopRank
                    ? "border-white/10 bg-gradient-to-r from-white/[0.04] to-transparent"
                    : "border-white/5 bg-white/[0.01]";

                  return (
                    <li key={`${entry.rank}-${entry.userId}`} className={`flex items-center gap-3 rounded-2xl px-4 py-3.5 border ${boxStyle}`}>
                      <span className={`w-6 text-center text-lg font-black ${rankColors}`}>{entry.rank}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold text-white text-sm">{entry.userId}</p>
                        {entry.equippedTitle && (
                          <p 
                            className="truncate text-[10px] mt-0.5 font-bold" 
                            style={{ color: game.getTitleColor(entry.equippedTitle) }}
                          >
                            {entry.equippedTitle}
                          </p>
                        )}
                      </div>
                      <span className="font-mono font-bold text-sm tabular-nums text-white">
                        {activeRankTab === "daily" ? (
                          <>
                            {(entry.scoreMs / 1000).toFixed(3)}
                            <small className="ml-0.5 text-[#777784] text-xs">초</small>
                          </>
                        ) : (
                          <>
                            {Math.round(entry.scoreMs)}
                            <small className="ml-0.5 text-[#777784] text-xs">pt</small>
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

    </div>
  );
}
