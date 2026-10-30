import { isPagedLeaderboard, leaderboardPageSize, LeaderboardChangedError, loadNextLeaderboardPage,
  matchesLeaderboard, type LeaderboardPageError } from "./leaderboardPagination";
import { isLiveLeaderboardTab, isNewDailyLeaderboardEntry, mergeLeaderboardRefresh, shouldRefreshLiveLeaderboard } from "./liveLeaderboard";
import { isIosApp } from "../platform/runtime";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import {
  clearPendingContactsViralRewardClaim,
  createAuthenticationToken,
  isShareTicketRewardEnabled,
  readPendingContactsViralRewardClaim,
  shareForTicketReward,
} from "../bridge/toss";
import {
  clearPendingRankingTicketAdRewardClaim,
  createPendingRankingTicketAdRewardClaim,
  isRankingTicketRewardedAdAvailable,
  RankingTicketRewardedAdController,
  readPendingRankingTicketAdRewardRecord,
  type RewardedAdRecoveryContext,
  type RewardedAdStatus,
} from "../bridge/rewardedAd";
import {
  createSerializedFullScreenAdLoadBridge,
} from "../bridge/fullScreenAdLoadCoordinator";
import { StoryInterstitialAdController } from "../bridge/storyInterstitialAd";
import {
  isEligibleRankingPromotionRound,
  RankingPromotionRewardController,
  RANKING_PROMOTION_AMOUNT,
  resolveRankingPromotionCode,
  type RankingPromotionClaimOutcome,
  type RankingPromotionClaimStatus,
} from "../bridge/promotionReward";
import {
  resolveServerWebSocketUrl,
  TimingSocket,
  TimingSocketError,
  type TimingSocketConnectionState,
} from "../network/TimingSocket";
import {
  hasActiveGimmick,
  messageTypes,
  type BootstrapPayload,
  type ClaimAdRewardPayload,
  type DailyRankingPointPolicyPayload,
  type LeaderboardPayload,
  type RoundResultPayload,
  type RoundStartedPayload,
  type StageProgressPayload,
} from "../protocol";
import {
  readSoundEnabled,
  resumeAudioAfterForeground,
  suspendAudioForBackground,
} from "../sound/soundEffects";
import {
  recordClientTelemetry,
  type ClientTelemetryFields,
} from "../telemetry";
import {
  createFallbackBootstrap,
  createFallbackDailyChallenge,
  createFallbackLeaderboard,
} from "./fallbackData";
import {
  calculateStageStars,
  clampStoryStageIdToCatalog,
  isStoryStageSelectable,
  resolveCurrentStageId,
} from "./progressionRules";
import {
  closeRankingEvent,
  transitionGameState,
  type GameEvent,
  type GameState,
  type RankingReturnState,
} from "./stateMachine";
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
import {
  canClaimAdTicketReward,
  canClaimShareTicketReward,
  RANKING_AD_TICKET_DAILY_LIMIT,
  resolveAdOpportunityIndex,
  resolveNewAdShowPolicy,
  resolveResumedAdOpportunityIndex,
  SHARE_TICKET_DAILY_LIMIT,
  shouldPreloadAdAfterClaimSuccess,
  shouldRetryUnavailableAdAtRewardGate,
} from "./ticketRules";
import { isRankingTicketRewardWindowOpen } from "./rankingTicketRewardActions";
import {
  isStoryInterstitialContentEligible,
  recordRewardedAdImpression,
  recordStoryInterstitialImpression,
  recordStorySuccessfulClear,
  resolveStoryInterstitialOpportunity,
  type StoryInterstitialContext,
} from "./storyInterstitialPolicy";
import { useRoundTimer } from "./useRoundTimer";
import { useStageCatalog } from "./useStageCatalog";
import { useTitleCatalog } from "./useTitleCatalog";

export type { Stage, World } from "./stageTypes";

export type RankingPromotionUiStatus =
  | "available"
  | RankingPromotionClaimStatus;

const SHARE_POST_CLOSE_CLICK_GUARD_MS = 750;

export interface TimingGameModel {
  gameState: GameState;
  authenticated: boolean;
  connected: boolean;
  connectionState: TimingSocketConnectionState;
  retryConnection: () => void;
  clockSynchronized: boolean;
  leaderboardLoading: boolean;
  leaderboardLoadingMore: boolean;
  leaderboardPageError?: LeaderboardPageError;
  loadMoreLeaderboard: () => void;
  previousRankingPeriod: boolean;
  liveRankingsAvailable: boolean;
  setPreviousRankingPeriod: (previous: boolean) => void;
  bootstrap?: BootstrapPayload;
  dailyRankingPointPolicy?: DailyRankingPointPolicyPayload;
  activeRound?: RoundStartedPayload;
  result?: RoundResultPayload;
  retryStarting: boolean;
  getElapsedMs: () => number;
  blind: boolean;
  gimmickActive: boolean;
  gimmickType: string;
  gimmickStartMs: number;
  error?: string;
  startRound: () => void;
  stopRound: (inputAtPerformanceMs?: number) => void;
  retry: () => void;
  openRanking: () => void;
  closeRanking: () => void;
  claimShareTicket: () => Promise<void>;
  canClaimShareTicket: boolean;
  shareTicketClaiming: boolean;
  shareTicketRewardPending: boolean;
  nativeShareOpen: boolean;
  shareInteractionLocked: boolean;
  claimAdTicket: () => Promise<void>;
  canClaimAdTicket: boolean;
  adTicketClaiming: boolean;
  adTicketStatus: RewardedAdStatus;
  adTicketRewardPending: boolean;
  recordAlternativeRewardSheetOpened: () => void;
  rankingPromotionEnabled: boolean;
  rankingPromotionAmount: number;
  rankingPromotionStatus: RankingPromotionUiStatus;
  rankingPromotionOutcome?: RankingPromotionClaimOutcome;
  rankingPromotionClaimRoundId?: string;
  retryRankingPromotion: () => void;
  gameMode: "ranking" | "story";
  selectedStage: number; // stageId, e.g. 101
  goHome: () => void;
  goStorySelect: () => void;
  selectMode: (mode: "ranking" | "story", stage?: number) => void;
  advanceToNextStoryStage: (stage: number) => Promise<void>;
  loadLeaderboard: (leaderboardId?: string, overrideTitle?: string) => void;
  
  equippedTitle: string;
  equipTitle: (title: string, titleId?: string) => void;
  
  worlds: World[];
  selectedStageDetails?: Stage;
  stars: Record<number, number>; // stageId -> stars count (1-3)
  currentStageId: number;
  points: number;
  titles: Title[];
  titleCatalogState: "loading" | "ready" | "error";
  getTitleColor: (titleName?: string) => string;
}

export function useTimingGame(): TimingGameModel {
  const [gameState, dispatch] = useReducer(
    (state: GameState, event: GameEvent) => transitionGameState(state, event),
    "HOME" // Start on HOME screen for a cleaner initial UX!
  );

  const [connected, setConnected] = useState(false);
  const [connectionState, setConnectionState] = useState<TimingSocketConnectionState>("connecting");
  const [clockSynchronized, setClockSynchronized] = useState(false);
  const [serverBootstrap, setServerBootstrap] = useState<BootstrapPayload>();
  const [activeRound, setActiveRound] = useState<RoundStartedPayload>();
  const activeRoundRef = useRef<RoundStartedPayload | undefined>(undefined);
  const activeRoundDayIdRef = useRef<string | undefined>(undefined);
  const [result, setResult] = useState<RoundResultPayload>();
  const [error, setError] = useState<string>();
  const socketRef = useRef<TimingSocket | undefined>(undefined);
  const refreshSessionRef =
    useRef<((refreshClock: boolean) => Promise<void>) | undefined>(undefined);
  const startOriginRef = useRef<"READY" | "RESULT">("READY");
  const pendingStartRef = useRef<{ gameMode: "ranking" | "story"; selectedStage: number } | undefined>(undefined);
  const startRequestInFlightRef = useRef(false);
  const scheduledStartTimeout = useRef<number | undefined>(undefined);
  const serverStartedAtUnixMs = useRef<number | undefined>(undefined);
  const startTimeRef = useRef<number>(0);
  const roundStartRequestedAtRef = useRef<number | undefined>(undefined);
  const roundStopRequestedAtRef = useRef<number | undefined>(undefined);
  const roundStopClientElapsedMsRef = useRef<number | undefined>(undefined);
  const gameStateRef = useRef<GameState>("HOME");
  const gameModeRef = useRef<"ranking" | "story">("story");
  const selectedStageRef = useRef(101);
  const selectedStageDetailsRef = useRef<Stage | undefined>(undefined);
  const starsRef = useRef<Record<number, number>>({});
  const pointsRef = useRef(0);
  const activeLeaderboardIdRef = useRef("daily");
  const leaderboardRequestRef = useRef(0);
  const leaderboardRequestPendingRef = useRef(false);
  const leaderboardRef = useRef<LeaderboardPayload | undefined>(undefined);
  const newDailyEntrySeasonIdRef = useRef<string | undefined>(undefined);
  const previousRankingPeriodRef = useRef(false);
  const liveRankingCapabilityRef = useRef<boolean | undefined>(undefined);
  const dayIdRef = useRef<string | undefined>(undefined);
  const authenticatedUserIdRef = useRef<string | undefined>(undefined);
  const rankingReturnStateRef = useRef<RankingReturnState>("HOME");
  const rewardActionInFlightRef = useRef<"share" | "ad" | undefined>(undefined);
  const shareClaimInFlightRef = useRef(false);
  const shareRewardAbortControllerRef = useRef<AbortController | undefined>(undefined);
  const nativeShareOpenRef = useRef(false);
  const shareInteractionLockedRef = useRef(false);
  const shareInteractionBlockedUntilRef = useRef(0);
  const shareInteractionGuardTimeoutRef = useRef<number | undefined>(undefined);
  const rewardedAdControllerRef = useRef<RankingTicketRewardedAdController | undefined>(undefined);
  const storyInterstitialAdControllerRef =
    useRef<StoryInterstitialAdController | undefined>(undefined);
  const serializedFullScreenAdLoadBridge = useMemo(
    () => createSerializedFullScreenAdLoadBridge(),
    [],
  );
  const storyInterstitialTransitionInFlightRef = useRef(false);
  const pendingAdRewardClaimRef = useRef<ClaimAdRewardPayload | undefined>(undefined);
  const pendingAdRewardOpportunityIndexRef = useRef<number | undefined>(undefined);
  const adClaimInFlightRef = useRef(false);
  const adRewardAbortControllerRef = useRef<AbortController | undefined>(undefined);
  const rewardedAdFunnelStepSignaturesRef = useRef(new Set<string>());
  const rewardedAdReloadOpportunitySignaturesRef = useRef(new Set<string>());
  const maximumAdBonusTicketsRef = useRef(0);
  const rankingPromotionTelemetrySignatureRef = useRef<string | undefined>(undefined);
  const rankingPromotionLateOutcomeObserverRef =
    useRef<((outcome: RankingPromotionClaimOutcome) => void) | undefined>(
      undefined,
    );
  const rankingPromotionCodeRef = useRef(resolveRankingPromotionCode());
  const rankingPromotionStatusRef = useRef<RankingPromotionUiStatus>(
    rankingPromotionCodeRef.current ? "available" : "disabled",
  );
  const rankingPromotionControllerRef =
    useRef<RankingPromotionRewardController | undefined>(undefined);
  if (!rankingPromotionControllerRef.current) {
    rankingPromotionControllerRef.current = new RankingPromotionRewardController({
      onLateOutcome: outcome =>
        rankingPromotionLateOutcomeObserverRef.current?.(outcome),
    });
  }

  const [gameMode, setGameMode] = useState<"ranking" | "story">("story");
  const [selectedStage, setSelectedStage] = useState<number>(101); // Default to stage 101
  const [authenticatedUserId, setAuthenticatedUserId] = useState<string>();

  const [activeLeaderboardId, setActiveLeaderboardId] = useState<string>("daily");
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardLoadingMore, setLeaderboardLoadingMore] = useState(false);
  const [leaderboardPageError, setLeaderboardPageError] = useState<LeaderboardPageError>();
  const [previousRankingPeriod, setPreviousRankingPeriodState] = useState(false);
  const [liveRankingsAvailable, setLiveRankingsAvailable] = useState(false);

  const [equippedTitle, setEquippedTitle] = useState<string>(() => readEquippedTitle());
  const { titles, titleCatalogState, getTitleColor } = useTitleCatalog();
  const { worlds, selectedStageDetails } = useStageCatalog(selectedStage, setSelectedStage);
  const [stars, setStars] = useState<Record<number, number>>(() => readStars());
  const [serverHighestUnlockedStageId, setServerHighestUnlockedStageId] = useState<number>();
  const [points, setPoints] = useState<number>(() => readPoints());
  const [tickets, setTickets] = useState<number>(() => readFallbackTickets());
  const [fallbackShareBonusCount, setFallbackShareBonusCount] = useState(0);
  const [shareTicketClaiming, setShareTicketClaiming] = useState(false);
  const [shareTicketRewardPending, setShareTicketRewardPending] = useState(false);
  const [nativeShareOpen, setNativeShareOpen] = useState(false);
  const [shareInteractionLocked, setShareInteractionLocked] = useState(false);
  const [adTicketClaiming, setAdTicketClaiming] = useState(false);
  const [adTicketStatus, setAdTicketStatus] = useState<RewardedAdStatus>("disabled");
  const [adTicketRewardPending, setAdTicketRewardPending] = useState(false);
  const [rankingPromotionStatus, setRankingPromotionStatus] =
    useState<RankingPromotionUiStatus>(rankingPromotionStatusRef.current);
  const [rankingPromotionOutcome, setRankingPromotionOutcome] =
    useState<RankingPromotionClaimOutcome>();
  const rankingPromotionOutcomeRef =
    useRef<RankingPromotionClaimOutcome | undefined>(undefined);
  const [rankingPromotionClaimRoundId, setRankingPromotionClaimRoundId] =
    useState<string>();

  const [leaderboard, setLeaderboard] = useState<LeaderboardPayload>(() => {
    return createFallbackLeaderboard("daily", readEquippedTitle(), readPoints());
  });

  const fallbackBootstrap: BootstrapPayload = useMemo(() => {
    const payload = createFallbackBootstrap({ tickets, leaderboard, equippedTitle, points });
    payload.playerState.shareBonusTicketsGrantedToday = fallbackShareBonusCount;
    return payload;
  }, [tickets, leaderboard, equippedTitle, points, fallbackShareBonusCount]);

  const bootstrap = serverBootstrap ?? fallbackBootstrap;
  maximumAdBonusTicketsRef.current =
    bootstrap.playerState.maximumAdBonusTickets ??
    RANKING_AD_TICKET_DAILY_LIMIT;
  const recordRewardedAdOpportunityStep = useCallback((
    step: string,
    fields: ClientTelemetryFields = {},
  ) => {
    const playerState = serverBootstrap?.playerState;
    if (!playerState) return;

    const signature = [
      playerState.dayId,
      playerState.adBonusTicketsGrantedToday ?? 0,
      step,
    ].join(":");
    if (rewardedAdFunnelStepSignaturesRef.current.has(signature)) return;
    rewardedAdFunnelStepSignaturesRef.current.add(signature);
    const adBonusTicketsGrantedToday =
      playerState.adBonusTicketsGrantedToday ?? 0;
    const maximumAdBonusTickets =
      playerState.maximumAdBonusTickets ?? RANKING_AD_TICKET_DAILY_LIMIT;
    recordClientTelemetry("rewarded_ad_funnel", {
      step,
      adOpportunityIndex: resolveAdOpportunityIndex(
        adBonusTicketsGrantedToday,
        {
          maximumAdBonusTickets,
          rewardPending: fields.rewardPending === true,
        },
      ),
      adBonusTicketsGrantedToday,
      maximumAdBonusTickets,
      ...fields,
    });
  }, [
    serverBootstrap?.playerState.adBonusTicketsGrantedToday,
    serverBootstrap?.playerState.dayId,
    serverBootstrap?.playerState.maximumAdBonusTickets,
  ]);

  const scheduleShareInteractionUnlock = useCallback(() => {
    window.clearTimeout(shareInteractionGuardTimeoutRef.current);
    shareInteractionGuardTimeoutRef.current = undefined;

    if (nativeShareOpenRef.current || shareClaimInFlightRef.current) {
      shareInteractionLockedRef.current = true;
      setShareInteractionLocked(true);
      return;
    }

    const remainingGuardMs = shareInteractionBlockedUntilRef.current - Date.now();
    if (remainingGuardMs <= 0) {
      shareInteractionLockedRef.current = false;
      setShareInteractionLocked(false);
      return;
    }

    shareInteractionLockedRef.current = true;
    setShareInteractionLocked(true);
    shareInteractionGuardTimeoutRef.current = window.setTimeout(() => {
      shareInteractionGuardTimeoutRef.current = undefined;
      if (nativeShareOpenRef.current || shareClaimInFlightRef.current) return;
      if (Date.now() < shareInteractionBlockedUntilRef.current) return;
      shareInteractionLockedRef.current = false;
      setShareInteractionLocked(false);
    }, Math.ceil(remainingGuardMs) + 16);
  }, []);

  const handleNativeShareOpenChange = useCallback((isOpen: boolean) => {
    nativeShareOpenRef.current = isOpen;
    setNativeShareOpen(isOpen);

    if (isOpen) {
      window.clearTimeout(shareInteractionGuardTimeoutRef.current);
      shareInteractionGuardTimeoutRef.current = undefined;
      shareInteractionBlockedUntilRef.current = Number.POSITIVE_INFINITY;
      shareInteractionLockedRef.current = true;
      setShareInteractionLocked(true);
      return;
    }

    shareInteractionBlockedUntilRef.current =
      Date.now() + SHARE_POST_CLOSE_CLICK_GUARD_MS;
    scheduleShareInteractionUnlock();
  }, [scheduleShareInteractionUnlock]);

  const isShareInteractionBlocked = useCallback(() => {
    return nativeShareOpenRef.current ||
      shareClaimInFlightRef.current ||
      rewardActionInFlightRef.current === "share" ||
      shareInteractionLockedRef.current ||
      Date.now() < shareInteractionBlockedUntilRef.current;
  }, []);

  const isGameplayInteractionBlocked = useCallback(() => {
    return (
      isShareInteractionBlocked() ||
      Boolean(rewardActionInFlightRef.current) ||
      adClaimInFlightRef.current ||
      rewardedAdControllerRef.current?.currentStatus === "showing" ||
      storyInterstitialTransitionInFlightRef.current ||
      storyInterstitialAdControllerRef.current?.currentStatus === "showing"
    );
  }, [isShareInteractionBlocked]);

  const isRewardClaimWindowOpen = useCallback(() => {
    return isRankingTicketRewardWindowOpen({
      gameMode: gameModeRef.current,
      gameState: gameStateRef.current,
      hasActiveRound: Boolean(activeRoundRef.current),
      hasPendingStart: Boolean(pendingStartRef.current),
      hasScheduledStart: Boolean(
        scheduledStartTimeout.current || serverStartedAtUnixMs.current,
      ),
      startRequestInFlight: startRequestInFlightRef.current,
    });
  }, []);

  const shareRewardAvailable =
    isShareTicketRewardEnabled() &&
    (
      (!isIosApp && import.meta.env.VITE_AUTH_MODE !== "toss") ||
      bootstrap.playerState.shareRewardEnabled === true
    );
  const shareRewardContext = useMemo(() => {
    const userId = authenticatedUserId ??
      (isClientFallbackEnabled() ? "local-fallback" : undefined);
    if (!userId || !bootstrap.playerState.dayId) return undefined;
    return { userId, dayId: bootstrap.playerState.dayId };
  }, [authenticatedUserId, bootstrap.playerState.dayId]);
  const dailyRankingPointPolicy = serverBootstrap?.dailyRankingPointPolicy ??
    (isClientFallbackEnabled() ? fallbackBootstrap.dailyRankingPointPolicy : undefined);
  const adRewardContext = useMemo<RewardedAdRecoveryContext | undefined>(() => {
    const playerState = serverBootstrap?.playerState;
    const adGroupId = playerState?.adRewardEnabled === true
      ? playerState.adRewardAdGroupId?.trim()
      : undefined;
    if (!authenticatedUserId || !playerState?.dayId || !adGroupId) return undefined;
    return {
      userId: authenticatedUserId,
      dayId: playerState.dayId,
      adGroupId,
    };
  }, [
    authenticatedUserId,
    serverBootstrap?.playerState.adRewardAdGroupId,
    serverBootstrap?.playerState.adRewardEnabled,
    serverBootstrap?.playerState.dayId,
  ]);
  const storyInterstitialContext =
    useMemo<StoryInterstitialContext | undefined>(() => {
      const playerState = serverBootstrap?.playerState;
      if (!authenticatedUserId || !playerState?.dayId) return undefined;
      return {
        userId: authenticatedUserId,
        dayId: playerState.dayId,
      };
    }, [authenticatedUserId, serverBootstrap?.playerState.dayId]);
  const storyInterstitialPolicy =
    serverBootstrap?.playerState.storyInterstitialAd;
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
  const phaseThresholdsMs = useMemo(
    () => [roundGimmickStartMs, blindStartMs],
    [blindStartMs, roundGimmickStartMs],
  );
  const {
    elapsedMs,
    getElapsedMs,
    startRoundTimer,
    freezeRoundTimer,
    resetRoundTimer,
  } = useRoundTimer({
    gameState,
    activeRound,
    startTimeRef,
    phaseThresholdsMs,
  });

  const resetActiveRound = useCallback(() => {
    window.clearTimeout(scheduledStartTimeout.current);
    scheduledStartTimeout.current = undefined;
    serverStartedAtUnixMs.current = undefined;
    activeRoundRef.current = undefined;
    roundStartRequestedAtRef.current = undefined;
    roundStopRequestedAtRef.current = undefined;
    roundStopClientElapsedMsRef.current = undefined;
    setActiveRound(undefined);
    resetRoundTimer();
  }, [resetRoundTimer]);

  const recoverGameplayFailure = useCallback(() => {
    pendingStartRef.current = undefined;
    startRequestInFlightRef.current = false;
    resetActiveRound();

    const shouldRestoreResult =
      gameStateRef.current === "STARTING" &&
      startOriginRef.current === "RESULT";
    startOriginRef.current = "READY";

    if (shouldRestoreResult) {
      gameStateRef.current = "RESULT";
      dispatch("RETRY_START_FAILED");
      return;
    }

    gameStateRef.current = "READY";
    dispatch("FAILURE");
  }, [resetActiveRound]);

  useEffect(() => {
    gameStateRef.current = gameState;
    gameModeRef.current = gameMode;
    selectedStageRef.current = selectedStage;
    selectedStageDetailsRef.current = selectedStageDetails;
    starsRef.current = stars;
    pointsRef.current = points;
    activeLeaderboardIdRef.current = activeLeaderboardId;
  }, [gameState, gameMode, selectedStage, selectedStageDetails, stars, points, activeLeaderboardId]);

  const applyServerStageProgress = useCallback((progress: StageProgressPayload) => {
    const nextStars = Object.fromEntries(
      progress.stages.map(stage => [stage.stageId, stage.maxStars]),
    ) as Record<number, number>;
    starsRef.current = nextStars;
    setStars(nextStars);
    writeStars(nextStars);
    setServerHighestUnlockedStageId(progress.highestUnlockedStageId);
  }, []);

  const applyRoundResultProgress = useCallback((payload: RoundResultPayload) => {
    if (payload.stageProgress) {
      applyServerStageProgress(payload.stageProgress);
      return;
    }

    const mode = payload.gameMode === "story" ? "story" : gameModeRef.current;
    const stage = selectedStageDetailsRef.current;
    const stageId = payload.stageId ?? selectedStageRef.current;
    const score = payload.scoreMs;

    if (mode === "story" && stage) {
      const starCount = payload.stageMaxStars ?? calculateStageStars(score, stage);
      const nextStars = {
        ...starsRef.current,
        [stageId]: Math.max(starsRef.current[stageId] ?? 0, starCount),
      };
      starsRef.current = nextStars;
      setStars(nextStars);
      writeStars(nextStars);
      return;
    }
  }, [applyServerStageProgress]);

  const commitRankingPromotionOutcome = useCallback((
    outcome: RankingPromotionClaimOutcome,
    recordTelemetry = true,
  ) => {
    if (outcome.status === "disabled" ||
      outcome.status === "notEligible" ||
      outcome.status === "notPending") {
      return;
    }

    if (outcome.source === "cache" &&
      rankingPromotionOutcomeRef.current?.source &&
      rankingPromotionOutcomeRef.current.source !== "cache") {
      rankingPromotionStatusRef.current = outcome.status;
      setRankingPromotionStatus(outcome.status);
      return;
    }

    rankingPromotionStatusRef.current = outcome.status;
    rankingPromotionOutcomeRef.current = outcome;
    setRankingPromotionStatus(outcome.status);
    setRankingPromotionOutcome(outcome);

    const signature = [
      outcome.status,
      outcome.source ?? "",
      outcome.errorCode ?? "",
      outcome.retryAtUnixMs ?? "",
    ].join(":");
    if (!recordTelemetry ||
      outcome.source === "cache" ||
      rankingPromotionTelemetrySignatureRef.current === signature) {
      return;
    }

    rankingPromotionTelemetrySignatureRef.current = signature;
    recordClientTelemetry("promotion_reward_result", {
      campaign: "ranking_first_completion",
      amount: RANKING_PROMOTION_AMOUNT,
      status: outcome.status,
      source: outcome.source,
      errorCode: outcome.errorCode,
    });
  }, []);

  useEffect(() => {
    rankingPromotionLateOutcomeObserverRef.current =
      commitRankingPromotionOutcome;
    return () => {
      rankingPromotionLateOutcomeObserverRef.current = undefined;
    };
  }, [commitRankingPromotionOutcome]);

  const requestLeaderboard = useCallback((
    socket: TimingSocket,
    id: string,
    silent = false,
  ) => {
    if (silent && leaderboardRequestPendingRef.current) return;
    const request = ++leaderboardRequestRef.current;
    leaderboardRequestPendingRef.current = true;
    setLeaderboardLoadingMore(false);
    setLeaderboardPageError(undefined);
    if (!silent) setLeaderboardLoading(true);
    const previous = leaderboardRef.current;
    const live = isIosApp && isLiveLeaderboardTab(id);
    const previousPeriod = previousRankingPeriodRef.current && id === "weekly";
    const isCurrent = () => request === leaderboardRequestRef.current && socketRef.current === socket;
    void (async () => {
      const loaded = await socket.getLeaderboard(leaderboardPageSize(id), id, 0,
        live ? { live: true, previousPeriod,
          knownRevision: silent && previous?.live && matchesLeaderboard(previous.seasonId, id) &&
            Boolean(previous.previousPeriod) === previousPeriod ? previous.revision ?? undefined : undefined } : undefined);
      if (!loaded || !isCurrent()) return;
      const complete = live ? mergeLeaderboardRefresh(previous, loaded, newDailyEntrySeasonIdRef.current) : loaded;
      if (gameStateRef.current === "RANKING" && complete.currentPlayerIsNew &&
        complete.seasonId === newDailyEntrySeasonIdRef.current) {
        newDailyEntrySeasonIdRef.current = undefined;
      }
      if (live) {
        liveRankingCapabilityRef.current = complete.live === true;
        setLiveRankingsAvailable(complete.live === true);
        if (previousPeriod && !complete.live) {
          previousRankingPeriodRef.current = false;
          setPreviousRankingPeriodState(false);
        }
      }
      leaderboardRef.current = complete;
      setLeaderboard(complete);
      setServerBootstrap(current => current ? { ...current, leaderboard: complete } : current);
    })().catch(loadError => {
      if (!isCurrent()) return;
      if (!silent) setError(loadError instanceof Error ? loadError.message : "랭킹을 불러오지 못했습니다.");
    }).finally(() => {
      if (!isCurrent()) return;
      leaderboardRequestPendingRef.current = false;
      setLeaderboardLoading(false);
    });
  }, []);

  const loadMoreLeaderboard = useCallback(() => {
    const socket = socketRef.current;
    const id = activeLeaderboardIdRef.current;
    const current = leaderboardRef.current;
    if (gameStateRef.current !== "RANKING" || !socket || socket.connectionState !== "connected" ||
      leaderboardRequestPendingRef.current || !isPagedLeaderboard(id) || !current ||
      !matchesLeaderboard(current.seasonId, id) || current.nextOffset == null) return;

    const request = ++leaderboardRequestRef.current;
    const isCurrent = () => request === leaderboardRequestRef.current && socketRef.current === socket;
    leaderboardRequestPendingRef.current = true;
    setLeaderboardLoadingMore(true);
    setLeaderboardPageError(undefined);
    void loadNextLeaderboardPage(current,
      offset => socket.getLeaderboard(leaderboardPageSize(id), id, offset), isCurrent)
      .then(complete => {
        if (!complete || !isCurrent()) return;
        leaderboardRef.current = complete;
        setLeaderboard(complete);
        setServerBootstrap(value => value ? { ...value, leaderboard: complete } : value);
      }).catch(loadError => {
        if (!isCurrent()) return;
        setLeaderboardPageError({
          message: loadError instanceof LeaderboardChangedError
            ? loadError.message : "다음 기록을 불러오지 못했어요. 다시 시도해 주세요.",
          refreshRequired: loadError instanceof LeaderboardChangedError,
        });
      }).finally(() => {
        if (!isCurrent()) return;
        leaderboardRequestPendingRef.current = false;
        setLeaderboardLoadingMore(false);
      });
  }, []);

  useEffect(() => {
    let disposed = false;
    let readyForGameplay = false;
    let refreshInFlight = false;
    let nativeAppInactive = false;
    const socket = new TimingSocket(resolveServerWebSocketUrl(), isIosApp ? { authenticationTimeoutMs: 180_000 } : {});
    socketRef.current = socket;

    const updateServerBootstrap = (update: (current: BootstrapPayload) => BootstrapPayload) => {
      setServerBootstrap(current => current ? update(current) : current);
    };

    const failGameplayRequest = (requestError: unknown, fallbackMessage: string) => {
      if (disposed) return;
      const message = requestError instanceof Error ? requestError.message : fallbackMessage;
      setError(message);
      recordClientTelemetry("client_error", { message, state: gameStateRef.current });
      if (["STARTING", "PLAYING", "CALCULATING"].includes(gameStateRef.current)) {
        recoverGameplayFailure();
      }
    };

    const requestPendingStart = () => {
      const pending = pendingStartRef.current;
      if (!pending || startRequestInFlightRef.current || socket.connectionState !== "connected") return;
      if (isGameplayInteractionBlocked()) {
        if (gameStateRef.current === "STARTING") {
          recoverGameplayFailure();
        }
        return;
      }
      if (document.visibilityState !== "visible") {
        failGameplayRequest(undefined, "앱이 화면에 보일 때 게임을 시작해 주세요.");
        return;
      }
      if (!socket.clockSynchronized) return;

      recordClientTelemetry("round_start_requested", {
        mode: pending.gameMode,
        stageId: pending.gameMode === "story" ? pending.selectedStage : undefined,
      });
      roundStartRequestedAtRef.current = performance.now();
      startRequestInFlightRef.current = true;
      void socket.startRound(
        pending.gameMode === "ranking" ? "daily" : "story",
        pending.gameMode === "story" ? pending.selectedStage : undefined,
      ).catch(requestError => failGameplayRequest(requestError, "게임 시작 요청에 실패했습니다."));
    };

    const refreshSession = async (refreshClock: boolean) => {
      if (disposed || nativeAppInactive || refreshInFlight || socket.connectionState !== "connected") return;
      refreshInFlight = true;
      try {
        if (refreshClock && !await socket.ensureClockSynchronized()) return;
        if (disposed || nativeAppInactive || socket.connectionState !== "connected") return;
        await socket.getBootstrap(leaderboardPageSize(activeLeaderboardIdRef.current), activeLeaderboardIdRef.current);
      } catch (refreshError) {
        if (!disposed && !nativeAppInactive) {
          setError(refreshError instanceof Error ? refreshError.message : "게임 정보를 새로고침하지 못했습니다.");
        }
      } finally {
        refreshInFlight = false;
      }
    };
    refreshSessionRef.current = refreshSession;

    const observeRankingPromotion = (
      operation: Promise<RankingPromotionClaimOutcome>,
      recordTelemetry = true,
    ) => {
      void operation
        .then(outcome => {
          if (!disposed) {
            commitRankingPromotionOutcome(outcome, recordTelemetry);
          }
        })
        .catch(observeError => {
          if (disposed) return;
          rankingPromotionStatusRef.current = "pending";
          rankingPromotionOutcomeRef.current = {
            status: "pending",
            errorCode: "CLIENT_OBSERVER_ERROR",
          };
          setRankingPromotionStatus("pending");
          setRankingPromotionOutcome(rankingPromotionOutcomeRef.current);
          recordClientTelemetry("client_error", {
            message: observeError instanceof Error
              ? observeError.message
              : "promotion reward observer failed",
            state: gameStateRef.current,
          });
        });
    };

    const unsubscribers = [
      socket.on(messageTypes.authenticated, payload => {
        if (disposed) return;
        if (authenticatedUserIdRef.current !== payload.userId) newDailyEntrySeasonIdRef.current = undefined;
        authenticatedUserIdRef.current = payload.userId;
        setAuthenticatedUserId(payload.userId);
      }),
      socket.on(messageTypes.bootstrap, payload => {
        if (disposed) return;
        if (newDailyEntrySeasonIdRef.current !== `daily:${payload.playerState.dayId}`) {
          newDailyEntrySeasonIdRef.current = undefined;
        }
        const acceptLeaderboard = !leaderboardRequestPendingRef.current &&
          !(gameStateRef.current === "RANKING" && leaderboardRef.current &&
            ((isIosApp && leaderboardRef.current.live) || isPagedLeaderboard(activeLeaderboardIdRef.current))) &&
          matchesLeaderboard(payload.leaderboard.seasonId, activeLeaderboardIdRef.current);
        if (acceptLeaderboard) {
          leaderboardRef.current = payload.leaderboard;
          setLeaderboard(payload.leaderboard);
        }
        setServerBootstrap({ ...payload, leaderboard: leaderboardRef.current ?? payload.leaderboard });
        dayIdRef.current = payload.playerState.dayId;
        setTickets(payload.playerState.remainingTickets);
        const alltimePoints = Math.round(payload.playerState.alltimePoints ?? pointsRef.current);
        pointsRef.current = alltimePoints;
        setPoints(alltimePoints);
        const title = payload.achievementProfile.equippedTitle ?? payload.playerState.equippedTitle;
        if (title) {
          setEquippedTitle(title);
          writeEquippedTitle(title);
        }
        if (payload.stageProgress) applyServerStageProgress(payload.stageProgress);

        const promotionCode = rankingPromotionCodeRef.current;
        const promotionUserId = authenticatedUserIdRef.current;
        if (promotionCode && promotionUserId) {
          const operation = rankingPromotionControllerRef.current!.retryPending({
            userId: promotionUserId,
            dayId: payload.playerState.dayId,
            promotionCode,
          });
          observeRankingPromotion(operation, false);
        }
      }),
      socket.on(messageTypes.roundStarted, payload => {
        if (disposed) return;

        window.clearTimeout(scheduledStartTimeout.current);
        pendingStartRef.current = undefined;
        startRequestInFlightRef.current = false;
        serverStartedAtUnixMs.current = payload.startedAtUnixMs;
        activeRoundRef.current = payload;
        // RoundResult.seasonId is the weekly season, not the daily board ID.
        // Keep the bootstrap day used to start this round across midnight refreshes.
        activeRoundDayIdRef.current = dayIdRef.current ?? getKoreanDayId(payload.startedAtUnixMs);
        setActiveRound(payload);
        resetRoundTimer();
        setError(undefined);
        updateServerBootstrap(current => ({
          ...current,
          playerState: {
            ...current.playerState,
            remainingTickets: payload.remainingTickets,
            seasonId: payload.seasonId,
          },
        }));

        const enterPlaying = () => {
          scheduledStartTimeout.current = undefined;
          if (disposed) return;
          if (document.visibilityState !== "visible" || !socket.clockSynchronized) {
            setError("화면 전환으로 시작 시각을 맞추지 못했어요. 연결 후 다시 시도해 주세요.");
            recoverGameplayFailure();
            socket.disconnect();
            return;
          }

          const enteredPlayingAtPerformanceMs = performance.now();
          const initialElapsedMs = Math.max(
            0,
            socket.estimatedServerUnixMs - payload.startedAtUnixMs,
          );
          startRoundTimer(initialElapsedMs, enteredPlayingAtPerformanceMs);
          setResult(undefined);
          startOriginRef.current = "READY";
          gameStateRef.current = "PLAYING";
          dispatch("ROUND_STARTED");
          const startRequestedAt = roundStartRequestedAtRef.current;
          roundStartRequestedAtRef.current = undefined;
          recordClientTelemetry("round_started", {
            mode: payload.gameMode ?? "unknown",
            stageId: payload.stageId,
            requestToPlayingMs: startRequestedAt === undefined
              ? undefined
              : Math.round(performance.now() - startRequestedAt),
          });
        };

        const startDelayMs = payload.startedAtUnixMs - socket.estimatedServerUnixMs;
        if (startDelayMs > 1) {
          scheduledStartTimeout.current = window.setTimeout(enterPlaying, startDelayMs);
        } else {
          enterPlaying();
        }
      }),
      socket.on(messageTypes.roundResult, payload => {
        if (disposed) return;

        if (isIosApp && isNewDailyLeaderboardEntry(payload) && activeRoundDayIdRef.current &&
          activeRoundRef.current?.roundId === payload.roundId) {
          newDailyEntrySeasonIdRef.current = `daily:${activeRoundDayIdRef.current}`;
        }

        window.clearTimeout(scheduledStartTimeout.current);
        scheduledStartTimeout.current = undefined;
        serverStartedAtUnixMs.current = undefined;
        applyRoundResultProgress(payload);
        if (payload.remainingTickets !== undefined && payload.remainingTickets !== null) {
          const remainingTickets = payload.remainingTickets;
          setTickets(remainingTickets);
          updateServerBootstrap(current => ({
            ...current,
            playerState: { ...current.playerState, remainingTickets },
          }));
        }
        setResult(payload);
        activeRoundRef.current = undefined;
        activeRoundDayIdRef.current = undefined;
        setActiveRound(undefined);
        setError(undefined);
        gameStateRef.current = "RESULT";
        dispatch("ROUND_RESULT");
        const stopRequestedAt = roundStopRequestedAtRef.current;
        roundStopRequestedAtRef.current = undefined;
        const clientElapsedMs = roundStopClientElapsedMsRef.current;
        roundStopClientElapsedMsRef.current = undefined;
        recordClientTelemetry("round_result", {
          mode: payload.gameMode ?? "unknown",
          scoreMs: payload.scoreMs,
          ranked: payload.isRankedAttempt ?? false,
          clientElapsedMs: clientElapsedMs === undefined
            ? undefined
            : Math.round(clientElapsedMs * 1000) / 1000,
          serverClientElapsedDeltaMs: clientElapsedMs === undefined
            ? undefined
            : Math.round((payload.elapsedMs - clientElapsedMs) * 1000) / 1000,
          stopToResultMs: stopRequestedAt === undefined
            ? undefined
            : Math.round(performance.now() - stopRequestedAt),
        });
        const promotionCode = rankingPromotionCodeRef.current;
        const promotionUserId = authenticatedUserIdRef.current;
        const promotionDayId = dayIdRef.current;
        if (promotionCode &&
          promotionUserId &&
          promotionDayId &&
          rankingPromotionStatusRef.current === "available" &&
          isEligibleRankingPromotionRound(payload)) {
          rankingPromotionStatusRef.current = "pending";
          rankingPromotionOutcomeRef.current = { status: "pending" };
          setRankingPromotionStatus("pending");
          setRankingPromotionOutcome(rankingPromotionOutcomeRef.current);
          setRankingPromotionClaimRoundId(payload.roundId);
          const operation = rankingPromotionControllerRef.current!.claim(payload, {
            userId: promotionUserId,
            dayId: promotionDayId,
            promotionCode,
          });
          observeRankingPromotion(operation);
        }
        void socket.getBootstrap(leaderboardPageSize(activeLeaderboardIdRef.current), activeLeaderboardIdRef.current).catch(() => undefined);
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
      socket.on(messageTypes.adRewardGranted, payload => {
        if (disposed) return;
        const telemetrySignature = [
          payload.dayId,
          payload.adBonusTicketsGrantedToday,
          "server_granted",
        ].join(":");
        if (
          !rewardedAdFunnelStepSignaturesRef.current.has(telemetrySignature)
        ) {
          rewardedAdFunnelStepSignaturesRef.current.add(telemetrySignature);
          recordClientTelemetry("rewarded_ad_funnel", {
            step: "server_granted",
            adOpportunityIndex: resolveAdOpportunityIndex(
              payload.adBonusTicketsGrantedToday,
              { countIncludesCurrentGrant: true },
            ),
            adBonusTicketsGrantedToday: payload.adBonusTicketsGrantedToday,
            maximumAdBonusTickets: maximumAdBonusTicketsRef.current,
            remainingTickets: payload.remainingTickets,
          });
        }
        setTickets(payload.remainingTickets);
        updateServerBootstrap(current => ({
          ...current,
          playerState: {
            ...current.playerState,
            dayId: payload.dayId,
            remainingTickets: payload.remainingTickets,
            adBonusTicketsGrantedToday: payload.adBonusTicketsGrantedToday,
          },
        }));
      }),
      socket.on(messageTypes.titleEquipped, payload => {
        if (disposed) return;
        setEquippedTitle(payload.title);
        writeEquippedTitle(payload.title);
        updateServerBootstrap(current => ({
          ...current,
          playerState: { ...current.playerState, equippedTitle: payload.title },
          achievementProfile: {
            ...current.achievementProfile,
            equippedAchievementId: payload.achievementId,
            equippedTitle: payload.title,
          },
        }));
      }),
      socket.on(messageTypes.error, payload => {
        if (disposed) return;
        setError(payload.message);
        recordClientTelemetry("client_error", { code: payload.code, state: gameStateRef.current });
        if (["STARTING", "PLAYING", "CALCULATING"].includes(gameStateRef.current)) {
          recoverGameplayFailure();
        }
      }),
      socket.onConnectionState(snapshot => {
        if (disposed) return;
        setConnectionState(snapshot.state);
        setClockSynchronized(snapshot.clockSynchronized);
        const transportConnected = snapshot.state === "connected";
        setConnected(transportConnected);
        if (!transportConnected && leaderboardRequestPendingRef.current) {
          leaderboardRequestRef.current += 1;
          leaderboardRequestPendingRef.current = false;
          setLeaderboardLoading(false);
          setLeaderboardLoadingMore(false);
        }
        if (!transportConnected && isIosApp && leaderboardRef.current?.live) {
          // The next connection starts a fresh daily movement comparison.
          leaderboardRef.current = { ...leaderboardRef.current, revision: null, rankChangeBasis: "none" };
        }
        if (!transportConnected) liveRankingCapabilityRef.current = undefined;

        const nextReady = transportConnected && snapshot.clockSynchronized;
        if (nextReady && !readyForGameplay) {
          readyForGameplay = true;
          setError(undefined);
          void refreshSession(false);
          requestPendingStart();
        } else if (!nextReady) {
          readyForGameplay = false;
        }
      }),
    ];

    const handleVisibilityChange = () => {
      if (disposed || nativeAppInactive || document.visibilityState !== "visible") return;
      if (socket.connectionState === "offline") {
        void socket.retryNow().catch(retryError => {
          if (!disposed) setError(retryError instanceof Error ? retryError.message : "서버 재연결에 실패했습니다.");
        });
        return;
      }
      void refreshSession(true);
    };

    const handleNativeBackground = () => {
      if (disposed) return;
      nativeAppInactive = true;
      if (["STARTING", "PLAYING", "CALCULATING"].includes(gameStateRef.current)) {
        recoverGameplayFailure();
        setError("앱을 나가면 진행 중인 도전이 종료돼요. 다시 시작해 주세요.");
      }
      // Stop pending clock probes before iOS freezes the WebView. Resume
      // with a new connection rather than reusing a stale OPEN socket.
      // Keep an initial Apple sign-in alive when its system sheet makes the
      // app briefly inactive; there is no established transport to retire.
      if (socket.connectionState === "connected") socket.disconnect();
    };

    const handleNativeActive = () => {
      nativeAppInactive = false;
      handleVisibilityChange();
    };

    const dayBoundaryTimer = window.setInterval(() => {
      if (disposed || document.visibilityState !== "visible" || socket.connectionState !== "connected") return;
      if (dayIdRef.current && getKoreanDayId(socket.estimatedServerUnixMs) !== dayIdRef.current) {
        void refreshSession(true);
      }
    }, 30_000);

    const rankingRefreshTimer = isIosApp ? window.setInterval(() => {
      if (disposed || liveRankingCapabilityRef.current === false || !shouldRefreshLiveLeaderboard({
        ios: isIosApp, rankingOpen: gameStateRef.current === "RANKING",
        visible: document.visibilityState === "visible", nativeActive: !nativeAppInactive,
        connected: socket.connectionState === "connected", pending: leaderboardRequestPendingRef.current,
        tab: activeLeaderboardIdRef.current, previousPeriod: previousRankingPeriodRef.current,
      })) return;
      requestLeaderboard(socket, activeLeaderboardIdRef.current, true);
    }, 5_000) : undefined;

    document.addEventListener("visibilitychange", handleVisibilityChange);
    if (isIosApp) {
      window.addEventListener("timing-app-active", handleNativeActive);
      window.addEventListener("timing-app-background", handleNativeBackground);
    }
    void socket.connect(createAuthenticationToken).catch(connectError => {
      if (disposed) return;
      setError(connectError instanceof Error ? connectError.message : "서버 연결에 실패했습니다.");
      if ((connectError as { retryable?: boolean }).retryable === false && gameStateRef.current === "STARTING") {
        recoverGameplayFailure();
      }
    });

    return () => {
      disposed = true;
      window.clearTimeout(scheduledStartTimeout.current);
      scheduledStartTimeout.current = undefined;
      serverStartedAtUnixMs.current = undefined;
      activeRoundRef.current = undefined;
      pendingStartRef.current = undefined;
      startRequestInFlightRef.current = false;
      startOriginRef.current = "READY";
      window.clearInterval(dayBoundaryTimer);
      window.clearInterval(rankingRefreshTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("timing-app-active", handleNativeActive);
      window.removeEventListener("timing-app-background", handleNativeBackground);
      unsubscribers.forEach(unsubscribe => unsubscribe());
      shareRewardAbortControllerRef.current?.abort();
      shareRewardAbortControllerRef.current = undefined;
      window.clearTimeout(shareInteractionGuardTimeoutRef.current);
      shareInteractionGuardTimeoutRef.current = undefined;
      nativeShareOpenRef.current = false;
      shareInteractionLockedRef.current = false;
      shareInteractionBlockedUntilRef.current = 0;
      adRewardAbortControllerRef.current?.abort();
      adRewardAbortControllerRef.current = undefined;
      rewardActionInFlightRef.current = undefined;
      if (refreshSessionRef.current === refreshSession) {
        refreshSessionRef.current = undefined;
      }
      leaderboardRequestRef.current += 1;
      leaderboardRequestPendingRef.current = false;
      socket.disconnect();
      if (socketRef.current === socket) socketRef.current = undefined;
      authenticatedUserIdRef.current = undefined;
      setAuthenticatedUserId(undefined);
      setConnected(false);
    };
  }, [
    applyRoundResultProgress,
    applyServerStageProgress,
    commitRankingPromotionOutcome,
    isGameplayInteractionBlocked,
    recoverGameplayFailure,
    requestLeaderboard,
    resetRoundTimer,
    startRoundTimer,
  ]);

  useEffect(() => {
    setShareTicketRewardPending(false);
    if (!shareRewardContext) return;

    if (
      bootstrap.playerState.shareBonusTicketsGrantedToday >=
      SHARE_TICKET_DAILY_LIMIT
    ) {
      clearPendingContactsViralRewardClaim(shareRewardContext);
      return;
    }

    setShareTicketRewardPending(Boolean(
      readPendingContactsViralRewardClaim(shareRewardContext),
    ));
  }, [
    bootstrap.playerState.shareBonusTicketsGrantedToday,
    shareRewardContext,
  ]);

  useEffect(() => {
    rewardedAdControllerRef.current?.dispose();
    rewardedAdControllerRef.current = undefined;
    pendingAdRewardClaimRef.current = undefined;
    pendingAdRewardOpportunityIndexRef.current = undefined;
    setAdTicketRewardPending(false);
    setAdTicketStatus("disabled");

    if (!adRewardContext) return;

    const pendingRecord = readPendingRankingTicketAdRewardRecord(adRewardContext);
    pendingAdRewardClaimRef.current = pendingRecord?.claim;
    pendingAdRewardOpportunityIndexRef.current =
      pendingRecord?.adOpportunityIndex;
    setAdTicketRewardPending(Boolean(pendingRecord));
    const maximumAdBonusTickets =
      serverBootstrap?.playerState.maximumAdBonusTickets ??
      RANKING_AD_TICKET_DAILY_LIMIT;
    const adBonusTicketsGrantedToday =
      serverBootstrap?.playerState.adBonusTicketsGrantedToday ?? 0;
    if (
      maximumAdBonusTickets > 0 &&
      adBonusTicketsGrantedToday >= maximumAdBonusTickets
    ) {
      return;
    }

    const controller = new RankingTicketRewardedAdController({
      adGroupId: adRewardContext.adGroupId,
      loadAd: serializedFullScreenAdLoadBridge,
      onVerifiedReward: reward => {
        const adOpportunityIndex = resolveAdOpportunityIndex(
          adBonusTicketsGrantedToday,
          { maximumAdBonusTickets },
        );
        const claim = createPendingRankingTicketAdRewardClaim(
          adRewardContext,
          reward,
          adOpportunityIndex,
        );
        pendingAdRewardClaimRef.current = claim;
        pendingAdRewardOpportunityIndexRef.current = adOpportunityIndex;
        setAdTicketRewardPending(true);
      },
      onDiagnostic: (phase, diagnosticError) => {
        recordClientTelemetry("client_error", {
          code: `rewardedAd.${phase}`,
          message: diagnosticError instanceof Error
            ? diagnosticError.message
            : "unknown rewarded ad error",
        });
      },
      onLifecycleEvent: lifecycle => {
        if (lifecycle === "impression" || (isIosApp && lifecycle === "dismissed")) {
          recordRewardedAdImpression(adRewardContext);
        }
        const adBonusTicketsGrantedToday =
          serverBootstrap?.playerState.adBonusTicketsGrantedToday ?? 0;
        const maximumAdBonusTickets =
          serverBootstrap?.playerState.maximumAdBonusTickets ??
          RANKING_AD_TICKET_DAILY_LIMIT;
        recordClientTelemetry("rewarded_ad_funnel", {
          step: lifecycle,
          adOpportunityIndex: resolveAdOpportunityIndex(
            adBonusTicketsGrantedToday,
            { maximumAdBonusTickets },
          ),
          adBonusTicketsGrantedToday,
          maximumAdBonusTickets,
        });
      },
    });
    rewardedAdControllerRef.current = controller;
    const syncStatus = () => setAdTicketStatus(controller.currentStatus);
    const unsubscribe = controller.subscribe(syncStatus);
    syncStatus();
    if (!pendingRecord) controller.preload();

    return () => {
      unsubscribe();
      controller.dispose();
      if (rewardedAdControllerRef.current === controller) {
        rewardedAdControllerRef.current = undefined;
      }
    };
  }, [
    adRewardContext,
    serverBootstrap?.playerState.adBonusTicketsGrantedToday,
    serverBootstrap?.playerState.maximumAdBonusTickets,
    serializedFullScreenAdLoadBridge,
  ]);

  useEffect(() => {
    storyInterstitialAdControllerRef.current?.dispose();
    storyInterstitialAdControllerRef.current = undefined;

    const adGroupId = storyInterstitialPolicy?.enabled === true
      ? storyInterstitialPolicy.adGroupId?.trim()
      : undefined;
    if (!storyInterstitialContext || !adGroupId) return;

    const controller = new StoryInterstitialAdController({
      adGroupId,
      loadAd: serializedFullScreenAdLoadBridge,
      // AdMob reports dismissal itself. Returning from an advertiser's app
      // must not trigger the Toss-specific missing-dismiss fallback.
      ...(isIosApp ? { visibilityTarget: null } : {}),
      onDiagnostic: (phase, diagnosticError) => {
        recordClientTelemetry("client_error", {
          code: `storyInterstitialAd.${phase}`,
          message: diagnosticError instanceof Error
            ? diagnosticError.message
            : "unknown story interstitial ad error",
        });
      },
      onLifecycleEvent: lifecycle => {
        if (lifecycle === "impression") {
          recordStoryInterstitialImpression(storyInterstitialContext);
        }
        recordClientTelemetry("interstitial_ad_funnel", {
          step: lifecycle,
          state: gameStateRef.current,
        });
      },
    });
    storyInterstitialAdControllerRef.current = controller;
    controller.preload();

    return () => {
      controller.dispose();
      if (storyInterstitialAdControllerRef.current === controller) {
        storyInterstitialAdControllerRef.current = undefined;
      }
    };
  }, [
    storyInterstitialContext,
    storyInterstitialPolicy?.adGroupId,
    storyInterstitialPolicy?.enabled,
    serializedFullScreenAdLoadBridge,
  ]);

  useEffect(() => {
    if (
      !storyInterstitialContext ||
      storyInterstitialPolicy?.enabled !== true ||
      !result ||
      result.gameMode !== "story" ||
      (result.stageStars ?? 0) < 1
    ) {
      return;
    }

    recordStorySuccessfulClear(storyInterstitialContext, result.roundId);
  }, [
    result,
    storyInterstitialContext,
    storyInterstitialPolicy?.enabled,
  ]);

  const loadLeaderboard = useCallback((leaderboardId?: string, overrideTitle?: string) => {
    const id = leaderboardId ?? activeLeaderboardIdRef.current;
    if (id !== activeLeaderboardIdRef.current) {
      previousRankingPeriodRef.current = false;
      setPreviousRankingPeriodState(false);
    }
    activeLeaderboardIdRef.current = id;
    setActiveLeaderboardId(id);
    const socket = socketRef.current;
    if (connected && socket) {
      requestLeaderboard(socket, id);
      return;
    }

    leaderboardRequestRef.current += 1;
    leaderboardRequestPendingRef.current = false;
    setLeaderboardLoading(false);
    setLeaderboardLoadingMore(false);
    setLeaderboardPageError(undefined);
    const titleToUse = overrideTitle !== undefined ? overrideTitle : readEquippedTitle();
    const fallback = createFallbackLeaderboard(id, titleToUse, pointsRef.current);
    leaderboardRef.current = fallback;
    setLeaderboard(fallback);
  }, [connected, requestLeaderboard]);

  const setPreviousRankingPeriod = useCallback((previous: boolean) => {
    if (!isIosApp || activeLeaderboardIdRef.current !== "weekly" || !liveRankingsAvailable) return;
    previousRankingPeriodRef.current = previous;
    setPreviousRankingPeriodState(previous);
    loadLeaderboard("weekly");
  }, [liveRankingsAvailable, loadLeaderboard]);

  const equipTitle = useCallback((title: string, titleId?: string) => {
    const socket = socketRef.current;
    const serverAchievementId = titleId ? mapLocalTitleIdToServerAchievementId(titleId) : undefined;
    if (connected && socket && serverAchievementId) {
      void socket.equipTitle(serverAchievementId).catch(equipError => {
        setError(equipError instanceof Error ? equipError.message : "칭호를 장착하지 못했습니다.");
      });
      return;
    }

    setEquippedTitle(title);
    writeEquippedTitle(title);
    loadLeaderboard(activeLeaderboardId, title);
  }, [activeLeaderboardId, connected, loadLeaderboard]);

  const startRound = useCallback(() => {
    if (gameStateRef.current !== "READY" && gameStateRef.current !== "RESULT") return;
    if (
      pendingStartRef.current ||
      startRequestInFlightRef.current ||
      activeRoundRef.current ||
      scheduledStartTimeout.current ||
      serverStartedAtUnixMs.current
    ) return;
    if (isGameplayInteractionBlocked()) return;
    if (document.visibilityState !== "visible") {
      setError("앱이 화면에 보일 때 게임을 시작해 주세요.");
      return;
    }

    const startOrigin = gameStateRef.current;
    const requestedGameMode = gameModeRef.current;
    const requestedStage = selectedStageRef.current;
    if (requestedGameMode === "ranking" && bootstrap.playerState.remainingTickets <= 0) {
      setError("오늘의 플레이 티켓을 모두 사용했어요.");
      return;
    }

    const socket = socketRef.current;
    pendingStartRef.current = {
      gameMode: requestedGameMode,
      selectedStage: requestedStage,
    };
    startRequestInFlightRef.current = false;
    startOriginRef.current = startOrigin;
    setError(undefined);
    if (startOrigin === "READY") {
      setResult(undefined);
    }
    gameStateRef.current = "STARTING";
    dispatch("START_REQUESTED");

    if (!socket) {
      setError("서버 연결을 준비하고 있습니다.");
      recoverGameplayFailure();
      return;
    }

    if (!connected) {
      void socket.retryNow().catch(retryError => {
        if ((retryError as { retryable?: boolean }).retryable === false) {
          recoverGameplayFailure();
        }
        setError(retryError instanceof Error ? retryError.message : "서버 재연결에 실패했습니다.");
      });
      return;
    }

    const sendStart = () => {
      const pending = pendingStartRef.current;
      if (!pending || startRequestInFlightRef.current) return;
      if (isGameplayInteractionBlocked()) {
        recoverGameplayFailure();
        return;
      }
      startRequestInFlightRef.current = true;
      roundStartRequestedAtRef.current = performance.now();
      recordClientTelemetry("round_start_requested", {
        mode: pending.gameMode,
        stageId: pending.gameMode === "story" ? pending.selectedStage : undefined,
      });
      void socket.startRound(
        pending.gameMode === "ranking" ? "daily" : "story",
        pending.gameMode === "story" ? pending.selectedStage : undefined,
      ).catch(startError => {
        setError(startError instanceof Error ? startError.message : "게임 시작 요청을 보내지 못했습니다.");
        recoverGameplayFailure();
      });
    };

    if (socket.clockSynchronized) {
      sendStart();
      return;
    }

    setError("서버 시간을 맞추고 있어요. 잠시만 기다려 주세요.");
    void socket.ensureClockSynchronized().then(synchronized => {
      if (synchronized && document.visibilityState === "visible") {
        setError(undefined);
        sendStart();
      } else {
        setError("서버 시간 동기화에 실패했습니다. 다시 시도해 주세요.");
        recoverGameplayFailure();
      }
    }).catch(syncError => {
      setError(syncError instanceof Error ? syncError.message : "서버에 다시 연결하지 못했습니다.");
      recoverGameplayFailure();
    });
  }, [
    bootstrap.playerState.remainingTickets,
    connected,
    isGameplayInteractionBlocked,
    recoverGameplayFailure,
  ]);

  const stopRound = useCallback((inputAtPerformanceMs = performance.now()) => {
    const currentRound = activeRoundRef.current;
    if (gameStateRef.current !== "PLAYING" || !currentRound) return;

    const socket = socketRef.current;
    if (!connected || !socket) {
      setError("서버 연결이 준비되지 않았습니다.");
      resetActiveRound();
      gameStateRef.current = "READY";
      dispatch("FAILURE");
      return;
    }

    // The client timestamp is display/diagnostic data only. The server still
    // owns scoring and receives the unchanged roundId-only stop payload.
    const normalizedInputAtPerformanceMs = Number.isFinite(inputAtPerformanceMs)
      ? inputAtPerformanceMs
      : performance.now();
    const clientElapsedMs = freezeRoundTimer(normalizedInputAtPerformanceMs);
    roundStopRequestedAtRef.current = normalizedInputAtPerformanceMs;
    roundStopClientElapsedMsRef.current = clientElapsedMs;

    // TimingSocket.stopRound serializes and queues WebSocket.send synchronously
    // before returning its response promise. Keep UI work and telemetry behind it.
    const stopRequest = socket.stopRound(currentRound.roundId);
    const stopQueuedAtPerformanceMs = performance.now();
    gameStateRef.current = "CALCULATING";
    dispatch("STOP_REQUESTED");
    recordClientTelemetry("round_stop_requested", {
      mode: currentRound.gameMode ?? "unknown",
      stageId: currentRound.stageId,
      clientElapsedMs: Math.round(clientElapsedMs * 1000) / 1000,
      inputToSendMs: Math.round(Math.max(
        0,
        stopQueuedAtPerformanceMs - normalizedInputAtPerformanceMs,
      ) * 1000) / 1000,
    });

    void stopRequest.catch(stopError => {
      setError(stopError instanceof Error ? stopError.message : "정지 요청을 보내지 못했습니다.");
      resetActiveRound();
      gameStateRef.current = "READY";
      dispatch("FAILURE");
    });
  }, [connected, freezeRoundTimer, resetActiveRound]);


  const retry = useCallback(() => {
    startRound();
  }, [startRound]);

  const retryConnection = useCallback(() => {
    const socket = socketRef.current;
    if (!socket) return;
    setError(undefined);
    void socket.retryNow().catch(retryError => {
      setError(retryError instanceof Error ? retryError.message : "서버 재연결에 실패했습니다.");
    });
  }, []);

  const claimShareTicket = useCallback(async () => {
    if (shareClaimInFlightRef.current || rewardActionInFlightRef.current) return;
    if (!isRewardClaimWindowOpen()) return;

    setError(undefined);

    if (!shareRewardAvailable) {
      setError("공유 보상은 잠시 점검 중이에요. 조금 뒤 다시 확인해 주세요.");
      return;
    }

    if (bootstrap.playerState.remainingTickets > 0) {
      setError("남은 티켓을 모두 사용한 뒤 공유 보상을 받을 수 있어요.");
      return;
    }

    if (!shareRewardContext) {
      setError("서버 로그인 정보를 확인한 뒤 다시 시도해 주세요.");
      return;
    }

    if (bootstrap.playerState.shareBonusTicketsGrantedToday >= SHARE_TICKET_DAILY_LIMIT) {
      clearPendingContactsViralRewardClaim(shareRewardContext);
      setShareTicketRewardPending(false);
      setError("오늘 받을 수 있는 공유 티켓을 모두 받았어요. 내일 다시 받을 수 있어요.");
      return;
    }

    const socket = socketRef.current;
    if ((!connected || !socket) && !isClientFallbackEnabled()) {
      setError("서버 연결 후 이용할 수 있어요.");
      return;
    }

    shareClaimInFlightRef.current = true;
    rewardActionInFlightRef.current = "share";
    shareInteractionLockedRef.current = true;
    setShareInteractionLocked(true);
    setShareTicketClaiming(true);
    const shareAbortController = new AbortController();
    shareRewardAbortControllerRef.current = shareAbortController;

    try {
      const remainingShareRewards = Math.max(
        1,
        SHARE_TICKET_DAILY_LIMIT -
          bootstrap.playerState.shareBonusTicketsGrantedToday,
      );
      const claim = readPendingContactsViralRewardClaim(shareRewardContext) ??
        await shareForTicketReward(
          shareRewardContext,
          remainingShareRewards,
          shareAbortController.signal,
          handleNativeShareOpenChange,
        );
      setShareTicketRewardPending(true);
      if (connected && socket) {
        const granted = await socket.claimShareRewardWhenConnected(claim, {
          timeoutMs: 20_000,
          signal: shareAbortController.signal,
        });
        setTickets(granted.remainingTickets);
        setServerBootstrap(current => current ? {
          ...current,
          playerState: {
            ...current.playerState,
            dayId: granted.dayId,
            remainingTickets: granted.remainingTickets,
            shareBonusTicketsGrantedToday:
              granted.shareBonusTicketsGrantedToday,
          },
        } : current);
        clearPendingContactsViralRewardClaim(shareRewardContext);
        setShareTicketRewardPending(false);
        return;
      }

      if (!isClientFallbackEnabled()) {
        setError("서버 연결 후 이용할 수 있어요.");
        return;
      }

      const nextTickets = tickets + claim.rewardAmount;
      setTickets(nextTickets);
      setFallbackShareBonusCount(current =>
        Math.min(SHARE_TICKET_DAILY_LIMIT, current + claim.rewardAmount),
      );
      writeFallbackTickets(nextTickets);
      setShareTicketRewardPending(false);
    } catch (claimError) {
      if (
        claimError instanceof TimingSocketError &&
        (
          claimError.code === "shareAlreadyClaimed" ||
          claimError.code === "shareBonusLimitReached" ||
          (isIosApp && claimError.code === "invalidShareRewardClaim")
        )
      ) {
        clearPendingContactsViralRewardClaim(shareRewardContext);
        setShareTicketRewardPending(false);
      }
      setShareTicketRewardPending(Boolean(
        readPendingContactsViralRewardClaim(shareRewardContext),
      ));
      setError(getShareRewardErrorMessage(claimError));
    } finally {
      if (shareRewardAbortControllerRef.current === shareAbortController) {
        shareRewardAbortControllerRef.current = undefined;
      }
      shareClaimInFlightRef.current = false;
      if (rewardActionInFlightRef.current === "share") {
        rewardActionInFlightRef.current = undefined;
      }
      scheduleShareInteractionUnlock();
      setShareTicketClaiming(false);
    }
  }, [
    bootstrap.playerState.remainingTickets,
    bootstrap.playerState.shareBonusTicketsGrantedToday,
    connected,
    shareRewardContext,
    shareRewardAvailable,
    handleNativeShareOpenChange,
    isRewardClaimWindowOpen,
    scheduleShareInteractionUnlock,
    tickets,
  ]);

  const claimAdTicket = useCallback(async () => {
    if (adClaimInFlightRef.current || rewardActionInFlightRef.current) return;
    if (!isRewardClaimWindowOpen()) return;

    setError(undefined);
    if (!adRewardContext) {
      setError("광고 보상은 아직 준비되지 않았어요.");
      return;
    }

    if (bootstrap.playerState.remainingTickets > 0) {
      setError("남은 티켓을 모두 사용한 뒤 광고 보상을 받을 수 있어요.");
      return;
    }

    const socket = socketRef.current;
    if (!socket) {
      setError("서버 연결 후 이용할 수 있어요.");
      return;
    }

    const storedPendingRecord =
      readPendingRankingTicketAdRewardRecord(adRewardContext);
    const pendingClaimAtClick =
      pendingAdRewardClaimRef.current ?? storedPendingRecord?.claim;
    if (!pendingAdRewardClaimRef.current && storedPendingRecord) {
      pendingAdRewardClaimRef.current = storedPendingRecord.claim;
      pendingAdRewardOpportunityIndexRef.current =
        storedPendingRecord.adOpportunityIndex;
    }
    const hasPendingClaim = Boolean(pendingClaimAtClick);
    const estimatedServerUnixMs = socket.estimatedServerUnixMs;
    const newAdShowPolicy = resolveNewAdShowPolicy({
      rewardPending: hasPendingClaim,
      connected,
      socketConnected: socket.connectionState === "connected",
      rewardDayId: adRewardContext.dayId,
      estimatedServerDayId: Number.isFinite(estimatedServerUnixMs)
        ? getKoreanDayId(estimatedServerUnixMs)
        : "",
      estimatedServerUnixMs,
    });
    if (!newAdShowPolicy.canProceed) {
      if (newAdShowPolicy.shouldRefreshSession) {
        void refreshSessionRef.current?.(true);
      }
      setError(getNewAdShowBlockMessage(newAdShowPolicy.blockReason));
      return;
    }
    const pendingAdOpportunityIndex = hasPendingClaim
      ? resolveResumedAdOpportunityIndex(
        pendingAdRewardOpportunityIndexRef.current ??
          storedPendingRecord?.adOpportunityIndex,
        bootstrap.playerState.adBonusTicketsGrantedToday ?? 0,
        bootstrap.playerState.maximumAdBonusTickets ??
          RANKING_AD_TICKET_DAILY_LIMIT,
      )
      : undefined;
    recordRewardedAdOpportunityStep(
      hasPendingClaim ? "claim_resume_clicked" : "cta_clicked",
      {
        adStatus: adTicketStatus,
        rewardPending: hasPendingClaim,
        ...(hasPendingClaim && pendingAdOpportunityIndex
          ? { adOpportunityIndex: pendingAdOpportunityIndex }
          : {}),
      },
    );

    adClaimInFlightRef.current = true;
    rewardActionInFlightRef.current = "ad";
    setAdTicketClaiming(true);
    const adAbortController = new AbortController();
    adRewardAbortControllerRef.current = adAbortController;

    try {
      let claim = pendingClaimAtClick;

      if (!claim) {
        const controller = rewardedAdControllerRef.current;
        if (
          !controller ||
          controller.currentStatus === "disabled" ||
          controller.currentStatus === "unavailable"
        ) {
          setError("현재 광고를 불러올 수 없어요. 공유 보상을 이용해 주세요.");
          return;
        }
        if (controller.currentStatus === "idle") {
          controller.preload();
          setError("광고를 준비하고 있어요. 잠시 후 다시 눌러 주세요.");
          return;
        }
        if (controller.currentStatus === "loading") {
          setError("광고를 준비하고 있어요. 잠시만 기다려 주세요.");
          return;
        }
        if (controller.currentStatus !== "ready") {
          setError("광고 화면이 닫힌 뒤 다시 시도해 주세요.");
          return;
        }

        try {
          await suspendAudioForBackground();
        } catch {
          // Audio lifecycle failures must not block an explicitly requested ad.
        }
        let showResult: Awaited<ReturnType<RankingTicketRewardedAdController["showIfReady"]>>;
        const showPromise = controller.showIfReady();
        const nativeLifecycle = controller.waitForNativeLifecycle();
        void nativeLifecycle.then(async () => {
          if (document.visibilityState !== "visible") return;
          try {
            await resumeAudioAfterForeground(readSoundEnabled());
          } catch {
            // The next user gesture can unlock audio again if the WebView denied resume.
          }
        });
        showResult = await showPromise;
        recordClientTelemetry("rewarded_ad_funnel", {
          step: "show_result",
          adOpportunityIndex: resolveAdOpportunityIndex(
            bootstrap.playerState.adBonusTicketsGrantedToday ?? 0,
            {
              maximumAdBonusTickets:
                bootstrap.playerState.maximumAdBonusTickets ??
                RANKING_AD_TICKET_DAILY_LIMIT,
            },
          ),
          adBonusTicketsGrantedToday:
            bootstrap.playerState.adBonusTicketsGrantedToday ?? 0,
          maximumAdBonusTickets:
            bootstrap.playerState.maximumAdBonusTickets ??
            RANKING_AD_TICKET_DAILY_LIMIT,
          result: showResult,
        });

        claim = pendingAdRewardClaimRef.current ??
          readPendingRankingTicketAdRewardRecord(adRewardContext)?.claim;
        if (!claim) {
          controller.preload();
          if (showResult === "dismissed") {
            setError("광고 시청을 완료하면 티켓을 받을 수 있어요.");
          } else if (showResult === "failed") {
            setError("광고를 재생하지 못했어요. 잠시 후 다시 시도해 주세요.");
          } else {
            setError("광고 보상을 확인하지 못했어요. 다시 시도해 주세요.");
          }
          return;
        }
      }

      const granted = await socket.claimAdRewardWhenConnected(claim, {
        timeoutMs: 20_000,
        signal: adAbortController.signal,
      });
      clearPendingRankingTicketAdRewardClaim(adRewardContext);
      pendingAdRewardClaimRef.current = undefined;
      pendingAdRewardOpportunityIndexRef.current = undefined;
      setAdTicketRewardPending(false);
      if (shouldPreloadAdAfterClaimSuccess({
        adBonusTicketsGrantedToday:
          granted.adBonusTicketsGrantedToday,
        maximumAdBonusTickets: maximumAdBonusTicketsRef.current,
      })) {
        rewardedAdControllerRef.current?.preload();
      }
    } catch (claimError) {
      if (
        claimError instanceof TimingSocketError &&
        (
          claimError.code === "adBonusLimitReached" ||
          claimError.code === "invalidAdRewardClaim"
        )
      ) {
        clearPendingRankingTicketAdRewardClaim(adRewardContext);
        pendingAdRewardClaimRef.current = undefined;
        pendingAdRewardOpportunityIndexRef.current = undefined;
        setAdTicketRewardPending(false);
      }
      setError(getAdRewardErrorMessage(claimError));
    } finally {
      if (adRewardAbortControllerRef.current === adAbortController) {
        adRewardAbortControllerRef.current = undefined;
      }
      adClaimInFlightRef.current = false;
      if (rewardActionInFlightRef.current === "ad") {
        rewardActionInFlightRef.current = undefined;
      }
      setAdTicketClaiming(false);
    }
  }, [
    adRewardContext,
    adTicketStatus,
    bootstrap.playerState.adBonusTicketsGrantedToday,
    bootstrap.playerState.maximumAdBonusTickets,
    bootstrap.playerState.remainingTickets,
    connected,
    isRewardClaimWindowOpen,
    recordRewardedAdOpportunityStep,
  ]);

  const goHome = useCallback(() => {
    if (storyInterstitialTransitionInFlightRef.current) return;
    gameStateRef.current = "HOME";
    dispatch("GO_HOME");
  }, []);

  const retryRankingPromotion = useCallback(() => {
    const promotionCode = rankingPromotionCodeRef.current;
    const userId = authenticatedUserIdRef.current;
    const dayId = dayIdRef.current;
    if (!promotionCode || !userId || !dayId) return;

    rankingPromotionStatusRef.current = "pending";
    rankingPromotionOutcomeRef.current = { status: "pending" };
    setRankingPromotionStatus("pending");
    setRankingPromotionOutcome(rankingPromotionOutcomeRef.current);
    void rankingPromotionControllerRef.current!.retryPending({
      userId,
      dayId,
      promotionCode,
    }).then(outcome => {
      if (outcome.status === "notPending") {
        rankingPromotionStatusRef.current = "available";
        rankingPromotionOutcomeRef.current = undefined;
        setRankingPromotionStatus("available");
        setRankingPromotionOutcome(undefined);
        return;
      }
      commitRankingPromotionOutcome(outcome);
    }).catch(retryError => {
      rankingPromotionStatusRef.current = "pending";
      rankingPromotionOutcomeRef.current = {
        status: "pending",
        errorCode: "CLIENT_OBSERVER_ERROR",
      };
      setRankingPromotionStatus("pending");
      setRankingPromotionOutcome(rankingPromotionOutcomeRef.current);
      recordClientTelemetry("client_error", {
        message: retryError instanceof Error
          ? retryError.message
          : "promotion reward retry failed",
        state: gameStateRef.current,
      });
    });
  }, [commitRankingPromotionOutcome]);

  useEffect(() => {
    if ((rankingPromotionStatus !== "pending" &&
      rankingPromotionStatus !== "exhausted") ||
      !rankingPromotionOutcome?.retryAtUnixMs) {
      return;
    }

    const delayMs = Math.max(
      0,
      rankingPromotionOutcome.retryAtUnixMs - Date.now(),
    );
    const retryTimer = window.setTimeout(
      retryRankingPromotion,
      Math.min(delayMs, 2_147_000_000),
    );
    return () => window.clearTimeout(retryTimer);
  }, [
    rankingPromotionOutcome?.retryAtUnixMs,
    rankingPromotionStatus,
    retryRankingPromotion,
  ]);

  const goStorySelect = useCallback(() => {
    gameStateRef.current = "STORY_SELECT";
    dispatch("GO_STORY_SELECT");
  }, []);

  const openRanking = useCallback(() => {
    if (storyInterstitialTransitionInFlightRef.current) return;
    if (!(["HOME", "STORY_SELECT", "READY", "RESULT"] as GameState[]).includes(gameState)) return;
    rankingReturnStateRef.current = gameState as RankingReturnState;
    gameStateRef.current = "RANKING";
    dispatch("OPEN_RANKING");
  }, [gameState]);

  const closeRanking = useCallback(() => {
    const returnState = rankingReturnStateRef.current;
    gameStateRef.current = returnState;
    dispatch(closeRankingEvent(returnState));
  }, []);

  const selectMode = useCallback((mode: "ranking" | "story", stage?: number) => {
    if (mode === "story" && stage !== undefined) {
      const highestUnlockedStageId = clampStoryStageIdToCatalog(
        worlds,
        serverHighestUnlockedStageId ?? resolveCurrentStageId(worlds, stars),
      );
      if (!isStoryStageSelectable(worlds, stage, highestUnlockedStageId)) {
        return;
      }
    }

    gameModeRef.current = mode;
    setGameMode(mode);
    if (mode === "story") {
      if (stage !== undefined) {
        selectedStageRef.current = stage;
        setSelectedStage(stage);
        gameStateRef.current = "READY";
        dispatch("SELECT_MODE"); // Transition to READY (game screen)
      } else {
        gameStateRef.current = "STORY_SELECT";
        dispatch("GO_STORY_SELECT"); // Transition to STORY_SELECT (stage list)
      }
    } else {
      gameStateRef.current = "READY";
      dispatch("SELECT_MODE"); // Transition to READY (daily ranking game screen)
    }
    if (mode === "ranking") {
      loadLeaderboard("daily");
    }
  }, [loadLeaderboard, serverHighestUnlockedStageId, stars, worlds]);

  const advanceToNextStoryStage = useCallback(async (stage: number) => {
    if (
      storyInterstitialTransitionInFlightRef.current ||
      gameStateRef.current !== "RESULT" ||
      gameModeRef.current !== "story" ||
      !result ||
      result.gameMode !== "story" ||
      (result.stageStars ?? 0) < 1 ||
      isGameplayInteractionBlocked()
    ) {
      return;
    }

    storyInterstitialTransitionInFlightRef.current = true;
    const completedStageId = result.stageId ?? selectedStageRef.current;
    const contentEligible = isStoryInterstitialContentEligible({
      stageId: completedStageId,
      newAchievements: result.newAchievements,
      starMilestoneTicketGranted: result.starMilestoneTicketGranted,
    });

    try {
      const opportunity = storyInterstitialContext
        ? resolveStoryInterstitialOpportunity(
          storyInterstitialContext,
          storyInterstitialPolicy,
          { contentEligible },
        )
        : undefined;
      recordClientTelemetry("interstitial_ad_funnel", {
        step: "opportunity",
        stageId: completedStageId,
        eligible: opportunity?.eligible ?? false,
        reason: opportunity?.reason ?? "disabled",
        successfulClearCount: opportunity?.successfulClearCount ?? 0,
        clearsSinceImpression: opportunity?.clearsSinceImpression ?? 0,
        impressionsToday: opportunity?.impressionsToday ?? 0,
      });

      const controller = storyInterstitialAdControllerRef.current;
      if (opportunity?.eligible && controller) {
        if (controller.currentStatus === "idle") {
          controller.preload();
        } else if (controller.currentStatus === "unavailable") {
          controller.retryUnavailableOnce();
        }

        if (controller.currentStatus === "ready") {
          try {
            await suspendAudioForBackground();
          } catch {
            // Audio lifecycle failures must not block a stage transition.
          }

          const showResult = await controller.showIfReady();
          await controller.waitForNativeLifecycle();
          if (document.visibilityState === "visible") {
            try {
              await resumeAudioAfterForeground(readSoundEnabled());
            } catch {
              // The next gesture can unlock audio if the WebView denied resume.
            }
          }
          recordClientTelemetry("interstitial_ad_funnel", {
            step: "show_result",
            stageId: completedStageId,
            result: showResult,
          });
          controller.preload();
        } else {
          recordClientTelemetry("interstitial_ad_funnel", {
            step: "skipped_not_ready",
            stageId: completedStageId,
            adStatus: controller.currentStatus,
          });
        }
      }
    } catch (interstitialError) {
      recordClientTelemetry("client_error", {
        code: "storyInterstitialAd.transition",
        message: interstitialError instanceof Error
          ? interstitialError.message
          : "unknown story interstitial transition error",
      });
    } finally {
      storyInterstitialTransitionInFlightRef.current = false;
      selectMode("story", stage);
      recordClientTelemetry("interstitial_ad_funnel", {
        step: "transition_continued",
        stageId: completedStageId,
      });
    }
  }, [
    isGameplayInteractionBlocked,
    result,
    selectMode,
    storyInterstitialContext,
    storyInterstitialPolicy,
  ]);

  const isDailyRound = activeRound?.gameMode === "daily" || gameMode === "ranking";
  const isGimmickActive = gameState === "PLAYING" &&
    hasActiveGimmick(roundGimmickType) &&
    elapsedMs >= roundGimmickStartMs;
  const isStoryBlindGimmick = roundGimmickType === "Blind" || roundGimmickType === "TotalDarkness";
  const isBlind = gameState === "PLAYING" && (
    isDailyRound
      ? roundGimmickType === "DailyBlind" && elapsedMs >= blindStartMs
      : isStoryBlindGimmick && elapsedMs >= blindStartMs
  );

  const currentStageId = useMemo(() => {
    return clampStoryStageIdToCatalog(
      worlds,
      serverHighestUnlockedStageId ?? resolveCurrentStageId(worlds, stars),
    );
  }, [serverHighestUnlockedStageId, worlds, stars]);
  const rewardClaimWindowOpen = isRankingTicketRewardWindowOpen({
    gameMode,
    gameState,
    hasActiveRound: Boolean(activeRound),
    hasScheduledStart: Boolean(serverStartedAtUnixMs.current),
  });
  const canClaimShareTicket = canClaimShareTicketReward({
    rewardEnabled: rewardClaimWindowOpen && shareRewardAvailable,
    remainingTickets: bootstrap.playerState.remainingTickets,
    shareBonusTicketsGrantedToday: bootstrap.playerState.shareBonusTicketsGrantedToday,
  });
  const canClaimAdTicket = canClaimAdTicketReward({
    rewardEnabled: rewardClaimWindowOpen && Boolean(
      adRewardContext &&
      isRankingTicketRewardedAdAvailable(
        adTicketStatus,
        adTicketRewardPending,
      ),
    ),
    remainingTickets: bootstrap.playerState.remainingTickets,
    adBonusTicketsGrantedToday:
      bootstrap.playerState.adBonusTicketsGrantedToday ?? 0,
    maximumAdBonusTickets:
      bootstrap.playerState.maximumAdBonusTickets ??
      RANKING_AD_TICKET_DAILY_LIMIT,
    rewardPending: adTicketRewardPending,
  });
  useEffect(() => {
    const controller = rewardedAdControllerRef.current;
    const controllerStatus = controller?.currentStatus;
    if (
      !serverBootstrap ||
      !adRewardContext ||
      !controllerStatus ||
      adTicketStatus !== controllerStatus ||
      !rewardClaimWindowOpen ||
      bootstrap.playerState.remainingTickets > 0
    ) {
      return;
    }

    const adBonusTicketsGrantedToday =
      bootstrap.playerState.adBonusTicketsGrantedToday ?? 0;
    const maximumAdBonusTickets =
      bootstrap.playerState.maximumAdBonusTickets ??
      RANKING_AD_TICKET_DAILY_LIMIT;
    const maximumReached =
      maximumAdBonusTickets > 0 &&
      adBonusTicketsGrantedToday >= maximumAdBonusTickets;
    if (
      bootstrap.playerState.adRewardEnabled !== true ||
      adTicketRewardPending ||
      maximumReached
    ) {
      return;
    }

    const reloadOpportunitySignature = [
      adRewardContext.userId,
      bootstrap.playerState.dayId,
      resolveAdOpportunityIndex(
        adBonusTicketsGrantedToday,
        { maximumAdBonusTickets },
      ),
    ].join(":");
    if (
      !rewardedAdReloadOpportunitySignaturesRef.current.has(
        reloadOpportunitySignature,
      ) &&
      shouldRetryUnavailableAdAtRewardGate({
        rewardClaimWindowOpen,
        remainingTickets: bootstrap.playerState.remainingTickets,
        adRewardEnabled: bootstrap.playerState.adRewardEnabled === true,
        adStatus: controllerStatus,
        adBonusTicketsGrantedToday,
        maximumAdBonusTickets,
        rewardPending: adTicketRewardPending,
      }) &&
      controller.retryUnavailableOnce()
    ) {
      rewardedAdReloadOpportunitySignaturesRef.current.add(
        reloadOpportunitySignature,
      );
    }

    recordRewardedAdOpportunityStep("gate_reached", {
      state: gameState,
      adStatus: controllerStatus,
      adAvailable: canClaimAdTicket,
      adBonusTicketsGrantedToday,
      maximumAdBonusTickets,
      shareAvailable: canClaimShareTicket,
      shareBonusTicketsGrantedToday:
        bootstrap.playerState.shareBonusTicketsGrantedToday,
    });
  }, [
    adTicketStatus,
    adRewardContext,
    bootstrap.playerState.adBonusTicketsGrantedToday,
    bootstrap.playerState.dayId,
    bootstrap.playerState.maximumAdBonusTickets,
    bootstrap.playerState.remainingTickets,
    bootstrap.playerState.shareBonusTicketsGrantedToday,
    bootstrap.playerState.adRewardEnabled,
    adTicketRewardPending,
    canClaimAdTicket,
    canClaimShareTicket,
    gameState,
    recordRewardedAdOpportunityStep,
    rewardClaimWindowOpen,
    serverBootstrap,
  ]);
  const recordAlternativeRewardSheetOpened = useCallback(() => {
    const playerState = serverBootstrap?.playerState;
    const controllerStatus =
      rewardedAdControllerRef.current?.currentStatus;
    if (
      !playerState ||
      !controllerStatus ||
      adTicketStatus !== controllerStatus ||
      playerState.remainingTickets > 0 ||
      playerState.adRewardEnabled !== true ||
      adTicketRewardPending
    ) {
      return;
    }

    const maximumAdBonusTickets =
      playerState.maximumAdBonusTickets ?? RANKING_AD_TICKET_DAILY_LIMIT;
    const adBonusTicketsGrantedToday =
      playerState.adBonusTicketsGrantedToday ?? 0;
    if (
      maximumAdBonusTickets > 0 &&
      adBonusTicketsGrantedToday >= maximumAdBonusTickets
    ) {
      return;
    }

    recordRewardedAdOpportunityStep("alternative_reward_opened", {
      adStatus: controllerStatus,
    });
  }, [
    adTicketRewardPending,
    adTicketStatus,
    recordRewardedAdOpportunityStep,
    serverBootstrap,
  ]);
  const retryStarting =
    gameState === "STARTING" && startOriginRef.current === "RESULT";

  return {
    gameState,
    authenticated: Boolean(authenticatedUserId),
    connected,
    connectionState,
    retryConnection,
    clockSynchronized,
    leaderboardLoading,
    leaderboardLoadingMore,
    leaderboardPageError,
    loadMoreLeaderboard,
    previousRankingPeriod,
    liveRankingsAvailable,
    setPreviousRankingPeriod,
    bootstrap,
    dailyRankingPointPolicy,
    activeRound,
    result,
    retryStarting,
    getElapsedMs,
    blind: isBlind,
    gimmickActive: isGimmickActive,
    gimmickType: roundGimmickType,
    gimmickStartMs: roundGimmickStartMs,
    error,
    startRound,
    stopRound,
    retry,
    openRanking,
    closeRanking,
    claimShareTicket,
    canClaimShareTicket,
    shareTicketClaiming,
    shareTicketRewardPending,
    nativeShareOpen,
    shareInteractionLocked,
    claimAdTicket,
    canClaimAdTicket,
    adTicketClaiming,
    adTicketStatus,
    adTicketRewardPending,
    recordAlternativeRewardSheetOpened,
    rankingPromotionEnabled: Boolean(rankingPromotionCodeRef.current),
    rankingPromotionAmount: RANKING_PROMOTION_AMOUNT,
    rankingPromotionStatus,
    rankingPromotionOutcome,
    rankingPromotionClaimRoundId,
    retryRankingPromotion,
    gameMode,
    selectedStage,
    goHome,
    goStorySelect,
    selectMode,
    advanceToNextStoryStage,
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
    titleCatalogState,
    getTitleColor
  };
}

const koreanDayFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function getKoreanDayId(unixMs: number): string {
  const parts = koreanDayFormatter.formatToParts(new Date(unixMs));
  const year = parts.find(part => part.type === "year")?.value ?? "";
  const month = parts.find(part => part.type === "month")?.value ?? "";
  const day = parts.find(part => part.type === "day")?.value ?? "";
  return `${year}${month}${day}`;
}

function getNewAdShowBlockMessage(
  reason: ReturnType<typeof resolveNewAdShowPolicy>["blockReason"],
): string {
  switch (reason) {
    case "connectionNotReady":
      return "서버 연결이 안정된 뒤 광고를 시청해 주세요.";
    case "serverClockUnavailable":
      return "서버 시간을 확인하고 있어요. 잠시 후 다시 시도해 주세요.";
    case "serverDayChanged":
      return "날짜가 바뀌었어요. 새 티켓 정보를 불러온 뒤 다시 시도해 주세요.";
    case "dayBoundaryNear":
      return "자정 3분 전부터는 새 광고를 시작할 수 없어요. 자정이 지난 뒤 다시 시도해 주세요.";
    default:
      return "광고 보상 정보를 새로고침한 뒤 다시 시도해 주세요.";
  }
}

function getShareRewardErrorMessage(error: unknown): string {
  if (error instanceof TimingSocketError) {
    switch (error.code) {
      case "shareAlreadyClaimed":
      case "shareBonusLimitReached":
        return "오늘 받을 수 있는 공유 티켓을 모두 받았어요. 내일 다시 받을 수 있어요.";
      case "shareRequiresNoTickets":
        return "남은 티켓을 모두 사용한 뒤 공유 보상을 받을 수 있어요.";
      case "invalidShareRewardClaim":
      case "invalidShareReceipt":
        return "공유 완료를 확인하지 못했어요. 다시 시도해 주세요.";
    }
  }

  return error instanceof Error ? error.message : "공유 보상을 처리하지 못했습니다.";
}

function getAdRewardErrorMessage(error: unknown): string {
  if (error instanceof TimingSocketError) {
    switch (error.code) {
      case "adBonusLimitReached":
        return "오늘 받을 수 있는 광고 티켓을 모두 받았어요. 내일 다시 받을 수 있어요.";
      case "adRequiresNoTickets":
        return "남은 티켓을 모두 사용한 뒤 광고 보상을 받을 수 있어요.";
      case "invalidAdRewardClaim":
        return "광고 완료를 확인하지 못했어요. 다시 시도해 주세요.";
      case "adRewardClaimTimeout":
      case "connectionClosed":
        return "광고 보상은 저장했어요. 서버 연결 후 버튼을 다시 눌러 받아 주세요.";
    }
  }

  return error instanceof Error ? error.message : "광고 보상을 처리하지 못했습니다.";
}
