import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import { motion, type TargetAndTransition, type Transition } from "framer-motion";
import { formatTimerDigits } from "../game/timerDigits";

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
  const digitRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const [secondsDigits, setSecondsDigits] = useState(2);

  useEffect(() => {
    let animationFrameId = 0;
    let previousText = "";

    const update = () => {
      const nextText = formatTimerDigits(readElapsedMs()).padStart(secondsDigits + 4, " ");
      if (nextText.length > secondsDigits + 4) {
        // Normal rounds end within a minute. Still allow a longer value without
        // truncating time or adding React work to ordinary animation frames.
        setSecondsDigits(nextText.length - 4);
      } else if (nextText !== previousText) {
        for (let index = 0; index < nextText.length; index += 1) {
          if (nextText[index] !== previousText[index] && digitRefs.current[index]) {
            digitRefs.current[index]!.textContent = nextText[index];
          }
        }
        previousText = nextText;
      }
      animationFrameId = window.requestAnimationFrame(update);
    };

    update();
    return () => window.cancelAnimationFrame(animationFrameId);
  }, [readElapsedMs, secondsDigits]);

  return (
    <motion.h1
      className={`${className} lcd-timer`}
      role="timer"
      aria-live="off"
      style={{ "--timer-seconds-digits": secondsDigits } as CSSProperties}
      animate={timerAnimation}
      transition={timerTransition}
    >
      {`${" ".repeat(secondsDigits - 1)}0.000`.split("").map((digit, index) => (
        <span key={index} className={digit === "." ? "lcd-timer-point" : "lcd-timer-digit"}
          ref={element => { digitRefs.current[index] = element; }}>{digit}</span>
      ))}
    </motion.h1>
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
          ) : timerText === "?.???" ? (
            <motion.h1 className={`${digitClassName} lcd-timer`} role="timer" aria-live="off"
              animate={timerAnimation} transition={timerTransition}>
              {" ?.???".split("").map((digit, index) => (
                <span key={index} className={digit === "." ? "lcd-timer-point" : "lcd-timer-digit"}>{digit}</span>
              ))}
            </motion.h1>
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
