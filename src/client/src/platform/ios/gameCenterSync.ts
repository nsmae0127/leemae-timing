export interface GameCenterSyncController {
  request(): void;
  setIdle(idle: boolean): void;
  dispose(): void;
}

// Coalesce quick rounds, pause while playing/backgrounded and retry temporary
// failures. No scores, IDs, or achievement decisions cross the JS bridge.
export function createGameCenterSync(
  sync: () => Promise<unknown>,
  now: () => number = () => performance.now(),
): GameCenterSyncController {
  let disposed = false;
  let idle = false;
  let dirty = false;
  let running = false;
  let failures = 0;
  let nextAttempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cancelTimer = () => { clearTimeout(timer); timer = undefined; };
  const schedule = () => {
    if (disposed || !idle || !dirty || running || timer !== undefined) return;
    timer = setTimeout(() => { timer = undefined; void flush(); }, Math.max(0, nextAttempt - now()));
  };
  const flush = async () => {
    if (disposed || !idle || !dirty || running) return;
    dirty = false;
    running = true;
    nextAttempt = now() + 15_000;
    try {
      await sync();
      failures = 0;
    } catch {
      failures += 1;
      if (failures < 3) {
        dirty = true;
        nextAttempt = now() + 15_000 * 2 ** (failures - 1);
      }
    } finally {
      running = false;
      schedule();
    }
  };
  return {
    request() { dirty = true; failures = 0; schedule(); },
    setIdle(value) { idle = value; if (!idle) cancelTimer(); else schedule(); },
    dispose() { disposed = true; cancelTimer(); },
  };
}
