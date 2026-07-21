import { motion } from "framer-motion";
import { APP_VERSION, IS_QA_VERSION } from "../version";

const spring = { type: "spring", stiffness: 400, damping: 15 } as const;

interface HomeScreenProps {
  rank?: number;
  currentStageNumber?: number;
  rankingPromotionAmount?: number;
  onSelectMode: (mode: "ranking" | "story") => void;
}

export function HomeScreen({
  rank,
  currentStageNumber = 1,
  rankingPromotionAmount,
  onSelectMode,
}: HomeScreenProps) {
  const hasRank = typeof rank === "number" && rank > 0;
  const stageNumber = Math.max(1, currentStageNumber);

  return (
    <motion.div
      className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto py-4 min-[380px]:py-6 h-full"
      initial={{ opacity: 0, y: 15 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -15 }}
    >
      <div className="pt-4 text-center min-[380px]:pt-8">
        <motion.div
          className="mb-4 inline-block logo-glow min-[380px]:mb-5"
          animate={{ y: [0, -8, 0] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        >
          <img
            src="/logo.png"
            alt="타이밍 로고"
            width="128"
            height="128"
            decoding="async"
            fetchPriority="high"
            className="h-28 w-28 rounded-[2rem] border-4 border-[#3a82f6]/50 object-cover shadow-2xl shadow-[#3a82f6]/30 min-[380px]:h-32 min-[380px]:w-32 min-[380px]:rounded-[2.25rem]"
          />
        </motion.div>
        <h1 className="mb-2 bg-gradient-to-r from-white to-[#a4a4af] bg-clip-text text-3xl font-extrabold tracking-tight text-transparent min-[380px]:text-4xl">오직 감각만으로</h1>
        <p className="text-sm text-[#858594] leading-relaxed">목표 시간에 딱 맞춰 멈춰보세요.</p>
      </div>

      <div className="my-auto w-full min-w-0 space-y-3 py-4 min-[380px]:space-y-4">
        <motion.button
          whileTap={{ scale: 0.96 }}
          transition={spring}
          onClick={() => onSelectMode("story")}
          className="block w-full min-w-0 overflow-hidden text-left clay-card-teal p-4 min-[380px]:p-5 border border-white/10 cursor-pointer shadow-lg hover:shadow-cyan-500/10 transition-all"
        >
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-xl font-black text-white min-[380px]:text-2xl">스테이지</h2>
              <p className="text-xs text-white/90 mt-1">30개의 관문과 다채로운 기믹 돌파</p>
            </div>
            <div className="shrink-0 border-l border-white/15 pl-4 text-right select-none">
              <p className="text-[11px] font-black uppercase tracking-widest text-cyan-50/80">현재 단계</p>
              <div className="mt-0.5 flex items-baseline justify-end gap-0.5 text-white drop-shadow-[0_4px_10px_rgba(0,0,0,0.2)]">
                <span className="font-mono text-[2.35rem] font-black leading-none tabular-nums">{stageNumber}</span>
                <span className="text-base font-black leading-none text-white/90">단계</span>
              </div>
            </div>
          </div>
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.96 }}
          transition={spring}
          onClick={() => onSelectMode("ranking")}
          className="relative block w-full min-w-0 overflow-hidden text-left clay-card-coral p-4 min-[380px]:p-5 border border-white/10 cursor-pointer shadow-lg hover:shadow-rose-500/10 transition-all"
        >
          {typeof rankingPromotionAmount === "number" && (
            <span className="pointer-events-none absolute left-4 top-3 z-10 inline-flex h-[23px] items-center gap-1 rounded-full border border-white/25 bg-white/15 px-2 text-[11px] font-black leading-none text-white shadow-[0_2px_8px_rgba(0,0,0,0.12)] backdrop-blur-sm min-[380px]:left-5">
              <span className="sr-only">토스 포인트 {rankingPromotionAmount}P</span>
              <span aria-hidden="true" className="text-white/75">+</span>
              <span
                aria-hidden="true"
                className="grid h-[15px] w-[15px] place-items-center rounded-full bg-[#3182f6] text-[9px] font-black leading-none text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]"
              >
                P
              </span>
              <span aria-hidden="true" className="tabular-nums">{rankingPromotionAmount}</span>
            </span>
          )}
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className={`min-w-0 ${typeof rankingPromotionAmount === "number" ? "pt-8" : ""}`}>
              <h2 className="whitespace-nowrap text-xl font-black text-white min-[380px]:text-2xl">
                데일리 랭킹전
              </h2>
              <p className="text-xs text-white/90 mt-1">매일 바뀌는 목표초와 글로벌 경쟁</p>
            </div>
            <div className="shrink-0 border-l border-white/15 pl-4 text-right select-none">
              {hasRank ? (
                <>
                  <p className="text-[11px] font-black uppercase tracking-widest text-amber-100/80">오늘 순위</p>
                  <div className="mt-0.5 flex items-baseline justify-end gap-0.5 text-white drop-shadow-[0_4px_10px_rgba(0,0,0,0.22)]">
                    <span className="font-mono text-[2.35rem] font-black leading-none tabular-nums">{rank}</span>
                    <span className="text-base font-black leading-none text-white/90">위</span>
                  </div>
                </>
              ) : (
                <>
                  <p className="text-[11px] font-black uppercase tracking-widest text-white/70">오늘 순위</p>
                  <p className="mt-1 text-xl font-black text-white">도전</p>
                </>
              )}
            </div>
          </div>
        </motion.button>
      </div>

      {IS_QA_VERSION && (
        <p className="pb-1 text-center text-[10px] font-semibold tracking-wide text-slate-500">
          QA v{APP_VERSION}
        </p>
      )}
    </motion.div>
  );
}
