// Keeps a run inside the free limits: no more than N questions a minute, a few at a time, and a patient retry when the
// service asks for a break.
import type { Brain } from './brain.ts';
import { BrainError } from './brain.ts';
import { sleep } from '../core/util.ts';

export interface Pace {
  perMinute: number;
  together: number;
}

export interface LimiterHooks {
  onWait?: (ms: number, why: string) => void;
  /** Tests shorten the waits. */
  scale?: number;
}

export function limited(brain: Brain, pace: Pace, hooks: LimiterHooks = {}): Brain & { used: () => number; rate: () => number } {
  const starts: number[] = [];
  let running = 0;
  let used = 0;
  let pausedUntil = 0;
  /** Starts at the usual limit and goes down when the service asks for breaks. */
  let rate = pace.perMinute;
  const waiting: (() => void)[] = [];
  const k = hooks.scale ?? 1;

  /** Waits for one of the few places, so only "together" requests run at once. */
  async function place(): Promise<void> {
    while (running >= pace.together) await new Promise<void>((ok) => waiting.push(ok));
    running++;
  }
  function leave(): void {
    running--;
    waiting.shift()?.();
  }
  /** Waits until this minute has room for one more question. */
  async function turn(signal?: AbortSignal): Promise<void> {
    let told = false;
    for (;;) {
      const now = Date.now();
      while (starts.length && starts[0] <= now - 60000 * k) starts.shift();
      const wait = Math.max(pausedUntil - now, starts.length >= rate ? starts[starts.length - rate] + 60000 * k - now : 0);
      if (wait <= 0) break;
      if (!told && wait > 1500 * k) hooks.onWait?.(wait, 'limit');
      told = true;
      await sleep(Math.min(wait, 1000), signal);
    }
    starts.push(Date.now());
  }

  return {
    ...brain,
    used: () => used,
    rate: () => rate,
    async reply(ask) {
      for (let n = 0; ; n++) {
        let error: BrainError;
        await place();
        try {
          await turn(ask.signal);
          used++;
          return await brain.reply(ask);
        } catch (e) {
          if (!(e instanceof BrainError) || (e.kind !== 'busy' && e.kind !== 'network') || n >= (e.retryMs && e.kind === 'busy' ? 8 : 4)) throw e;
          error = e;
        } finally {
          leave();
        }
        const ms = (error.retryMs ?? 3000 * (n + 1)) * k;
        if (error.kind === 'busy') {
          pausedUntil = Math.max(pausedUntil, Date.now() + ms);
          if (error.retryMs && error.retryMs >= 1500) rate = Math.max(2, Math.floor(rate * 0.75));
        }
        hooks.onWait?.(ms, error.message);
        await sleep(ms, ask.signal);
      }
    },
  };
}
