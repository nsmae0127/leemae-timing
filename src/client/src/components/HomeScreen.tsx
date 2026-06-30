import { motion } from "framer-motion";

const spring = { type: "spring", stiffness: 400, damping: 15 } as const;

interface HomeScreenProps {
  rank?: number;
  points?: number;
  onSelectMode: (mode: "ranking" | "story") => void;
}

export function HomeScreen({ rank, points, onSelectMode }: HomeScreenProps) {
  return (
    <motion.div 
      className="flex min-h-0 flex-1 flex-col justify-between py-6 h-full overflow-hidden" 
      initial={{ opacity: 0, y: 15 }} 
      animate={{ opacity: 1, y: 0 }} 
      exit={{ opacity: 0, y: -15 }}
    >
      <div className="text-center pt-8">
        <motion.div
          className="mb-5 inline-block logo-glow"
          animate={{ y: [0, -8, 0] }}
          transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
        >
          <img
            src="/logo.png"
            alt="타이밍 로고"
            className="w-32 h-32 rounded-[2.25rem] object-cover border-4 border-[#3a82f6]/50 shadow-2xl shadow-[#3a82f6]/30"
          />
        </motion.div>
        <h1 className="text-4xl font-extrabold tracking-tight mb-2 bg-gradient-to-r from-white to-[#a4a4af] bg-clip-text text-transparent">오직 감각만으로</h1>
        <p className="text-sm text-[#858594] leading-relaxed">목표 시간에 딱 맞춰 멈춰보세요.</p>
      </div>

      <div className="my-auto w-full min-w-0 space-y-4">
        <motion.button
          whileTap={{ scale: 0.96 }}
          transition={spring}
          onClick={() => onSelectMode("story")}
          className="block w-full min-w-0 overflow-hidden text-left clay-card-teal p-5 border border-white/10 cursor-pointer shadow-lg hover:shadow-cyan-500/10 transition-all"
        >
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-2xl font-black text-white">스테이지</h2>
              <p className="text-xs text-white/90 mt-1">30개의 관문과 다채로운 기믹 돌파</p>
            </div>
            <div className="shrink-0 text-4xl">🎬</div>
          </div>
        </motion.button>

        <motion.button
          whileTap={{ scale: 0.96 }}
          transition={spring}
          onClick={() => onSelectMode("ranking")}
          className="block w-full min-w-0 overflow-hidden text-left clay-card-coral p-5 border border-white/10 cursor-pointer shadow-lg hover:shadow-rose-500/10 transition-all"
        >
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-2xl font-black text-white">데일리 랭킹전</h2>
              <p className="text-xs text-white/90 mt-1">매일 바뀌는 목표초와 글로벌 경쟁</p>
            </div>
            <div className="text-right flex flex-col items-end justify-center gap-1.5 select-none pl-2 shrink-0">
              {rank && (
                <span className="bg-amber-400/20 text-amber-300 border border-amber-400/30 px-2 py-1 rounded-md text-xs font-black shadow-[0_0_8px_rgba(251,191,36,0.15)] flex items-center gap-1 leading-none select-none">
                  <span>👑</span>
                  <span>#{rank}위</span>
                </span>
              )}
              <span className="bg-black/35 px-2 py-1 rounded-md text-xs font-bold text-white/95 flex items-center gap-1">
                <span>🏆</span>
                <span>{points ?? 0} pt</span>
              </span>
            </div>
          </div>
        </motion.button>
      </div>
    </motion.div>
  );
}
