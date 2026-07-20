import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import type {
  RankingPromotionClaimOutcome,
  RankingPromotionClaimStatus,
} from "../bridge/promotionReward";

export type RankingPromotionDisplayStatus =
  | "available"
  | RankingPromotionClaimStatus;

interface RankingPromotionBannerProps {
  amount: number;
  isDetailsOpen: boolean;
  onOpenDetails: () => void;
}

interface RankingPromotionSheetProps {
  amount: number;
  onClose: () => void;
}

interface RankingPromotionResultStatusProps {
  amount: number;
  status: RankingPromotionDisplayStatus;
  outcome?: RankingPromotionClaimOutcome;
  onRetry: () => void;
}

export function shouldShowRankingPromotionInvitation(
  status: RankingPromotionDisplayStatus,
): boolean {
  return status === "available";
}

export function shouldPersistRankingPromotionStatus(
  status: RankingPromotionDisplayStatus,
): boolean {
  return status === "pending" ||
    status === "unsupported" ||
    status === "ended" ||
    status === "exhausted" ||
    status === "misconfigured";
}

export function RankingPromotionBanner({
  amount,
  isDetailsOpen,
  onOpenDetails,
}: RankingPromotionBannerProps) {
  return (
    <aside
      className="mb-2 grid min-h-[4.25rem] grid-cols-[1.75rem_minmax(0,1fr)_3rem] items-center gap-2 rounded-[1.05rem] border border-cyan-300/25 bg-cyan-300/[0.07] px-3 py-2 text-left"
      aria-label="토스 포인트 프로모션 안내"
    >
      <span
        className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-300/10 text-sm"
        aria-hidden="true"
      >
        🎁
      </span>
      <span className="min-w-0">
        <strong className="block break-keep text-xs font-extrabold leading-relaxed text-white min-[380px]:text-[13px]">
          첫 랭킹전 완료 시 토스 포인트 {amount}P
        </strong>
        <span className="mt-0.5 block break-keep text-[11px] font-semibold leading-snug text-slate-400">
          기간 중 1회 · 완료 즉시 지급
        </span>
      </span>
      <button
        type="button"
        onClick={onOpenDetails}
        aria-label={`토스 포인트 ${amount}P 프로모션 상세 안내 열기`}
        aria-haspopup="dialog"
        aria-expanded={isDetailsOpen}
        className="flex min-h-11 min-w-11 items-center justify-center rounded-xl text-[11px] font-extrabold text-cyan-300 underline decoration-cyan-300/60 underline-offset-4 transition active:scale-95"
      >
        자세히
      </button>
    </aside>
  );
}

export function RankingPromotionSheet({
  amount,
  onClose,
}: RankingPromotionSheetProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const prefersReducedMotion = useReducedMotion();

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
      exit={{ opacity: 0 }}
      transition={{ duration }}
      className="fixed inset-0 z-[85] flex items-end bg-black/65"
    >
      <div
        onClick={onClose}
        aria-hidden="true"
        className="absolute inset-0 cursor-default"
      />
      <motion.section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ranking-promotion-title"
        aria-describedby="ranking-promotion-description"
        initial={{ y: prefersReducedMotion ? 0 : "100%" }}
        animate={{ y: 0 }}
        exit={{ y: prefersReducedMotion ? 0 : "100%" }}
        transition={{ duration, ease: [0.22, 1, 0.36, 1] }}
        className="ait-safe-bottom-lg relative z-10 max-h-[min(78dvh,36rem)] w-full overflow-y-auto overscroll-contain rounded-t-[1.5rem] border border-b-0 border-white/15 bg-[#11131c] px-4 pt-3 shadow-[0_-18px_40px_rgba(0,0,0,0.44)]"
      >
        <div className="mx-auto mb-3 h-1 w-14 rounded-full bg-white/20" aria-hidden="true" />

        <div className="flex items-center justify-between gap-3">
          <h2
            id="ranking-promotion-title"
            className="text-xl font-black tracking-tight text-white"
          >
            토스 포인트 {amount}P 프로모션
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="프로모션 상세 안내 닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-xl font-bold text-white transition active:scale-95"
          >
            ×
          </button>
        </div>

        <p
          id="ranking-promotion-description"
          className="mt-2.5 break-keep text-sm leading-relaxed text-slate-200"
        >
          프로모션 기간 중 유효한 일일 랭킹전을 처음 완료하면 토스 포인트 {amount}P를 지급해요.
        </p>

        <dl className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035] text-xs">
          <PromotionCondition label="참여 조건" value="유효한 일일 랭킹전 완료" />
          <PromotionCondition label="지급 혜택" value={`토스 포인트 ${amount}P`} />
          <PromotionCondition label="지급 시점" value="서버 검증 완료 즉시" />
          <PromotionCondition label="참여 횟수" value="프로모션 기간 중 계정당 1회" />
        </dl>

        <div className="mt-3 space-y-2 break-keep text-xs leading-relaxed text-slate-400">
          <p>
            점수·순위·승패는 지급 조건에 영향을 주지 않아요. 비정상·중복 참여 또는 서버 검증에 실패한 기록은 지급되지 않습니다.
          </p>
          <p className="border-t border-white/10 pt-2 text-slate-300">
            예산 소진 시 조기 종료될 수 있으며, 본 프로모션은 사전 고지 없이 중단될 수 있습니다.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-4 min-h-11 w-full rounded-2xl border border-white/15 bg-white/10 px-4 text-sm font-black text-white transition hover:bg-white/15 active:scale-[0.99]"
        >
          확인
        </button>
      </motion.section>
    </motion.div>
  );

  return typeof document === "undefined"
    ? sheet
    : createPortal(sheet, document.body);
}

export function RankingPromotionResultStatus({
  amount,
  status,
  outcome,
  onRetry,
}: RankingPromotionResultStatusProps) {
  const presentation = getResultPresentation(
    amount,
    status,
    outcome,
  );
  if (!presentation) return null;

  return (
    <div
      className={`mx-auto mt-3 flex w-full max-w-xs items-center gap-3 rounded-2xl border px-3.5 py-3 text-left ${presentation.className}`}
      role="status"
      aria-live="polite"
    >
      <span
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.055] text-base"
        aria-hidden="true"
      >
        {presentation.icon}
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block break-keep text-xs font-extrabold leading-relaxed text-white">
          {presentation.title}
        </strong>
        <span className="mt-0.5 block break-keep text-[11px] font-semibold leading-relaxed text-slate-400">
          {presentation.description}
        </span>
      </span>
      {presentation.retry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 shrink-0 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-[11px] font-extrabold text-cyan-300 transition active:scale-95"
        >
          다시 확인
        </button>
      )}
    </div>
  );
}

function PromotionCondition({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-3 border-t border-white/8 px-3 py-2.5 first:border-t-0">
      <dt className="text-slate-400">{label}</dt>
      <dd className="m-0 break-keep text-right font-bold text-white">{value}</dd>
    </div>
  );
}

function getResultPresentation(
  amount: number,
  status: RankingPromotionDisplayStatus,
  outcome?: RankingPromotionClaimOutcome,
) {
  if (status === "granted") {
    if (outcome?.source === "cache") return null;
    const alreadyGranted = outcome?.source === "alreadyGranted";
    return {
      className: "border-emerald-300/25 bg-emerald-300/[0.07]",
      icon: "✓",
      title: alreadyGranted
        ? "이미 지급된 프로모션이에요"
        : `토스 포인트 ${amount}P 지급 완료`,
      description: alreadyGranted
        ? "토스 포인트는 프로모션 기간 중 계정당 1회 지급돼요."
        : "프로모션 참여가 완료됐어요.",
      retry: false,
    };
  }

  if (status === "pending") {
    const needsRetry = Boolean(outcome?.errorCode);
    return {
      className: "border-cyan-300/25 bg-cyan-300/[0.06]",
      icon: "⏳",
      title: needsRetry
        ? "토스 포인트 지급 상태를 확인해 주세요"
        : "토스 포인트 지급 확인 중",
      description: needsRetry
        ? "잠시 후 다시 확인하면 이어서 처리할 수 있어요."
        : "서버 검증이 끝나면 자동으로 반영돼요.",
      retry: needsRetry,
    };
  }

  if (status === "unsupported") {
    return {
      className: "border-white/10 bg-white/[0.025]",
      icon: "↗",
      title: "토스 앱 업데이트가 필요해요",
      description: "최신 버전의 토스 앱에서 지급 상태를 다시 확인해 주세요.",
      retry: false,
    };
  }

  if (status === "exhausted") {
    return {
      className: "border-white/10 bg-white/[0.025]",
      icon: "—",
      title: "프로모션 예산이 소진됐어요",
      description: "현재는 토스 포인트 혜택을 받을 수 없어요.",
      retry: false,
    };
  }

  if (status === "ended") {
    return {
      className: "border-white/10 bg-white/[0.025]",
      icon: "—",
      title: "프로모션이 종료됐어요",
      description: "현재는 토스 포인트 혜택을 받을 수 없어요.",
      retry: false,
    };
  }

  if (status === "misconfigured") {
    return {
      className: "border-white/10 bg-white/[0.025]",
      icon: "!",
      title: "현재 리워드를 지급할 수 없어요",
      description: "게임은 그대로 이용할 수 있어요.",
      retry: false,
    };
  }

  return null;
}
