// In-page scheduler for the demo: runs a task every N ms while the tab is open. Runs never overlap:
// a tick or "Run now" during a run is ignored, and the next run is counted from when the last one ended.

export interface Scheduler {
  /** When the next run starts, or null while paused or stopped. */
  nextAt(): number | null;
  isPaused(): boolean;
  isRunning(): boolean;
  /** Runs now unless a run is in progress (then returns that run). Restarts the countdown afterwards. */
  runNow(): Promise<void>;
  pause(): void;
  resume(): void;
  setInterval(ms: number): void;
  stop(): void;
}

export interface SchedulerOpts {
  intervalMs: number;
  task: () => Promise<void>;
  paused?: boolean;
  now?: () => number;
  /** Called whenever nextAt / paused / running change. */
  onChange?: () => void;
}

export function createScheduler({ intervalMs, task, paused = false, now = Date.now, onChange = () => {} }: SchedulerOpts): Scheduler {
  let interval = intervalMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let next: number | null = null;
  let inFlight: Promise<void> | undefined;
  let isPaused = paused;
  let stopped = false;

  const clear = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; next = null; };
  const arm = () => {
    clear();
    if (isPaused || stopped) { onChange(); return; }
    next = now() + interval;
    timer = setTimeout(() => void run(), interval);
    onChange();
  };

  function run(): Promise<void> {
    if (inFlight) return inFlight;
    clear();
    inFlight = (async () => {
      await Promise.resolve(); // inFlight is set (and onChange has seen isRunning) before the task starts
      try { await task(); } catch { /* the task records its own failure; the schedule keeps going */ }
      inFlight = undefined;
      arm();
    })();
    onChange();
    return inFlight;
  }

  arm();
  return {
    nextAt: () => next,
    isPaused: () => isPaused,
    isRunning: () => inFlight !== undefined,
    runNow: () => (stopped ? Promise.resolve() : run()),
    pause: () => { isPaused = true; clear(); onChange(); },
    resume: () => { if (!isPaused) return; isPaused = false; if (!inFlight) arm(); else onChange(); },
    setInterval: (ms) => { interval = ms; if (!inFlight) arm(); },
    stop: () => { stopped = true; clear(); },
  };
}

/** "1:05" style countdown text. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
