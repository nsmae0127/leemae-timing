export const SHARE_TICKET_DAILY_LIMIT = 1;

interface ShareTicketEligibility {
  rewardEnabled: boolean;
  remainingTickets: number;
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
