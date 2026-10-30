interface RankMovementProps {
  delta?: number | null;
  isNew?: boolean | null;
  daily?: boolean;
}

export function RankMovement({ delta, isNew, daily = false }: RankMovementProps) {
  const label = isNew ? (daily ? "일일 랭킹 새 진입" : "이번 기간 새 진입")
    : typeof delta !== "number" ? "비교 기록 없음"
    : delta === 0 ? "순위 변동 없음" : `${Math.abs(delta)}계단 ${delta > 0 ? "상승" : "하락"}`;
  const color = isNew ? "text-cyan-200" : delta && delta > 0 ? "text-cyan-300"
    : delta && delta < 0 ? "text-rose-300" : "text-[#858594]";
  return <span aria-label={label} className={`inline-flex min-w-8 items-center justify-center whitespace-nowrap font-mono text-[10px] font-bold tabular-nums ${color}`}>
    {isNew ? "NEW" : delta ? `${delta > 0 ? "↑" : "↓"}${Math.abs(delta)}` : "—"}
  </span>;
}
