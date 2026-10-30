import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import type {
  DailyRankingPointBandPayload,
  DailyRankingPointPolicyPayload,
} from "../protocol";

interface RankingPointsSheetProps {
  livePeriodicRankings?: boolean;
  policy: DailyRankingPointPolicyPayload;
  onClose: () => void;
}

const targetLeaderboardLabels = {
  weekly: "주간",
  monthly: "월간",
  alltime: "통산",
} as const;

export function formatRankingPointBandLabel(
  band: DailyRankingPointBandPayload,
  topEligibleRank: number,
) {
  const rankTo = band.rankTo ?? topEligibleRank;
  return band.rankFrom === rankTo
    ? `${band.rankFrom}위`
    : `${band.rankFrom}~${rankTo}위`;
}

export function RankingPointsSheet({ policy, onClose, livePeriodicRankings = false }: RankingPointsSheetProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const targetLabels = policy.settlement.targetLeaderboards
    .map(target => targetLeaderboardLabels[target])
    .join("·");

  useEffect(() => {
    const appRoot = document.getElementById("root");
    const rootWasInert = appRoot?.hasAttribute("inert") ?? false;
    const previousRootAriaHidden = appRoot?.getAttribute("aria-hidden") ?? null;
    const previousBodyOverflow = document.body.style.overflow;
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;

    appRoot?.setAttribute("inert", "");
    closeButtonRef.current?.focus();
    appRoot?.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "hidden";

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
      className="fixed inset-0 z-[80] flex items-end bg-black/65"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <motion.section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ranking-points-title"
        aria-describedby="ranking-points-description"
        initial={{ y: prefersReducedMotion ? 0 : "100%" }}
        animate={{ y: 0 }}
        exit={{ y: prefersReducedMotion ? 0 : "100%" }}
        transition={{ duration, ease: [0.22, 1, 0.36, 1] }}
        className="ait-safe-bottom-lg relative z-10 max-h-[min(74dvh,34rem)] w-full overflow-y-auto overscroll-contain rounded-t-[1.5rem] border border-b-0 border-white/15 bg-[#11131c] px-4 pt-3 shadow-[0_-18px_40px_rgba(0,0,0,0.44)]"
      >
        <div className="mx-auto mb-3 h-1 w-14 rounded-full bg-white/20" aria-hidden="true" />

        <div className="flex items-center justify-between gap-3">
          <h2 id="ranking-points-title" className="text-xl font-black tracking-tight text-white">
            랭킹 점수 안내
          </h2>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="랭킹 점수 안내 닫기"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-xl font-bold text-white transition active:scale-95"
          >
            ×
          </button>
        </div>

        <div className="mt-2.5 space-y-2 text-sm leading-relaxed text-slate-200">
          <p id="ranking-points-description">
            {livePeriodicRankings
              ? "주간·월간에는 오늘의 일일 순위 점수가 실시간으로 합산돼요. 오늘 점수는 하루가 끝나면 확정되고, 통산에는 자정 이후 순차 반영돼요."
              : <>전날 일일 순위 보상은 매일 자정 이후 순차 반영되며, 받은 랭킹 점수는 {targetLabels} 랭킹에 모두 누적돼요.</>}
          </p>
          <p className="text-slate-400">
            {targetLabels} 랭킹에서는 별도의 기간 종료 보너스 점수를 지급하지 않아요.
          </p>
        </div>

        <div className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-white/[0.035]">
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">일일 순위별 랭킹 점수 지급 기준</caption>
            <tbody>
              {policy.bands.map(band => (
                <tr key={`${band.rankFrom}-${band.rankTo ?? "open"}`} className="border-b border-white/8 last:border-b-0">
                  <th scope="row" className="px-4 py-2.5 text-left font-bold text-slate-100">
                    {formatRankingPointBandLabel(band, policy.topEligibleRank)}
                  </th>
                  <td className="px-4 py-2.5 text-right font-mono font-black tabular-nums text-cyan-300">
                    {band.points}점
                  </td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="px-4 py-2.5 text-left font-bold text-slate-400">
                  {policy.topEligibleRank + 1}위 이하
                </th>
                <td className="px-4 py-2.5 text-right font-bold text-slate-500">지급 없음</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="mt-3 space-y-1 text-xs leading-relaxed text-slate-400">
          <p>
            검증된 일일 최고 기록으로 순위를 집계해요. 오차가 같으면 기록을 먼저 달성한 유저가 앞서요.
          </p>
          <p>
            {targetLabels} 랭킹 점수가 같으면 해당 기간에 점수를 처음 받은 시각이 빠른 유저가 앞서요.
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
