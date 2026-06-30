import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { createAuthenticationToken, shareForTicketReward } from "../bridge/toss";
import { resolveServerWebSocketUrl, TimingSocket } from "../network/TimingSocket";
import { messageTypes, type BootstrapPayload, type RoundResultPayload, type RoundStartedPayload, type LeaderboardPayload } from "../protocol";
import {
  createFallbackBootstrap,
  createFallbackDailyChallenge,
  createFallbackLeaderboard,
} from "./fallbackData";
import {
  calculateStageStars,
  resolveCurrentStageId,
} from "./progressionRules";
import { transitionGameState, type GameEvent, type GameState } from "./stateMachine";
import { mapLocalTitleIdToServerAchievementId, type Title } from "./titleCatalog";
import {
  isClientFallbackEnabled,
  readEquippedTitle,
  readFallbackTickets,
  readPoints,
  readStars,
  writeEquippedTitle,
  writeFallbackTickets,
  writeStars,
} from "./clientStateStore";
import type { Stage, World } from "./stageTypes";
import { useRoundTimer } from "./useRoundTimer";
import { useStageCatalog } from "./useStageCatalog";
import { useTitleCatalog } from "./useTitleCatalog";

export type { Stage, World } from "./stageTypes";

export interface TimingGameModel {
  gameState: GameState;
  connected: boolean;
  bootstrap?: BootstrapPayload;
  activeRound?: RoundStartedPayload;
  result?: RoundResultPayload;
  elapsedMs: number;
  blind: boolean;
  gimmickActive: boolean;
  gimmickType: string;
  gimmickStartMs: number;
  error?: string;
  startRound: () => void;
  stopRound: () => void;
  retry: () => void;
  openRanking: () => void;
  closeRanking: () => void;
  claimShareTicket: () => Promise<void>;
  gameMode: "ranking" | "story";
  selectedStage: number; // stageId, e.g. 101
  goHome: () => void;
  goStorySelect: () => void;
  selectMode: (mode: "ranking" | "story", stage?: number) => void;
  loadLeaderboard: (leaderboardId?: string, overrideTitle?: string) => void;
  
  equippedTitle: string;
  equipTitle: (title: string, titleId?: string) => void;
  
  worlds: World[];
  selectedStageDetails?: Stage;
  stars: Record<number, number>; // stageId -> stars count (1-3)
  currentStageId: number;
  points: number;
  titles: Title[];
  getTitleColor: (titleName?: string) => string;
}

export function useTimingGame(): TimingGameModel {
  const [gameState, dispatch] = useReducer(
    (state: GameState, event: GameEvent) => transitionGameState(state, event),
    "HOME" // Start on HOME screen for a cleaner initial UX!
  );

  const [connected, setConnected] = useState(false);
  const [serverBootstrap, setServerBootstrap] = useState<BootstrapPayload>();
  const [activeRound, setActiveRound] = useState<RoundStartedPayload>();
  const [result, setResult] = useState<RoundResultPayload>();
  const [error, setError] = useState<string>();
  const socketRef = useRef<TimingSocket | undefined>(undefined);
  const pendingStartRef = useRef<{ gameMode: "ranking" | "story"; selectedStage: number } | undefined>(undefined);
  const startTimeout = useRef<number | undefined>(undefined);
  const serverStartedAtUnixMs = useRef<number | undefined>(undefined);
  const startTimeRef = useRef<number>(0);
  const gameStateRef = useRef<GameState>("HOME");
  const gameModeRef = useRef<"ranking" | "story">("story");
  const selectedStageRef = useRef(101);
  const selectedStageDetailsRef = useRef<Stage | undefined>(undefined);
  const starsRef = useRef<Record<number, number>>({});
  const pointsRef = useRef(0);
  const activeLeaderboardIdRef = useRef("daily");

  const [gameMode, setGameMode] = useState<"ranking" | "story">("story");
  const [selectedStage, setSelectedStage] = useState<number>(101); // Default to stage 101

  const [activeLeaderboardId, setActiveLeaderboardId] = useState<string>("daily");

  const [equippedTitle, setEquippedTitle] = useState<string>(() => readEquippedTitle());
  const { titles, getTitleColor } = useTitleCatalog();
  const { worlds, selectedStageDetails } = useStageCatalog(selectedStage, setSelectedStage);
  const [stars, setStars] = useState<Record<number, number>>(() => readStars());
  const [points, setPoints] = useState<number>(() => readPoints());
  const [tickets, setTickets] = useState<number>(() => readFallbackTickets());

  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload>(() => {
    return createFallbackLeaderboard("daily", readEquippedTitle(), readPoints());
  });

  const fallbackBootstrap: BootstrapPayload = useMemo(() => {
    return createFallbackBootstrap({ tickets, leaderboard, equippedTitle, points });
  }, [tickets, leaderboard, equippedTitle, points]);

  const bootstrap = serverBootstrap ?? fallbackBootstrap;
  const { elapsedMs, setElapsedMs } = useRoundTimer({
    gameState,
    activeRound,
    socketRef,
    serverStartedAtUnixMs,
    startTimeRef,
  });

  useEffect(() => {
    gameStateRef.current = gameState;
    gameModeRef.current = gameMode;
    selectedStageRef.current = selectedStage;
    selectedStageDetailsRef.current = selectedStageDetails;
    starsRef.current = stars;
    pointsRef.current = points;
    activeLeaderboardIdRef.current = activeLeaderboardId;
  }, [gameState, gameMode, selectedStage, selectedStageDetails, stars, points, activeLeaderboardId]);

  const applyRoundResultProgress = useCallback((payload: RoundResultPayload) => {
    const mode = payload.gameMode === "story" ? "story" : gameModeRef.current;
    const stage = selectedStageDetailsRef.current;
    const stageId = payload.stageId ?? selectedStageRef.current;
    const score = payload.scoreMs;

    if (mode === "story" && stage) {
      const starCount = calculateStageStars(score, stage);
      const nextStars = {
        ...starsRef.current,
        [stageId]: Math.max(starsRef.current[stageId] ?? 0, starCount),
      };
      starsRef.current = nextStars;
      setStars(nextStars);
      writeStars(nextStars);
      return;
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    const socket = new TimingSocket(resolveServerWebSocketUrl());
    socketRef.current = socket;

    const updateServerBootstrap = (update: (current: BootstrapPayload) => BootstrapPayload) => {
      setServerBootstrap(current => current ? update(current) : current);
    };

    const unsubscribers = [
      socket.on(messageTypes.bootstrap, payload => {
        if (disposed) return;
        setServerBootstrap(payload);
        setLeaderboard(payload.leaderboard);
        setTickets(payload.playerState.remainingTickets);
        const alltimePoints = Math.round(payload.playerState.alltimePoints ?? pointsRef.current);
        pointsRef.current = alltimePoints;
        setPoints(alltimePoints);
        const title = payload.achievementProfile.equippedTitle ?? payload.playerState.equippedTitle;
        if (title) {
          setEquippedTitle(title);
          writeEquippedTitle(title);
        }
      }),
      socket.on(messageTypes.leaderboard, payload => {
        if (disposed) return;
        setLeaderboard(payload);
        updateServerBootstrap(current => ({ ...current, leaderboard: payload }));
      }),
      socket.on(messageTypes.roundStarted, payload => {
        if (disposed) return;

        window.clearTimeout(startTimeout.current);
        pendingStartRef.current = undefined;
        serverStartedAtUnixMs.current = payload.startedAtUnixMs;
        startTimeRef.current = performance.now();
        setActiveRound(payload);
        setResult(undefined);
        setElapsedMs(0);
        setError(undefined);
        updateServerBootstrap(current => ({
          ...current,
          playerState: {
            ...current.playerState,
            remainingTickets: payload.remainingTickets,
            seasonId: payload.seasonId,
          },
        }));

        setElapsedMs(Math.max(0, socket.estimatedServerUnixMs - payload.startedAtUnixMs));
        dispatch("ROUND_STARTED");
      }),
      socket.on(messageTypes.roundResult, payload => {
        if (disposed) return;

        window.clearTimeout(startTimeout.current);
        serverStartedAtUnixMs.current = undefined;
        applyRoundResultProgress(payload);
        if (payload.remainingTickets !== undefined) {
          setTickets(payload.remainingTickets);
          updateServerBootstrap(current => ({
            ...current,
            playerState: {
              ...current.playerState,
              remainingTickets: payload.remainingTickets!,
            },
          }));
        }
        setResult(payload);
        setActiveRound(undefined);
        setError(undefined);
        dispatch("ROUND_RESULT");
        socket.getBootstrap(100, activeLeaderboardIdRef.current);
      }),
      socket.on(messageTypes.shareRewardGranted, payload => {
        if (disposed) return;

        setTickets(payload.remainingTickets);
        updateServerBootstrap(current => ({
          ...current,
          playerState: {
            ...current.playerState,
            dayId: payload.dayId,
            remainingTickets: payload.remainingTickets,
            shareBonusTicketsGrantedToday: payload.shareBonusTicketsGrantedToday,
          },
        }));
      }),
      socket.on(messageTypes.titleEquipped, payload => {
        if (disposed) return;

        setEquippedTitle(payload.title);
        writeEquippedTitle(payload.title);
        updateServerBootstrap(current => ({
          ...current,
          playerState: {
            ...current.playerState,
            equippedTitle: payload.title,
          },
          achievementProfile: {
            ...current.achievementProfile,
            equippedAchievementId: payload.achievementId,
            equippedTitle: payload.title,
          },
        }));
      }),
      socket.on(messageTypes.error, payload => {
        if (disposed) return;

        pendingStartRef.current = undefined;
        setError(payload.message);
        if (gameStateRef.current === "STARTING" || gameStateRef.current === "CALCULATING") {
          dispatch("FAILURE");
        }
      }),
    ];

    void (async () => {
      try {
        const token = await createAuthenticationToken();
        if (disposed) return;

        await socket.connect(token);
        if (disposed) return;

        setConnected(true);
        setError(undefined);
        socket.getBootstrap(100, activeLeaderboardIdRef.current);
        const pendingStart = pendingStartRef.current;
        if (pendingStart) {
          socket.startRound(
            pendingStart.gameMode === "ranking" ? "daily" : "story",
            pendingStart.gameMode === "story" ? pendingStart.selectedStage : undefined,
          );
        }
      } catch (err) {
        if (disposed) return;
        pendingStartRef.current = undefined;
        setConnected(false);
        setError(err instanceof Error ? err.message : "서버 연결에 실패했습니다.");
        if (gameStateRef.current === "STARTING") {
          dispatch("FAILURE");
        }
      }
    })();

    return () => {
      disposed = true;
      window.clearTimeout(startTimeout.current);
      unsubscribers.forEach(unsubscribe => unsubscribe());
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = undefined;
      }
      setConnected(false);
    };
  }, [applyRoundResultProgress]);

  const loadLeaderboard = useCallback((leaderboardId?: string, overrideTitle?: string) => {
    const id = leaderboardId ?? activeLeaderboardId;
    if (leaderboardId && leaderboardId !== activeLeaderboardId) {
      setActiveLeaderboardId(leaderboardId);
    }

    const socket = socketRef.current;
    if (connected && socket) {
      try {
        socket.getLeaderboard(100, id);
      } catch (err) {
        setError(err instanceof Error ? err.message : "랭킹을 불러오지 못했습니다.");
      }
      return;
    }

    const titleToUse = overrideTitle !== undefined ? overrideTitle : readEquippedTitle();
    setLeaderboard(createFallbackLeaderboard(id, titleToUse, pointsRef.current));
  }, [connected, activeLeaderboardId]);

  const equipTitle = useCallback((title: string, titleId?: string) => {
    const socket = socketRef.current;
    const serverAchievementId = titleId ? mapLocalTitleIdToServerAchievementId(titleId) : undefined;
    if (connected && socket && serverAchievementId) {
      try {
        socket.equipTitle(serverAchievementId);
      } catch (err) {
        setError(err instanceof Error ? err.message : "칭호를 장착하지 못했습니다.");
      }
      return;
    }

    setEquippedTitle(title);
    writeEquippedTitle(title);
    loadLeaderboard(activeLeaderboardId, title);
  }, [activeLeaderboardId, connected, loadLeaderboard]);

  const startRound = useCallback(() => {
    if (gameState !== "READY" && gameState !== "RESULT") return;

    const socket = socketRef.current;
    if (!connected || !socket) {
      pendingStartRef.current = { gameMode, selectedStage };
      setError(undefined);
      setResult(undefined);
      dispatch("START_REQUESTED");
      return;
    }
    
    if (gameMode === "ranking" && (bootstrap.playerState.remainingTickets ?? 0) <= 0) {
      setError("오늘의 플레이 티켓을 모두 사용했어요.");
      return;
    }

    setError(undefined);
    setResult(undefined);
    dispatch("START_REQUESTED");

    try {
      socket.startRound(gameMode === "ranking" ? "daily" : "story", gameMode === "story" ? selectedStage : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "게임 시작 요청을 보내지 못했습니다.");
      dispatch("FAILURE");
    }
  }, [bootstrap.playerState.remainingTickets, connected, gameMode, gameState, selectedStage]);

  const stopRound = useCallback(() => {
    if (gameState !== "PLAYING" || !activeRound) return;

    const socket = socketRef.current;
    if (!connected || !socket) {
      setError("서버 연결이 준비되지 않았습니다.");
      return;
    }

    dispatch("STOP_REQUESTED");

    try {
      socket.stopRound(activeRound.roundId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "정지 요청을 보내지 못했습니다.");
      dispatch("FAILURE");
    }
  }, [activeRound, connected, gameState]);


  const retry = useCallback(() => {
    startRound();
  }, [startRound]);

  const claimShareTicket = useCallback(async () => {
    setError(undefined);

    let receiptToken: string;
    try {
      receiptToken = await shareForTicketReward();
    } catch (err) {
      setError(err instanceof Error ? err.message : "공유 보상을 처리하지 못했습니다.");
      return;
    }

    const socket = socketRef.current;
    if (connected && socket) {
      try {
        socket.claimShareReward(receiptToken);
      } catch (err) {
        setError(err instanceof Error ? err.message : "공유 보상 요청을 보내지 못했습니다.");
      }
      return;
    }

    if (!isClientFallbackEnabled()) {
      setError("서버 연결 후 이용할 수 있어요.");
      return;
    }

    const nextTickets = tickets + 1;
    setTickets(nextTickets);
    writeFallbackTickets(nextTickets);
  }, [connected, tickets]);

  const goHome = useCallback(() => {
    dispatch("GO_HOME");
  }, []);

  const goStorySelect = useCallback(() => {
    dispatch("GO_STORY_SELECT");
  }, []);

  const selectMode = useCallback((mode: "ranking" | "story", stage?: number) => {
    setGameMode(mode);
    if (mode === "story") {
      if (stage !== undefined) {
        setSelectedStage(stage);
        dispatch("SELECT_MODE"); // Transition to READY (game screen)
      } else {
        dispatch("GO_STORY_SELECT"); // Transition to STORY_SELECT (stage list)
      }
    } else {
      dispatch("SELECT_MODE"); // Transition to READY (daily ranking game screen)
    }
    loadLeaderboard("daily");
  }, [loadLeaderboard]);

  const dailyChallenge = bootstrap.dailyChallenge ?? createFallbackDailyChallenge();
  const roundGimmickType =
    activeRound?.gimmickType ??
    (gameMode === "ranking" ? dailyChallenge.gimmickType : selectedStageDetails?.gimmickType) ??
    "None";
  const roundGimmickStartMs =
    activeRound?.gimmickStartMs ??
    activeRound?.blindStartMs ??
    (gameMode === "ranking" ? dailyChallenge.gimmickStartMs : selectedStageDetails?.blindStartMs) ??
    3000;
  const blindStartMs = activeRound?.blindStartMs ?? dailyChallenge.blindStartMs ?? 3000;
  const isDailyRound = activeRound?.gameMode === "daily" || gameMode === "ranking";
  const isGimmickActive = gameState === "PLAYING" && elapsedMs >= roundGimmickStartMs;
  const isStoryBlindGimmick = roundGimmickType === "Blind" || roundGimmickType === "TotalDarkness";
  const isBlind = gameState === "PLAYING" && (
    isDailyRound
      ? roundGimmickType === "DailyBlind" && elapsedMs >= blindStartMs
      : isStoryBlindGimmick && elapsedMs >= blindStartMs
  );

  const currentStageId = useMemo(() => {
    return resolveCurrentStageId(worlds, stars);
  }, [worlds, stars]);

  return {
    gameState,
    connected,
    bootstrap,
    activeRound,
    result,
    elapsedMs,
    blind: isBlind,
    gimmickActive: isGimmickActive,
    gimmickType: roundGimmickType,
    gimmickStartMs: roundGimmickStartMs,
    error,
    startRound,
    stopRound,
    retry,
    openRanking: () => dispatch("OPEN_RANKING"),
    closeRanking: () => dispatch("CLOSE_RANKING"),
    claimShareTicket,
    gameMode,
    selectedStage,
    goHome,
    goStorySelect,
    selectMode,
    loadLeaderboard,
    
    // Dynamic binding fields
    worlds,
    selectedStageDetails,
    stars,
    currentStageId,
    equippedTitle,
    equipTitle,
    points,
    titles,
    getTitleColor
  };
}
