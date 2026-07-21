export function formatStoryTargetDuration(targetDurationMs: number): string {
  return `${(targetDurationMs / 1_000).toFixed(3)}초`;
}

export function formatDailyTargetDuration(targetDurationMs: number): string {
  if (Number.isInteger(targetDurationMs) && targetDurationMs % 1_000 === 0) {
    return `${targetDurationMs / 1_000}초`;
  }

  // Keep a legacy in-progress daily target exact during a server rollout. New
  // daily targets are whole seconds, but rounding an older target would make
  // the displayed goal differ from the server-authoritative result.
  return `${(targetDurationMs / 1_000).toFixed(3)}초`;
}

export function formatCompactSeconds(durationMs: number): string {
  const seconds = durationMs / 1_000;
  return Number.isInteger(seconds)
    ? `${seconds}초`
    : `${seconds.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}초`;
}
