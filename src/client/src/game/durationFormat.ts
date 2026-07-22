export function formatStoryTargetDuration(targetDurationMs: number): string {
  return `${(targetDurationMs / 1_000).toFixed(3)}초`;
}

export function formatDailyTargetDuration(targetDurationMs: number): string {
  return `${(targetDurationMs / 1_000).toFixed(3)}초`;
}

export function formatCompactSeconds(durationMs: number): string {
  const seconds = durationMs / 1_000;
  return Number.isInteger(seconds)
    ? `${seconds}초`
    : `${seconds.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}초`;
}
