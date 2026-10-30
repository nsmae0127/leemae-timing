interface RankingHeaderProps {
  title?: string;
  leaderboardLoading: boolean;
  serverReady: boolean;
  pointPolicyAvailable: boolean;
  pointPolicyOpen: boolean;
  onRefresh: () => void;
  onOpenPointPolicy: () => void;
  onClose: () => void;
}

export function RankingHeader({
  title = "실시간 랭킹",
  leaderboardLoading,
  serverReady,
  pointPolicyAvailable,
  pointPolicyOpen,
  onRefresh,
  onOpenPointPolicy,
  onClose,
}: RankingHeaderProps) {
  return (
    <div className="mb-3 flex items-center justify-between">
      <div>
        <p className="text-[11px] font-bold tracking-widest text-[#858594] uppercase">
          Leaderboard
        </p>
        <h2 className="text-2xl font-black">{title}</h2>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={onRefresh}
          aria-label="랭킹 새로고침"
          disabled={leaderboardLoading || !serverReady}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-base font-bold transition-all hover:bg-white/10 active:scale-95 cursor-pointer"
        >
          ↻
        </button>
        <button
          type="button"
          aria-label="일일 순위별 랭킹 점수 안내"
          aria-haspopup="dialog"
          aria-expanded={pointPolicyOpen}
          disabled={!pointPolicyAvailable}
          onClick={onOpenPointPolicy}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-base font-black text-cyan-200 transition-all hover:bg-white/10 active:scale-95 disabled:pointer-events-none disabled:opacity-40 cursor-pointer"
        >
          ?
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="랭킹 닫기"
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/5 text-xl font-bold transition-all hover:bg-white/10 cursor-pointer"
        >
          ×
        </button>
      </div>
    </div>
  );
}
