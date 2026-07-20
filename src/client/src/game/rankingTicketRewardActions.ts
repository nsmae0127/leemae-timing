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
