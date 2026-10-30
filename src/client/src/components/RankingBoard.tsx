import { useEffect, useRef } from "react";
import type { LeaderboardPayload } from "../protocol";
import { isPagedLeaderboard, matchesLeaderboard, type LeaderboardPageError } from "../game/leaderboardPagination";
import { RankMovement } from "./RankMovement";
import { RankingHeader } from "./RankingHeader";

export type RankingTab = "daily" | "weekly" | "monthly" | "alltime" | "stage";

interface RankingBoardProps {
  ios: boolean;
  tab: RankingTab;
  stageEnabled: boolean;
  loading: boolean;
  loadingMore?: boolean;
  loadMoreError?: LeaderboardPageError;
  onLoadMore?: () => void;
  serverReady: boolean;
  policyAvailable: boolean;
  policyOpen: boolean;
  board?: LeaderboardPayload;
  summary: { value: string; rank?: number | null };
  previousPeriod: boolean;
  liveAvailable: boolean;
  onTab: (tab: RankingTab) => void;
  onPreviousPeriod: (previous: boolean) => void;
  onRefresh: () => void;
  onOpenPolicy: () => void;
  onClose: () => void;
  titleColor: (title?: string) => string;
}

const dateFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });
const labels = { daily: "일일", weekly: "주간", monthly: "월간", alltime: "통산", stage: "스테이지" };

export function RankingBoard(props: RankingBoardProps) {
  const { ios, tab, loading, board, summary } = props;
  const matchingBoard = board && matchesLeaderboard(board.seasonId, tab) &&
    Boolean(board.previousPeriod) === props.previousPeriod ? board : undefined;
  const listRef = useRef<HTMLOListElement>(null);
  const nextPageRef = useRef<HTMLLIElement>(null);
  const hasMore = isPagedLeaderboard(tab) && matchingBoard?.nextOffset != null;
  useEffect(() => {
    if (!hasMore || loading || props.loadingMore || props.loadMoreError || !props.serverReady ||
      !props.onLoadMore || !nextPageRef.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) props.onLoadMore?.();
    }, { root: listRef.current, rootMargin: "0px 0px 240px 0px" });
    observer.observe(nextPageRef.current);
    return () => observer.disconnect();
  }, [hasMore, loading, props.loadingMore, props.loadMoreError, props.serverReady, props.onLoadMore,
    tab, props.previousPeriod, matchingBoard?.entries.length]);
  const live = ios && matchingBoard?.live === true;
  const showMovement = live && matchingBoard.rankChangeBasis !== "none";
  const period = live && matchingBoard.periodStartsAtUnixMs != null
    ? `${dateFormat.format(matchingBoard.periodStartsAtUnixMs)}${tab === "daily" ? "" : ` ~ ${dateFormat.format(matchingBoard.seasonEndsAtUnixMs - 1)}`}` : "";
  const periodLabel = tab === "daily" ? "오늘" : tab === "weekly" ? (props.previousPeriod ? "지난주" : "이번 주") : "이번 달";
  const basis = tab === "daily" ? "등락은 직전 갱신 대비" : "등락은 전날 마감 대비";
  const emptyTitle = props.previousPeriod ? "지난주에는 기록이 없어요" :
    !live && (tab === "weekly" || tab === "monthly") ? "아직 집계된 점수가 없어요" : "아직 등록된 기록이 없어요";
  const emptyDescription = props.previousPeriod ? "이번 주 랭킹에서 새로운 기록에 도전해 보세요." :
    !live && (tab === "weekly" || tab === "monthly") ? "오늘의 일일 순위 점수는 내일 자정 이후 반영돼요." :
    tab === "weekly" || tab === "monthly" ? "일일 랭킹전의 순위 점수가 이곳에도 반영돼요." : "첫 기록을 남기면 이곳에 바로 표시돼요.";

  return <>
    <RankingHeader title={ios ? "랭킹" : undefined} leaderboardLoading={loading} serverReady={props.serverReady}
      pointPolicyAvailable={props.policyAvailable && tab !== "stage"} pointPolicyOpen={props.policyOpen}
      onRefresh={props.onRefresh} onOpenPointPolicy={props.onOpenPolicy} onClose={props.onClose} />
    <div className={`mb-3 grid gap-1 rounded-2xl border border-white/5 bg-black/45 p-1 ${props.stageEnabled ? "grid-cols-5" : "grid-cols-4"}`} role="tablist" aria-label="랭킹 종류">
      {(["daily", "weekly", "monthly", "alltime", ...(props.stageEnabled ? ["stage"] : [])] as RankingTab[]).map(value =>
        <button key={value} role="tab" aria-selected={tab === value} style={ios ? { fontSize: 12, fontWeight: 700 } : undefined}
          onClick={() => props.onTab(value)}
          className={`min-h-11 whitespace-nowrap py-2.5 text-xs font-bold rounded-xl transition-all cursor-pointer ${tab === value ? "bg-white/10 text-white shadow border border-white/5" : "text-[#858594] hover:text-white"}`}>
          {labels[value]}
        </button>)}
    </div>

    {ios && <div className="mb-3 px-1">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-bold text-slate-200">{live ? `${periodLabel} ${period}` : tab === "stage" ? "스테이지 기록" : `${labels[tab]} 랭킹`}</p>
          <p className="mt-1 text-[10px] leading-relaxed text-[#a4a4af]">
            {live ? props.previousPeriod ? "마감된 기간의 최종 순위" : `${props.serverReady ? "실시간 반영" : "연결 확인 중"} · ${basis}`
              : tab === "weekly" || tab === "monthly" || tab === "alltime" ? "매일 자정 이후 점수 반영" : "최고 기록 기준"}
          </p>
        </div>
        {tab === "weekly" && props.liveAvailable && <button type="button" onClick={() => props.onPreviousPeriod(!props.previousPeriod)}
          disabled={loading} style={{ fontSize: 12, fontWeight: 600 }} className="min-h-11 shrink-0 rounded-xl border border-white/10 px-3 text-[11px] font-semibold text-slate-300 disabled:opacity-40">
          {props.previousPeriod ? "이번 주 보기" : "지난주 보기"}
        </button>}
      </div>
      {live && !props.previousPeriod && tab !== "daily" &&
        <p className="mt-1 break-keep text-[10px] leading-relaxed text-[#858594]">오늘 순위에 따라 합산 점수가 바뀔 수 있어요.</p>}
    </div>}

    <div className="mb-3">
      <div className="flex items-center justify-between rounded-2xl border border-white/8 bg-white/[0.025] px-4 py-3">
        <div>
          <p className="text-xs font-bold text-[#a4a4af]">내 {tab === "daily" ? "최고 오차" : tab === "stage" ? "최대 도달 단계" : "누적 점수"}</p>
          <p className="mt-0.5 font-mono text-lg font-black tabular-nums text-white">{summary.value}</p>
        </div>
        <div className="text-right">
          <p className="text-xs font-bold text-[#a4a4af]">{props.previousPeriod ? "최종 순위" : "현재 순위"}</p>
          <div className="mt-0.5 flex items-center justify-end gap-2">
            <p className="text-lg font-black text-cyan-300">{typeof summary.rank === "number" ? `#${summary.rank}` : "—"}</p>
            {showMovement && typeof summary.rank === "number" && <RankMovement daily={tab === "daily"}
              delta={matchingBoard.currentPlayerRankDelta} isNew={matchingBoard.currentPlayerIsNew} />}
          </div>
        </div>
      </div>
      {tab === "stage" && <p className="mt-2 px-1 text-[11px] leading-relaxed text-slate-400">최대 도달 단계 기준 · 같은 단계는 공동순위 · 별도 보상 없음</p>}
    </div>

    <ol ref={listRef} key={`${tab}:${props.previousPeriod}`} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1 pb-4" aria-busy={loading || props.loadingMore}>
      {loading && <li className="flex min-h-48 flex-col items-center justify-center gap-3 text-center" role="status">
        <span className="h-9 w-9 animate-spin rounded-full border-2 border-white/10 border-t-cyan-300" aria-hidden="true" />
        <p className="text-sm font-bold text-slate-300">랭킹을 불러오는 중이에요</p>
      </li>}
      {!loading && matchingBoard?.entries.length === 0 && <li className="flex min-h-48 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.015] px-6 text-center" role="status">
        <span className="text-3xl" aria-hidden="true">🏁</span>
        <p className="mt-3 text-base font-extrabold text-white">{ios ? emptyTitle : "아직 등록된 기록이 없어요"}</p>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{ios ? emptyDescription : "첫 기록을 남기면 이곳에 바로 표시돼요."}</p>
      </li>}
      {!loading && matchingBoard?.entries.map(entry => {
        const rankColor = entry.rank === 1 ? "text-amber-300" : entry.rank === 2 ? "text-slate-300" : entry.rank === 3 ? "text-orange-300" : "text-[#858594]";
        const boxStyle = entry.isCurrentUser ? "border-cyan-300/35 bg-cyan-300/[0.08] shadow-[0_0_16px_rgba(94,231,255,0.08)]"
          : entry.rank <= 3 ? "border-white/10 bg-gradient-to-r from-white/[0.04] to-transparent" : "border-white/5 bg-white/[0.01]";
        return <li key={entry.userId} aria-current={entry.isCurrentUser ? "true" : undefined}
          className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 ${boxStyle}`}>
          {showMovement ? <div className="flex w-8 shrink-0 flex-col items-center gap-0.5">
            <span className={`text-lg font-black ${rankColor}`}>{entry.rank}</span>
            <RankMovement delta={entry.rankDelta} isNew={entry.isNew} daily={tab === "daily"} />
          </div> : <span className={`w-6 text-center text-lg font-black ${rankColor}`}>{entry.rank}</span>}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-bold text-white">{entry.displayName || "익명 플레이어"}{entry.isCurrentUser ? " (나)" : ""}</p>
            {entry.equippedTitle && <p className="mt-0.5 truncate text-[11px] font-bold" style={{ color: props.titleColor(entry.equippedTitle) }}>{entry.equippedTitle}</p>}
          </div>
          <span className="shrink-0 font-mono text-sm font-bold tabular-nums text-white">
            {tab === "stage" ? <>{entry.stageNumber}<span className="ml-1 text-[10px] text-[#858594]">단계</span></>
              : <>{Math.round(entry.scoreMs)}<small className="ml-1 text-xs text-[#a4a4af]">{tab === "daily" ? "ms" : "점"}</small></>}
          </span>
        </li>;
      })}
      {!loading && hasMore && props.onLoadMore && <li ref={nextPageRef} className="px-2 py-3 text-center">
        {props.loadMoreError && <p role="status" className="mb-2 text-xs leading-relaxed text-slate-400">{props.loadMoreError.message}</p>}
        <button type="button" disabled={props.loadingMore || !props.serverReady}
          onClick={props.loadMoreError?.refreshRequired ? props.onRefresh : props.onLoadMore}
          className="min-h-11 w-full rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-xs font-bold text-slate-200 disabled:opacity-40">
          {props.loadingMore ? "다음 기록을 불러오는 중…" : props.loadMoreError?.refreshRequired
            ? "목록 새로고침" : props.loadMoreError ? "다시 불러오기" : "더 불러오기"}
        </button>
      </li>}
    </ol>
  </>;
}
