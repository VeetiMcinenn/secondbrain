// The "G then <key>" go-to mode: G opens a short window for the next key.
// Each G restarts the window, so an earlier G's timer never ends a later one.

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (id: unknown) => void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

export interface GotoMode {
  /** Whether the next key is a go-to target. */
  readonly active: boolean;
  /** G pressed: open (or restart) the window. */
  start(): void;
  /** The window was used or cancelled. */
  end(): void;
}

export function gotoMode(ms = 1500, timers: Timers = realTimers): GotoMode {
  let active = false;
  let timer: unknown = null;
  const stop = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };
  return {
    get active() {
      return active;
    },
    start() {
      stop();
      active = true;
      timer = timers.set(() => {
        active = false;
        timer = null;
      }, ms);
    },
    end() {
      stop();
      active = false;
    },
  };
}
