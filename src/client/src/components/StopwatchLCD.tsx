import { memo, useCallback, useEffect, useRef } from "react";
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
  readElapsedMs?: () => number;
}

interface LiveTimerDigitsProps {
  className: string;
  readElapsedMs: () => number;
  timerAnimation?: TargetAndTransition;
  timerTransition?: Transition;
}

const LiveTimerDigits = memo(function LiveTimerDigits({
  className,
  readElapsedMs,
  timerAnimation,
  timerTransition,
}: LiveTimerDigitsProps) {
  const elementRef = useRef<HTMLElement | null>(null);
  const setElementRef = useCallback((element: HTMLElement | null) => {
    elementRef.current = element;
  }, []);

  useEffect(() => {
    let animationFrameId = 0;
    let previousText = "";

    const update = () => {
      const nextText = (readElapsedMs() / 1000).toFixed(3);
      if (nextText !== previousText && elementRef.current) {
        elementRef.current.textContent = nextText;
        previousText = nextText;
      }
      animationFrameId = window.requestAnimationFrame(update);
    };

    update();
    return () => window.cancelAnimationFrame(animationFrameId);
  }, [readElapsedMs]);

  const sharedProps = {
    className,
    style: { fontVariantNumeric: "tabular-nums" },
  };

  return timerAnimation ? (
    <motion.div
      {...sharedProps}
      ref={setElementRef}
      animate={timerAnimation}
      transition={timerTransition}
    >
      0.000
    </motion.div>
  ) : (
    <h1 {...sharedProps} ref={setElementRef}>0.000</h1>
  );
});

export function StopwatchLCD({
  targetText,
  timerText,
  subText,
  isGlitch,
  isGlow,
  glowColorClass,
  timerAnimation,
  timerTransition,
  readElapsedMs,
}: StopwatchLCDProps) {
  const digitClassName = `lcd-digits max-w-full whitespace-nowrap text-[clamp(1.75rem,9.5vw,2.125rem)] font-black leading-none tracking-normal ${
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
        <div className="stopwatch-lcd px-2 py-4">
          {targetText && (
            <span className="text-[11px] font-black tracking-[0.1em] text-sky-200 uppercase mb-1">
              {targetText}
            </span>
          )}
          {readElapsedMs ? (
            <LiveTimerDigits
              className={digitClassName}
              readElapsedMs={readElapsedMs}
              timerAnimation={timerAnimation}
              timerTransition={timerTransition}
            />
          ) : timerAnimation ? (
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
          <span className="text-[11px] font-bold tracking-[0.1em] mt-1.5 select-none uppercase text-[#93c5fd]">
            {subText}
          </span>
        </div>
      </div>
    </div>
  );
}
