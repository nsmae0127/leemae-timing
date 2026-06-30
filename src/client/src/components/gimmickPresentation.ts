import type { TargetAndTransition, Transition } from "framer-motion";

export function getDailyGimmickBadgeClass(gimmickType?: string) {
  switch (gimmickType) {
    case "DailyShake":
      return "bg-blue-500/10 text-blue-300 border border-blue-500/20";
    case "DailyGlitch":
      return "bg-rose-500/10 text-rose-300 border border-rose-500/20";
    case "DailyPulse":
      return "bg-purple-500/10 text-purple-300 border border-purple-500/20";
    case "DailyBlind":
    default:
      return "bg-red-500/10 text-red-300 border border-red-500/20";
  }
}

export function getGimmickDisplayName(gimmickType?: string) {
  switch (gimmickType) {
    case "Blind":
    case "DailyBlind":
      return "블라인드";
    case "TotalDarkness":
      return "완전 암전";
    case "Shake":
    case "DailyShake":
      return "흔들림";
    case "BlurGlitch":
    case "DailyGlitch":
      return "화면 글리치";
    case "GhostTrail":
      return "잔상";
    case "Pulse":
    case "DailyPulse":
      return "맥동";
    case "ComplexGlitch":
      return "복합 글리치";
    default:
      return "기믹 없음";
  }
}

export function isBlindGimmick(gimmickType?: string) {
  return gimmickType === "Blind" || gimmickType === "TotalDarkness" || gimmickType === "DailyBlind";
}

export function isGlitchGimmick(gimmickType?: string) {
  return gimmickType === "BlurGlitch" ||
    gimmickType === "ComplexGlitch" ||
    gimmickType === "GhostTrail" ||
    gimmickType === "DailyGlitch";
}

export function getGimmickActiveLabel(gimmickType: string) {
  switch (gimmickType) {
    case "Blind":
    case "TotalDarkness":
    case "DailyBlind":
      return "블라인드!";
    case "Shake":
    case "DailyShake":
      return "흔들림!";
    case "BlurGlitch":
    case "DailyGlitch":
      return "글리치!";
    case "GhostTrail":
      return "잔상!";
    case "Pulse":
    case "DailyPulse":
      return "맥동!";
    case "ComplexGlitch":
      return "복합 교란!";
    default:
      return "측정 중...";
  }
}

export function getTimerAnimation(
  gimmickType: string,
  active: boolean,
  blind: boolean,
): TargetAndTransition | undefined {
  if (blind) {
    return { filter: ["blur(0px)", "blur(2px)", "blur(0px)"], opacity: [1, 0.4, 1] };
  }

  if (!active) return undefined;

  switch (gimmickType) {
    case "Shake":
    case "DailyShake":
      return { x: [-3, 3, -2, 2, 0], rotate: [-0.5, 0.5, -0.25, 0.25, 0] };
    case "BlurGlitch":
    case "DailyGlitch":
      return {
        x: [-2, 2, -4, 3, 0],
        skewX: [0, -4, 5, -2, 0],
        filter: ["blur(0px)", "blur(1px)", "blur(0px)"],
      };
    case "GhostTrail":
      return {
        textShadow: [
          "0 0 18px rgba(94, 231, 255, 0.8), -10px 0 0 rgba(255, 255, 255, 0.12)",
          "0 0 18px rgba(94, 231, 255, 0.8), 10px 0 0 rgba(255, 77, 109, 0.16)",
          "0 0 18px rgba(94, 231, 255, 0.8), -6px 0 0 rgba(251, 191, 36, 0.12)",
        ],
      };
    case "Pulse":
    case "DailyPulse":
      return { scale: [1, 1.04, 0.98, 1], opacity: [0.88, 1, 0.92, 1] };
    case "ComplexGlitch":
      return {
        x: [-3, 2, -2, 3, 0],
        skewX: [0, -3, 4, -2, 0],
        scale: [1, 1.03, 0.99, 1],
        filter: ["blur(0px)", "blur(1.2px)", "blur(0px)"],
        textShadow: [
          "-3px 0 0 rgba(255, 77, 109, 0.5), 3px 0 0 rgba(94, 231, 255, 0.5)",
          "4px 0 0 rgba(255, 77, 109, 0.45), -4px 0 0 rgba(94, 231, 255, 0.45)",
          "-2px 0 0 rgba(251, 191, 36, 0.35), 2px 0 0 rgba(94, 231, 255, 0.45)",
        ],
      };
    default:
      return undefined;
  }
}

export function getTimerTransition(
  gimmickType: string,
  active: boolean,
  blind: boolean,
): Transition | undefined {
  if (blind) return { duration: 0.3 };
  if (!active) return undefined;

  switch (gimmickType) {
    case "Shake":
    case "DailyShake":
      return { duration: 0.18, repeat: Infinity, ease: "linear" };
    case "BlurGlitch":
    case "DailyGlitch":
      return { duration: 0.24, repeat: Infinity, ease: "linear" };
    case "GhostTrail":
      return { duration: 0.42, repeat: Infinity, ease: "easeInOut" };
    case "Pulse":
    case "DailyPulse":
      return { duration: 0.75, repeat: Infinity, ease: "easeInOut" };
    case "ComplexGlitch":
      return { duration: 0.32, repeat: Infinity, ease: "linear" };
    default:
      return undefined;
  }
}
