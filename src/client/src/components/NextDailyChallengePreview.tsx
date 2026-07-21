import type { DailyChallengePayload } from "../protocol";
import { formatDailyTargetDuration } from "../game/durationFormat";

interface NextDailyChallengePreviewProps {
  challenge: DailyChallengePayload;
}

export function NextDailyChallengePreview({
  challenge,
}: NextDailyChallengePreviewProps) {
  return (
    <div className="mx-auto mt-3 flex w-full max-w-[17rem] items-start gap-2 rounded-xl border border-violet-300/15 bg-violet-300/[0.06] px-3 py-2 text-left">
      <span className="mt-0.5 text-sm" aria-hidden="true">🌙</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <p className="text-[10px] font-black uppercase tracking-[0.1em] text-violet-200">
            내일의 랭킹전
          </p>
          <p className="text-[11px] font-extrabold text-white">
            {formatDailyTargetDuration(challenge.targetDurationMs)} · {challenge.title}
          </p>
        </div>
        <p className="mt-0.5 text-[10px] leading-snug text-slate-300">
          {challenge.description}
        </p>
      </div>
    </div>
  );
}
