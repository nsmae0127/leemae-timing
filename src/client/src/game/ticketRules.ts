export const SHARE_TICKET_DAILY_LIMIT = 5;
export const RANKING_TICKET_TOAST_LABEL = "데일리 랭킹전 티켓";

interface TicketRewardEligibility {
  rewardEnabled: boolean;
  remainingTickets: number;
}

interface ShareTicketEligibility extends TicketRewardEligibility {
  shareBonusTicketsGrantedToday: number;
}

export function canClaimShareTicketReward({
  rewardEnabled,
  remainingTickets,
  shareBonusTicketsGrantedToday,
}: ShareTicketEligibility): boolean {
  return rewardEnabled &&
    remainingTickets === 0 &&
    shareBonusTicketsGrantedToday < SHARE_TICKET_DAILY_LIMIT;
}

export function canClaimAdTicketReward({
  rewardEnabled,
  remainingTickets,
}: TicketRewardEligibility): boolean {
  return rewardEnabled &&
    remainingTickets === 0;
}
