import { motion } from "framer-motion";
import type { RankingPromotionClaimStatus } from "../bridge/promotionReward";

export type RankingPromotionDisplayStatus =
  | "available"
  | RankingPromotionClaimStatus;

interface RankingPromotionStartActionProps {
  disabled: boolean;
  label: string;
  onStart: () => void;
}

export function shouldShowRankingPromotionInvitation(
  status: RankingPromotionDisplayStatus,
): boolean {
  return status === "available";
}

export function RankingPromotionStartAction({
  disabled,
  label,
  onStart,
}: RankingPromotionStartActionProps) {
  return (
    <motion.button
      whileTap={disabled ? undefined : { scale: 0.96 }}
      type="button"
      onClick={onStart}
      disabled={disabled}
      className="clay-button-blue cursor-pointer disabled:pointer-events-none"
    >
      {label}
    </motion.button>
  );
}
