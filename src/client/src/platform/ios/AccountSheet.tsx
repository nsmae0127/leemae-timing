import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import type { IosAccountAction } from "./native";

export function IosProfileIcon({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" className={className} aria-hidden="true">
      <circle cx="12" cy="8" r="3.4" />
      <path d="M4.8 20v-1.4a7.2 6.2 0 0 1 14.4 0V20" />
    </svg>
  );
}

interface IosAccountSheetProps {
  authenticated: boolean;
  equippedTitle: string;
  titleColor: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onClose: () => void;
  onAction: (action: IosAccountAction) => void;
}

export function IosAccountSheet({
  authenticated, equippedTitle, titleColor, soundEnabled, onToggleSound, onClose, onAction,
}: IosAccountSheetProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const reducedMotion = useReducedMotion();
  const adsEnabled = Boolean(import.meta.env.VITE_IOS_REWARDED_AD_ID || import.meta.env.VITE_IOS_INTERSTITIAL_AD_ID);

  useEffect(() => {
    const root = document.getElementById("root");
    const wasInert = root?.hasAttribute("inert");
    const previousAriaHidden = root?.getAttribute("aria-hidden");
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    root?.setAttribute("inert", "");
    closeRef.current?.focus();
    root?.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
      if (event.key !== "Tab") return;
      const controls = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), [href], [tabindex="0"]') ?? []);
      const first = controls[0];
      const last = controls.at(-1);
      if (!first || !last) return;
      if (!dialogRef.current?.contains(document.activeElement)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      if (!wasInert) root?.removeAttribute("inert");
      if (previousAriaHidden == null) root?.removeAttribute("aria-hidden");
      else root?.setAttribute("aria-hidden", previousAriaHidden);
      previousFocus?.focus();
    };
  }, [onClose]);

  const rows: { label: string; action: IosAccountAction }[] = [
    { label: "Game Center · 친구 랭킹", action: "gameCenterLeaderboard" },
    { label: "Game Center · 도전 과제", action: "gameCenterAchievements" },
    { label: "개인정보 처리방침", action: "privacy" },
    ...(adsEnabled ? [{ label: "광고 개인정보 설정", action: "adPrivacy" as const }] : []),
    { label: "고객 지원", action: "support" },
  ];

  return createPortal(
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18 }}
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/65 text-white">
      <div className="absolute inset-0" aria-hidden="true" onClick={onClose} />
      <motion.section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="ios-account-title"
        initial={{ y: reducedMotion ? 0 : "100%" }} animate={{ y: 0 }} exit={{ y: reducedMotion ? 0 : "100%" }}
        transition={{ duration: reducedMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="ait-safe-bottom-lg relative max-h-[90dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[2rem] border border-b-0 border-white/10 bg-[#11131c] px-5 pt-3 shadow-[0_-12px_60px_rgba(0,0,0,0.4)]">
        <div className="mx-auto h-1 w-10 rounded-full bg-white/20" aria-hidden="true" />
        <div className="mt-2 flex items-center justify-between">
          <h2 id="ios-account-title" className="text-xl font-black tracking-tight">내 계정</h2>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="계정 메뉴 닫기"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-2xl text-slate-300 transition active:scale-95">×</button>
        </div>
        <div className="flex items-center gap-3.5 py-5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-cyan-200/15 bg-cyan-200/[0.08] text-cyan-200">
            <IosProfileIcon className="h-8 w-8" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-200">{authenticated ? "Apple로 로그인됨" : "Apple 로그인 확인 중"}</p>
            <p className="mt-1.5 truncate text-sm font-bold" style={{ color: titleColor }}><span aria-hidden="true">✨ </span>{equippedTitle}</p>
          </div>
        </div>
        <div className="overflow-hidden rounded-2xl border border-white/8 bg-white/[0.035]">
          <button type="button" role="switch" aria-checked={soundEnabled} aria-label="게임 사운드" onClick={onToggleSound}
            className="flex min-h-16 w-full items-center justify-between gap-4 px-4 py-3 text-left active:bg-white/5">
            <span><span className="block text-sm font-semibold">사운드</span><span className="mt-0.5 block text-xs text-slate-400">게임 효과음</span></span>
            <span className={`flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors ${soundEnabled ? "bg-cyan-300" : "bg-slate-600"}`} aria-hidden="true">
              <span className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${soundEnabled ? "translate-x-5" : "translate-x-0"}`} />
            </span>
          </button>
        </div>
        <div className="mt-4 overflow-hidden rounded-2xl border border-white/8 bg-white/[0.035]">
          {rows.map(row => (
            <button key={row.action} type="button" onClick={() => onAction(row.action)}
              className="flex min-h-13 w-full items-center justify-between border-b border-white/7 px-4 py-3.5 text-left text-sm font-semibold last:border-b-0 active:bg-white/5">
              {row.label}<span className="text-lg font-normal text-slate-500" aria-hidden="true">›</span>
            </button>
          ))}
        </div>
        <button type="button" disabled={!authenticated} onClick={() => onAction("logout")}
          className="mt-4 min-h-13 w-full rounded-2xl border border-white/8 bg-white/[0.035] px-4 py-3.5 text-sm font-semibold text-slate-200 active:bg-white/10 disabled:opacity-40">로그아웃</button>
        <div className="flex justify-center pb-2 pt-1">
          <button type="button" disabled={!authenticated} onClick={() => onAction("delete")}
            className="min-h-11 px-5 text-xs font-medium text-rose-300/80 disabled:opacity-40">계정 삭제</button>
        </div>
      </motion.section>
    </motion.div>, document.body,
  );
}
