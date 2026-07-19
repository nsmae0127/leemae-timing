export interface RankingTicketRewardActionInput {
  remainingTickets: number;
  canClaimShareTicket: boolean;
  canClaimAdTicket: boolean;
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
}: RankingTicketRewardActionInput): RankingTicketRewardActionState {
  const visible = remainingTickets <= 0;
  const showShare = visible && canClaimShareTicket;
  const showAd = visible && canClaimAdTicket;

  return {
    visible,
    showShare,
    showAd,
    showExhausted: visible && !showShare && !showAd,
  };
}
