// Keeps a run inside the free limits: no more than N questions a minute, several at a time, and a patient retry when the
// service asks for a break. When an answer hangs, it asks again and takes whichever comes first.
import type { Ask, Brain, Reply } from './brain.ts';
import { BrainError } from './brain.ts';
import { Stopped, sleep, timer } from '../core/util.ts';

export interface Pace {
  perMinute: number;
  together: number;
  /** Ask a second time when an answer takes far longer than usual. For free services with a large allowance. */
  hedge?: boolean;
}

export interface LimiterHooks {
  onWait?: (ms: number, why: string) => void;
  /** Tests shorten the waits. */
  scale?: number;
}

export type Limited = Brain & { used: () => number; rate: () => number; typical: () => number };

/** Waits after an overloaded answer, in milliseconds. Short at first, because these faults come and go within seconds. */
const AGAIN = [700, 1300, 2200, 3800, 6000, 9000, 12000, 15000, 15000, 15000];

export function limited(brain: Brain, pace: Pace, hooks: LimiterHooks = {}): Limited {
  const starts: number[] = [];
  let running = 0;
  let used = 0;
  let pausedUntil = 0;
  /** Starts at the usual limit and goes down when the service asks for breaks. */
  let rate = pace.perMinute;
  let good = 0;
  /** How long the last good answers took. */
  const took: number[] = [];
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
  const forget = (now: number) => { while (starts.length && starts[0] <= now - 60000 * k) starts.shift(); };
  /** Waits until this minute has room for one more question. */
  async function turn(signal?: AbortSignal): Promise<void> {
    let told = false;
    for (;;) {
      const now = Date.now();
      forget(now);
      const wait = Math.max(pausedUntil - now, starts.length >= rate ? starts[starts.length - rate] + 60000 * k - now : 0);
      if (wait <= 0) break;
      if (!told && wait > 1500 * k) hooks.onWait?.(wait, 'limit');
      told = true;
      await sleep(Math.min(wait, 1000), signal);
    }
    starts.push(Date.now());
  }
  const typical = (): number => {
    if (!took.length) return 0;
    const s = [...took].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  /** After this long, an answer counts as hanging. */
  const patience = (): number => (took.length < 3 ? 12000 : Math.min(25000, Math.max(6000, typical() * 1.8))) * k;

  /** One question. With "hedge" a second copy goes out when the first one hangs, and the slower copy is dropped. */
  function once(ask: Ask): Promise<Reply> {
    used++;
    if (!pace.hedge) return brain.reply(ask);
    return new Promise<Reply>((ok, bad) => {
      const tries: AbortController[] = [];
      let open = 0;
      let over = false;
      let first: unknown = null;
      const stop = () => finish(() => bad(new Stopped()));
      const finish = (say: () => void) => {
        if (over) return;
        over = true;
        timer.clear(clock);
        ask.signal?.removeEventListener('abort', stop);
        for (const t of tries) t.abort();
        say();
      };
      const go = () => {
        const c = new AbortController();
        tries.push(c);
        open++;
        brain.reply({ ...ask, signal: c.signal }).then(
          (r) => finish(() => ok(r)),
          (e) => {
            open--;
            first ??= e;
            // The other copy may still make it.
            if (!open) finish(() => bad(first));
          },
        );
      };
      const clock = timer.set(() => {
        const now = Date.now();
        forget(now);
        if (over || pausedUntil > now || starts.length >= rate) return;
        starts.push(now);
        used++;
        go();
      }, patience());
      ask.signal?.addEventListener('abort', stop, { once: true });
      go();
    });
  }

  return {
    ...brain,
    used: () => used,
    rate: () => rate,
    typical,
    async reply(ask) {
      for (let n = 0; ; n++) {
        let error: BrainError;
        await place();
        try {
          await turn(ask.signal);
          const r = await once(ask);
          took.push(r.ms);
          if (took.length > 15) took.shift();
          // Goes back up step by step once things run well again.
          if (rate < pace.perMinute && ++good >= 5) {
            good = 0;
            rate = Math.min(pace.perMinute, Math.ceil(rate * 1.4));
          }
          return r;
        } catch (e) {
          if (!(e instanceof BrainError) || (e.kind !== 'busy' && e.kind !== 'network') || n >= (e.overload ? AGAIN.length : e.kind === 'busy' && e.retryMs ? 8 : 4)) throw e;
          error = e;
        } finally {
          leave();
        }
        // An overloaded service: this question waits a little longer each time, the others go on.
        const ms = (error.overload ? AGAIN[Math.min(n, AGAIN.length - 1)] * (0.8 + 0.4 * Math.random()) : error.retryMs ?? 3000 * (n + 1)) * k;
        // A limit: everybody slows down.
        if (error.kind === 'busy' && !error.overload) {
          good = 0;
          pausedUntil = Math.max(pausedUntil, Date.now() + ms);
          if (error.retryMs && error.retryMs >= 1500) rate = Math.max(2, Math.floor(rate * 0.75));
        }
        if (ms > 1000 * k) hooks.onWait?.(ms, error.message);
        await sleep(ms, ask.signal);
      }
    },
  };
}
