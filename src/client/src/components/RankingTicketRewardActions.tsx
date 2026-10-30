import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import type { RewardedAdStatus } from "../bridge/rewardedAd";
import { resolveRankingTicketRewardActions } from "../game/rankingTicketRewardActions";
import { SHARE_TICKET_DAILY_LIMIT } from "../game/ticketRules";
import { isIosApp } from "../platform/runtime";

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
  adBonusTicketsGrantedToday: number;
  maximumAdBonusTickets: number;
  onClaimAdTicket: () => void;
  onAlternativeRewardsOpen?: () => void;
}

interface RankingTicketRewardSheetProps extends RankingTicketRewardActionsProps {
  onClose: () => void;
}

const spring = { type: "spring", stiffness: 400, damping: 15 } as const;

function getDirectAdLabel({
  claiming,
  rewardPending,
  status,
}: {
  claiming: boolean;
  rewardPending: boolean;
  status: RewardedAdStatus;
}): string {
  if (claiming) return "광고 보상 확인 중…";
  if (rewardPending) return "광고 보상 티켓 받기";
  if (status === "showing") return "광고 시청 중…";
  if (status === "loading" || status === "idle") return "광고 불러오는 중…";
  return "광고 보고 한 번 더 도전";
}

export function RankingTicketRewardSheet({
  canClaimShareTicket,
  shareTicketClaiming,
  shareTicketRewardPending,
  shareRewardsRemaining,
  hasExhaustedShareRewardsToday,
  onClaimShareTicket,
  adTicketClaiming,
  onClose,
}: RankingTicketRewardSheetProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const shareRewardsClaimed = Math.max(
    0,
    SHARE_TICKET_DAILY_LIMIT - shareRewardsRemaining,
  );
  const shareDisabled =
    shareTicketClaiming ||
    adTicketClaiming ||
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
        aria-label="다른 티켓 받기 닫기"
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
              다른 방법으로 티켓 받기
            </h2>
            <p
              id="ticket-reward-sheet-description"
              className="mt-1 text-xs font-semibold text-slate-400"
            >
              공유 보상은 광고 티켓과 별도로 운영돼요.
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="다른 티켓 받기 닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-xl font-bold text-white transition active:scale-95"
          >
            ×
          </button>
        </div>

        <motion.button
          whileTap={shareDisabled ? undefined : { scale: 0.98 }}
          transition={spring}
          type="button"
          disabled={shareDisabled}
          onClick={onClaimShareTicket}
          className="mt-4 flex min-h-[4.25rem] w-full items-center gap-3 rounded-2xl border border-white/12 bg-white/[0.065] px-4 text-left transition disabled:opacity-45"
        >
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[0.9rem] bg-white/10 text-xl"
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
                : "친구에게 공유하기"}
            </span>
            <span className="mt-0.5 block text-xs font-semibold text-slate-400">
              {isIosApp ? "공유 완료 1회당 1장" : "친구 1명당 1장"} · 오늘 {shareRewardsClaimed}/{SHARE_TICKET_DAILY_LIMIT}장 받음
            </span>
          </span>
          <span
            className="shrink-0 text-xl font-black text-slate-400"
            aria-hidden="true"
          >
            ›
          </span>
        </motion.button>

        <p className="mt-3 text-center text-[11px] font-semibold leading-relaxed text-slate-500">
          공유 완료가 확인되면 티켓이 바로 지급돼요.
        </p>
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
  const adBonusTicketsGrantedToday = Math.max(
    0,
    props.adBonusTicketsGrantedToday,
  );
  const maximumAdBonusTickets = Math.max(0, props.maximumAdBonusTickets);
  const adLimitReached =
    maximumAdBonusTickets > 0 &&
    adBonusTicketsGrantedToday >= maximumAdBonusTickets;
  const anyClaimInFlight =
    props.shareTicketClaiming || props.adTicketClaiming;
  const adBusy =
    props.adTicketClaiming || props.adTicketStatus === "showing";
  const directAdAvailable =
    actions.adAvailable &&
    (
      props.adTicketRewardPending ||
      props.adTicketStatus === "ready"
    );
  const adPreparing =
    actions.adAvailable &&
    !props.adTicketRewardPending &&
    (
      props.adTicketStatus === "idle" ||
      props.adTicketStatus === "loading"
    );
  const shareAvailable = actions.shareAvailable;
  const fallbackToShare =
    !directAdAvailable &&
    !adBusy &&
    !adPreparing &&
    shareAvailable;
  const noAvailableReward =
    !directAdAvailable &&
    !adBusy &&
    !adPreparing &&
    !shareAvailable;

  const closePicker = useCallback(() => setPickerOpen(false), []);
  const openPicker = useCallback(() => {
    if (!shareAvailable || anyClaimInFlight) return;
    props.onAlternativeRewardsOpen?.();
    setPickerOpen(true);
  }, [
    anyClaimInFlight,
    props.onAlternativeRewardsOpen,
    shareAvailable,
  ]);

  useEffect(() => {
    if (props.remainingTickets > 0 || !shareAvailable) {
      setPickerOpen(false);
    }
  }, [props.remainingTickets, shareAvailable]);

  if (!actions.visible) return null;

  const primaryLabel = fallbackToShare
    ? "다른 방법으로 티켓 받기"
    : noAvailableReward
    ? adLimitReached
      ? "오늘 받을 수 있는 티켓을 모두 받았어요"
      : "지금은 티켓을 받을 수 없어요"
    : getDirectAdLabel({
      claiming: props.adTicketClaiming,
      rewardPending: props.adTicketRewardPending,
      status: props.adTicketStatus,
    });
  const primaryDisabled =
    anyClaimInFlight ||
    adPreparing ||
    noAvailableReward;
  const adMeta = props.adTicketClaiming
    ? "티켓 지급 여부를 확인하고 있어요"
    : props.adTicketStatus === "showing"
    ? "시청이 끝날 때까지 잠시 기다려 주세요"
    : props.adTicketRewardPending
    ? "완료한 광고의 티켓 지급을 다시 확인할 수 있어요"
    : adLimitReached
    ? `오늘 광고 보상 ${adBonusTicketsGrantedToday}/${maximumAdBonusTickets}장 · 내일 다시 가능`
    : props.adTicketStatus === "disabled" ||
        props.adTicketStatus === "unavailable"
    ? "지금은 광고를 이용할 수 없어요"
    : adPreparing
    ? "광고를 준비하고 있어요"
    : maximumAdBonusTickets > 0
    ? `시청 완료 시 티켓 1장 · 오늘 ${adBonusTicketsGrantedToday}/${maximumAdBonusTickets}장`
    : "시청 완료 시 티켓 1장";

  return (
    <div className="grid w-full gap-1.5">
      {fallbackToShare && (
        <p className="px-2 text-center text-xs font-semibold leading-relaxed text-slate-300">
          광고 대신 공유 보상으로 티켓을 받을 수 있어요.
        </p>
      )}
      <motion.button
        whileTap={primaryDisabled ? undefined : { scale: 0.96 }}
        transition={spring}
        type="button"
        disabled={primaryDisabled}
        onClick={fallbackToShare ? openPicker : props.onClaimAdTicket}
        aria-busy={adBusy || props.adTicketClaiming}
        aria-haspopup={fallbackToShare ? "dialog" : undefined}
        aria-expanded={fallbackToShare ? pickerOpen : undefined}
        className="clay-button-blue flex min-h-14 cursor-pointer items-center justify-center gap-2 px-4 disabled:pointer-events-none disabled:cursor-wait disabled:opacity-60"
      >
        <span aria-hidden="true">
          {fallbackToShare || noAvailableReward ? "🎟️" : "▶"}
        </span>
        <span>{primaryLabel}</span>
      </motion.button>
      <p
        className="min-h-[1.2rem] px-2 text-center text-xs font-semibold leading-relaxed text-slate-400"
        role="status"
        aria-live="polite"
      >
        {adMeta}
      </p>

      {shareAvailable && !fallbackToShare && (
        <button
          type="button"
          disabled={anyClaimInFlight}
          onClick={openPicker}
          aria-haspopup="dialog"
          aria-expanded={pickerOpen}
          className="min-h-11 rounded-2xl px-4 text-sm font-bold text-slate-400 transition hover:bg-white/5 hover:text-white active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50"
        >
          다른 방법으로 티켓 받기
        </button>
      )}

      {pickerOpen && shareAvailable && (
        <RankingTicketRewardSheet
          {...props}
          onClose={closePicker}
        />
      )}
    </div>
  );
}
