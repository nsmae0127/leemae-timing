import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import type { RewardedAdStatus } from "../bridge/rewardedAd";
import { resolveRankingTicketRewardActions } from "../game/rankingTicketRewardActions";
import { SHARE_TICKET_DAILY_LIMIT } from "../game/ticketRules";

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
  onClaimAdTicket: () => void;
}

interface RankingTicketRewardSheetProps extends RankingTicketRewardActionsProps {
  onClose: () => void;
}

const spring = { type: "spring", stiffness: 400, damping: 15 } as const;

function getAdActionLabel(
  status: RewardedAdStatus,
  claiming: boolean,
  rewardPending: boolean,
): string {
  if (claiming) return "광고 보상 확인 중…";
  if (rewardPending) return "광고 보상 티켓 받기";
  if (status === "loading") return "광고 준비 중…";
  if (status === "idle") return "광고 불러오기";
  if (status === "disabled" || status === "unavailable") {
    return "지금은 광고가 없어요";
  }
  if (status === "showing") return "광고 재생 중…";
  return "광고 보고 1장 받기";
}

export function RankingTicketRewardSheet({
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
  onClaimAdTicket,
  onClose,
}: RankingTicketRewardSheetProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const shareRewardsClaimed = Math.max(
    0,
    SHARE_TICKET_DAILY_LIMIT - shareRewardsRemaining,
  );
  const anyClaimInFlight = shareTicketClaiming || adTicketClaiming;
  const adBusy = adTicketStatus === "loading" || adTicketStatus === "showing";
  const adDisabled = anyClaimInFlight || !canClaimAdTicket || adBusy;
  const shareDisabled = anyClaimInFlight ||
    (!canClaimShareTicket && !shareTicketRewardPending);

  useEffect(() => {
    const appRoot = document.getElementById("root");
    const rootWasInert = appRoot?.hasAttribute("inert") ?? false;
    const previousRootAriaHidden = appRoot?.getAttribute("aria-hidden") ?? null;
    const previousBodyOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    appRoot?.setAttribute("inert", "");
    appRoot?.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key !== "Tab") return;
      const focusable = Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!dialogRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      if (!rootWasInert) appRoot?.removeAttribute("inert");
      if (previousRootAriaHidden === null) {
        appRoot?.removeAttribute("aria-hidden");
      } else {
        appRoot?.setAttribute("aria-hidden", previousRootAriaHidden);
      }
      previouslyFocused?.focus();
    };
  }, [onClose]);

  const duration = prefersReducedMotion ? 0 : 0.18;
  const sheet = (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration }}
      className="fixed inset-0 z-[90] flex items-end bg-black/70"
    >
      <button
        type="button"
        aria-label="티켓 받기 닫기"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <motion.section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ticket-reward-sheet-title"
        aria-describedby="ticket-reward-sheet-description"
        initial={{ y: prefersReducedMotion ? 0 : "100%" }}
        animate={{ y: 0 }}
        transition={{ duration, ease: [0.22, 1, 0.36, 1] }}
        className="ait-safe-bottom-lg relative z-10 w-full rounded-t-[1.5rem] border border-b-0 border-white/15 bg-[#11131c] px-4 pt-3 shadow-[0_-18px_40px_rgba(0,0,0,0.48)]"
      >
        <div className="mx-auto mb-3 h-1 w-14 rounded-full bg-white/20" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2
              id="ticket-reward-sheet-title"
              className="text-xl font-black tracking-tight text-white"
            >
              랭킹전 티켓 받기
            </h2>
            <p
              id="ticket-reward-sheet-description"
              className="mt-1 text-xs font-semibold text-slate-400"
            >
              원하는 방법으로 티켓 1장을 받아 바로 도전하세요.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="티켓 받기 닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-xl font-bold text-white transition active:scale-95"
          >
            ×
          </button>
        </div>

        <div className="mt-4 space-y-2.5">
          <motion.button
            whileTap={adDisabled ? undefined : { scale: 0.98 }}
            transition={spring}
            type="button"
            disabled={adDisabled}
            onClick={onClaimAdTicket}
            className="flex min-h-[4.75rem] w-full items-center gap-3 rounded-2xl border border-blue-300/25 bg-gradient-to-r from-blue-600/95 to-indigo-600/95 px-4 text-left shadow-[0_10px_24px_rgba(49,130,246,0.22)] transition disabled:opacity-50"
          >
            <span
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/15 text-xl"
              aria-hidden="true"
            >
              ▶
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-black text-white">
                {getAdActionLabel(
                  adTicketStatus,
                  adTicketClaiming,
                  adTicketRewardPending,
                )}
              </span>
              <span className="mt-0.5 block text-xs font-semibold text-blue-100/85">
                시청 완료 시 1장 · 횟수 제한 없음
              </span>
            </span>
            <span className="shrink-0 rounded-full bg-white/15 px-2.5 py-1 text-xs font-black text-white">
              🎟️ +1
            </span>
          </motion.button>

          <motion.button
            whileTap={shareDisabled ? undefined : { scale: 0.98 }}
            transition={spring}
            type="button"
            disabled={shareDisabled}
            onClick={onClaimShareTicket}
            className="flex min-h-[4.75rem] w-full items-center gap-3 rounded-2xl border border-white/12 bg-white/[0.065] px-4 text-left transition disabled:opacity-45"
          >
            <span
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-xl"
              aria-hidden="true"
            >
              ↗
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-base font-black text-white">
                {shareTicketClaiming
                  ? "공유 확인 중…"
                  : shareTicketRewardPending
                  ? "공유 보상 티켓 받기"
                  : hasExhaustedShareRewardsToday
                  ? "오늘의 공유 보상 완료"
                  : "친구에게 공유하고 받기"}
              </span>
              <span className="mt-0.5 block text-xs font-semibold text-slate-400">
                친구 1명당 1장 · 오늘 {shareRewardsClaimed}/{SHARE_TICKET_DAILY_LIMIT}장 받음
              </span>
            </span>
            <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-black text-slate-200">
              🎟️ +1
            </span>
          </motion.button>
        </div>

        {!canClaimAdTicket && hasExhaustedShareRewardsToday && (
          <p className="mt-3 text-center text-xs font-semibold text-slate-500">
            광고가 준비되면 다시 이용할 수 있어요.
          </p>
        )}
      </motion.section>
    </motion.div>
  );

  return typeof document === "undefined"
    ? sheet
    : createPortal(sheet, document.body);
}

export function RankingTicketRewardActions(props: RankingTicketRewardActionsProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const actions = resolveRankingTicketRewardActions({
    remainingTickets: props.remainingTickets,
    canClaimShareTicket: props.canClaimShareTicket,
    canClaimAdTicket: props.canClaimAdTicket,
    shareTicketRewardPending: props.shareTicketRewardPending,
  });

  useEffect(() => {
    if (props.remainingTickets > 0) setPickerOpen(false);
  }, [props.remainingTickets]);

  if (!actions.visible) return null;

  return (
    <>
      <motion.button
        whileTap={{ scale: 0.96 }}
        transition={spring}
        type="button"
        disabled={props.shareTicketClaiming || props.adTicketClaiming}
        onClick={() => setPickerOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={pickerOpen}
        className="clay-button-blue flex min-h-11 cursor-pointer items-center justify-center gap-2 disabled:pointer-events-none disabled:opacity-60"
      >
        <span aria-hidden="true">🎟️</span>
        <span>티켓 받기</span>
      </motion.button>

      {pickerOpen && (
        <RankingTicketRewardSheet
          {...props}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}
