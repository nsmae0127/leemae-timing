import type { GameState } from "./stateMachine";

export interface RankingTicketRewardWindowInput {
  gameMode: "ranking" | "story";
  gameState: GameState;
  hasActiveRound?: boolean;
  hasPendingStart?: boolean;
  hasScheduledStart?: boolean;
  startRequestInFlight?: boolean;
}

export function isRankingTicketRewardWindowOpen({
  gameMode,
  gameState,
  hasActiveRound = false,
  hasPendingStart = false,
  hasScheduledStart = false,
  startRequestInFlight = false,
}: RankingTicketRewardWindowInput): boolean {
  return (
    gameMode === "ranking" &&
    (gameState === "READY" || gameState === "RESULT") &&
    !hasActiveRound &&
    !hasPendingStart &&
    !hasScheduledStart &&
    !startRequestInFlight
  );
}

export interface RankingTicketRewardActionInput {
  remainingTickets: number;
  canClaimShareTicket: boolean;
  canClaimAdTicket: boolean;
  shareTicketRewardPending: boolean;
}

export interface RankingTicketRewardActionState {
  visible: boolean;
  showShare: boolean;
  showAd: boolean;
  showExhausted: boolean;
}

export function resolveRankingTicketRewardActions({
  remainingTickets,
  canClaimShareTicket,
  canClaimAdTicket,
  shareTicketRewardPending,
}: RankingTicketRewardActionInput): RankingTicketRewardActionState {
  const visible = remainingTickets <= 0;
  const showAd = visible && canClaimAdTicket && !shareTicketRewardPending;
  const showShare =
    visible &&
    canClaimShareTicket &&
    (shareTicketRewardPending || !showAd);

  return {
    visible,
    showShare,
    showAd,
    showExhausted: visible && !showShare && !showAd,
  };
}
