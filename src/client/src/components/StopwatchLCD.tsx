import { motion, type TargetAndTransition, type Transition } from "framer-motion";

export interface StopwatchLCDProps {
  targetText?: string;
  timerText: string;
  subText: string;
  isGlitch?: boolean;
  isGlow?: boolean;
  glowColorClass?: string;
  timerAnimation?: TargetAndTransition;
  timerTransition?: Transition;
}

export function StopwatchLCD({
  targetText,
  timerText,
  subText,
  isGlitch,
  isGlow,
  glowColorClass,
  timerAnimation,
  timerTransition,
}: StopwatchLCDProps) {
  const digitClassName = `lcd-digits text-[2.25rem] font-black tracking-tight ${
    isGlitch ? "timer-glitch text-[#cbd5e1]/60" : isGlow ? glowColorClass : "text-white"
  }`;

  return (
    <div className="clay-stopwatch-outer">
      <div className="stopwatch-crown" />
      <div className="stopwatch-neck" />
      <div className="stopwatch-ear-left" />
      <div className="stopwatch-ear-right" />
      <div className="clay-stopwatch-body shadow-2xl">
        <div className="stopwatch-face">
          <div className="eye left-eye"><div className="pupil" /></div>
          <div className="mouth" />
          <div className="eye right-eye"><div className="pupil" /></div>
        </div>
        <div className="stopwatch-lcd p-6">
          <div className="lcd-icon">⏱</div>
          {targetText && (
            <span className="text-[9px] font-black tracking-[0.1em] text-sky-200 uppercase mb-1">
              {targetText}
            </span>
          )}
          {timerAnimation ? (
            <motion.div
              className={digitClassName}
              animate={timerAnimation}
              transition={timerTransition}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {timerText}
            </motion.div>
          ) : (
            <h1
              className={digitClassName}
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {timerText}
            </h1>
          )}
          <span className="text-[8px] font-bold tracking-[0.1em] mt-1.5 select-none uppercase text-[#93c5fd]">
            {subText}
          </span>
        </div>
      </div>
    </div>
  );
}
