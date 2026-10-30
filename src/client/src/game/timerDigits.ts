/** Reserve two seconds digits; a blank preserves the existing 0.000 format. */
export function formatTimerDigits(elapsedMs: number): string {
  return (Math.max(0, elapsedMs) / 1_000).toFixed(3).padStart(6, " ");
}
