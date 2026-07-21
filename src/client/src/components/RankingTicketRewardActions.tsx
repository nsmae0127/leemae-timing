import { motion } from "framer-motion";
import type { RewardedAdStatus } from "../bridge/rewardedAd";
import { resolveRankingTicketRewardActions } from "../game/rankingTicketRewardActions";

interface RankingTicketRewardActionsProps {
  remainingTickets: number;
  canClaimShareTicket: boolean;
  shareTicketClaiming: boolean;
  shareTicketRewardPending: boolean;
  shareRewardsRemaining: number;
  hasExhaustedShareRewardsToday: boolean;
  onClaimShareTicket: () => void;
  canClaimAdTicket: boolean;
  adTicketClaiming: boolean;
  adTicketStatus: RewardedAdStatus;
  adTicketRewardPending: boolean;
  hasClaimedAdTicketToday: boolean;
  onClaimAdTicket: () => void;
}

const spring = { type: "spring", stiffness: 400, damping: 15 } as const;

export function RankingTicketRewardActions({
  remainingTickets,
  canClaimShareTicket,
  shareTicketClaiming,
  shareTicketRewardPending,
  shareRewardsRemaining,
  hasExhaustedShareRewardsToday,
  onClaimShareTicket,
  canClaimAdTicket,
  adTicketClaiming,
  adTicketStatus,
  adTicketRewardPending,
  hasClaimedAdTicketToday,
  onClaimAdTicket,
}: RankingTicketRewardActionsProps) {
  const actions = resolveRankingTicketRewardActions({
    remainingTickets,
    canClaimShareTicket,
    canClaimAdTicket,
    shareTicketRewardPending,
  });
  if (!actions.visible) return null;

  return (
    <div className="space-y-3">
      {actions.showShare && (
        <motion.button
          whileTap={{ scale: 0.96 }}
          transition={spring}
          disabled={shareTicketClaiming || adTicketClaiming}
          onClick={onClaimShareTicket}
          aria-label={`친구 한 명당 랭킹전 티켓 1장 받기, 오늘 ${shareRewardsRemaining}장 남음`}
          className="clay-button-blue flex min-h-11 cursor-pointer items-center justify-center gap-1.5 px-2.5 [font-size:clamp(0.9rem,4.5vw,1.15rem)] disabled:pointer-events-none disabled:opacity-60 min-[360px]:gap-2 min-[360px]:px-4"
        >
          <span>
            {shareTicketClaiming
              ? "공유 확인 중…"
              : shareTicketRewardPending
              ? "공유 보상 티켓 받기"
              : "공유하고 티켓 받기"}
          </span>
          <span className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/15 bg-white/10 px-1.5 py-0.5 text-[11px] font-bold min-[360px]:px-2 min-[360px]:text-xs">
            <span>🎟️</span>
            <span>남은 {shareRewardsRemaining}장</span>
          </span>
        </motion.button>
      )}

      {actions.showAd && (
        <motion.button
          whileTap={{ scale: 0.96 }}
          transition={spring}
          disabled={
            shareTicketClaiming ||
            adTicketClaiming ||
            (!adTicketRewardPending &&
              (adTicketStatus === "loading" || adTicketStatus === "showing"))
          }
          onClick={onClaimAdTicket}
          aria-label="보상형 광고를 보고 랭킹전 티켓 1장 받기"
          className="clay-button-blue flex min-h-11 cursor-pointer items-center justify-center gap-1.5 px-2.5 [font-size:clamp(0.9rem,4.5vw,1.15rem)] disabled:pointer-events-none disabled:opacity-60 min-[360px]:gap-2 min-[360px]:px-4"
        >
          <span>
            {adTicketClaiming
              ? "광고 보상 확인 중…"
              : adTicketRewardPending
              ? "광고 보상 티켓 받기"
              : adTicketStatus === "loading"
              ? "광고 준비 중…"
              : adTicketStatus === "idle"
              ? "광고 다시 불러오기"
              : "광고 보고 티켓 받기"}
          </span>
          <span className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/15 bg-white/10 px-1.5 py-0.5 text-[11px] font-bold min-[360px]:px-2 min-[360px]:text-xs">
            <span>🎟️</span>
            <span>+1</span>
          </span>
        </motion.button>
      )}

      {actions.showExhausted && (
        <motion.button
          disabled
          className="clay-button-blue cursor-not-allowed opacity-60 disabled:pointer-events-none"
        >
          {hasExhaustedShareRewardsToday && hasClaimedAdTicketToday
            ? "오늘 보상 티켓 모두 받음"
            : hasExhaustedShareRewardsToday
            ? "오늘 공유 보상 받음"
            : "오늘 티켓 소진"}
        </motion.button>
      )}
    </div>
  );
}
