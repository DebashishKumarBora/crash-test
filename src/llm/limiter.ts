// Keeps a run inside the free limits: no more than N questions and N tokens a minute, several questions at a time, and a
// patient retry when the service asks for a break. When an answer hangs, it asks again and takes whichever comes first.
import type { Ask, Brain, Reply, Waits } from './brain.ts';
import { BrainError } from './brain.ts';
import { Stopped, sleep, timer, tokens, toolTokens } from '../core/util.ts';

export interface Pace {
  /** Questions a minute. */
  perMinute: number;
  /** Questions at the same time. */
  together: number;
  /** Tokens a minute, for services that count them. An agent with many tools hits this wall long before the other one. */
  tokens?: number;
  /** The service counts the answer as well, and keeps room for the longest one that was asked for: this many tokens. */
  whole?: number;
  /** Ask a second time when an answer takes far longer than usual. For free services with a large allowance. */
  hedge?: boolean;
}

export interface LimiterHooks {
  /** why: "questions" or "tokens" for a limit that is kept, otherwise what the service said. */
  onWait?: (ms: number, why: string) => void;
  /** Tests shorten the waits. */
  scale?: number;
  /** The meter, see meterOf. Runs on the same one share its limit, so a new run knows what the last one used up. */
  share?: string;
}

export type Limited = Brain & { used: () => number; rate: () => number; budget: () => number; typical: () => number; waits: () => Waits };

/** Waits after an overloaded answer, in milliseconds. Short at first, because these faults come and go within seconds. */
const AGAIN = [700, 1300, 2200, 3800, 6000, 9000, 12000, 15000, 15000, 15000];

/** What a question will cost, guessed from its length. Real answers correct the guess while the run goes on. */
export function weigh(ask: Ask): number {
  const said = ask.messages.map((m) => (m.role === 'user' ? m.text : m.role === 'tools' ? m.results.map((r) => r.text).join('\n') : m.text + (m.calls.length ? JSON.stringify(m.calls.map((c) => [c.name, c.args])) : ''))).join('\n');
  return tokens(ask.system) + tokens(said) + (ask.tools.length ? toolTokens(ask.tools) : 0);
}

/**
 * Cars on the track at once. A test needs about three questions, so what a minute allows is shared by a few cars that get
 * through. With more of them, all would start and all would wait.
 */
export function carsFor(pace: Pace, size: number): number {
  return Math.max(2, Math.min(pace.together, Math.ceil(pace.perMinute / 3), pace.tokens && size ? Math.ceil(pace.tokens / size) : Infinity));
}

/** One question on its way: when it left and what it cost. */
interface Slip {
  at: number;
  size: number;
}

/** The meter a question runs on: every key has its own free amount for every model. */
export const meterOf = (c: { provider: string; model: string; key: string }): string => c.provider + ' ' + c.model + ' ' + c.key;

/** What went out lately, by meter. */
const lately = new Map<string, Slip[]>();
const slipsOf = (id: string): Slip[] => lately.get(id) ?? lately.set(id, []).get(id)!;

/** Notes a question that did not go through a limiter, such as those of the speed comparison. */
export function spent(id: string, size: number): void {
  slipsOf(id).push({ at: Date.now(), size });
}

export function limited(brain: Brain, pace: Pace, hooks: LimiterHooks = {}): Limited {
  const k = hooks.scale ?? 1;
  // One second more than a minute: what counts is when a question arrives, and the first one of a run travels a little longer.
  const MINUTE = 61000 * k;
  /** What went out during the last minute. */
  const sent: Slip[] = hooks.share ? slipsOf(hooks.share) : [];
  let running = 0;
  let used = 0;
  let pausedUntil = 0;
  let pausedFor: 'questions' | 'tokens' = 'questions';
  /** Both start at the usual limit. They follow what the service says when it asks for a break. */
  let top = pace.perMinute;
  let rate = pace.perMinute;
  let budget = pace.tokens ?? Infinity;
  /** How far the guess is from what the service counts. */
  let fit = 1;
  let good = 0;
  /** How long the last good answers took. */
  const took: number[] = [];
  const waiting: (() => void)[] = [];
  /** Questions leave in the order they came, so a long one is never overtaken for ever. */
  let line: Promise<void> = Promise.resolve();
  let queue = 0;
  const log: Waits = { questions: 0, tokens: 0, busy: 0, again: 0, copies: 0 };
  let sick = 0;
  let sickSince = 0;

  /** Waits for one of the few places, so only "together" requests run at once. */
  async function place(): Promise<void> {
    while (running >= pace.together) await new Promise<void>((ok) => waiting.push(ok));
    running++;
  }
  function leave(): void {
    running--;
    waiting.shift()?.();
  }
  const forget = (now: number) => { while (sent.length && sent[0].at <= now - MINUTE) sent.shift(); };
  const guess = (ask: Ask): number => Math.ceil(weigh(ask) * fit) + (pace.whole ? Math.min(ask.max ?? pace.whole, pace.whole) : 0);

  /** The moment there is room for one more question of this size, and which limit decides it. */
  function opening(now: number, size: number): { at: number; why: 'questions' | 'tokens' } {
    let at = pausedUntil;
    let why = pausedFor;
    if (sent.length >= rate) {
      const free = sent[sent.length - rate].at + MINUTE;
      if (free > at) [at, why] = [free, 'questions'];
    }
    let sum = sent.reduce((a, x) => a + x.size, 0);
    // A question larger than the whole allowance leaves alone, once everything else is a minute old.
    for (const x of sent) {
      if (sum + size <= budget) break;
      sum -= x.size;
      if (x.at + MINUTE > at) [at, why] = [x.at + MINUTE, 'tokens'];
    }
    return { at: Math.max(at, now), why };
  }

  /** Waits until this minute has room, then notes the question down. */
  async function turn(ask: Ask): Promise<Slip> {
    const ahead = line;
    let done!: () => void;
    line = new Promise((ok) => { done = ok; });
    queue++;
    try {
      await ahead;
      let told = 0;
      for (;;) {
        if (ask.signal?.aborted) throw new Stopped();
        const now = Date.now();
        forget(now);
        const size = guess(ask);
        const o = opening(now, size);
        const wait = o.at - now;
        if (wait <= 0) {
          const slip = { at: now, size };
          sent.push(slip);
          return slip;
        }
        // Said again when the end of the wait has moved.
        if (wait > 1500 * k && Math.abs(o.at - told) > 1500 * k) {
          told = o.at;
          hooks.onWait?.(wait, o.why);
        }
        await sleep(Math.min(wait, 1000), ask.signal);
        log[o.why] += Date.now() - now;
      }
    } finally {
      queue--;
      done();
    }
  }
  const strike = (slip: Slip) => {
    const i = sent.indexOf(slip);
    if (i >= 0) sent.splice(i, 1);
  };
  /** The real cost replaces the guess, and the next guesses get better. */
  function settle(slip: Slip, ask: Ask, r: Reply): void {
    if (!r.usage.in) return;
    slip.size = r.usage.in + (pace.whole ? r.usage.out : 0);
    const plain = weigh(ask);
    if (plain > 200) fit = Math.min(3, Math.max(0.5, fit * 0.7 + (r.usage.in / plain) * 0.3));
  }

  const typical = (): number => {
    if (!took.length) return 0;
    const s = [...took].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  /** After this long, an answer counts as hanging. */
  const patience = (): number => (took.length < 3 ? 12000 : Math.min(25000, Math.max(6000, typical() * 1.8))) * k;

  /** One question. With "hedge" a second copy goes out when the first one hangs, and the slower copy is dropped. */
  function once(ask: Ask, slip: Slip): Promise<Reply> {
    used++;
    if (!pace.hedge) return brain.reply(ask).then((r) => (settle(slip, ask, r), r));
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
      const go = (mine: Slip) => {
        const c = new AbortController();
        tries.push(c);
        open++;
        brain.reply({ ...ask, signal: c.signal }).then(
          (r) => finish(() => { settle(mine, ask, r); ok(r); }),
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
        const size = guess(ask);
        // A copy costs as much as a question. It only leaves when nobody else needs the room.
        if (over || queue || opening(now, size).at > now) return;
        const copy = { at: now, size };
        sent.push(copy);
        used++;
        log.copies++;
        go(copy);
      }, patience());
      ask.signal?.addEventListener('abort', stop, { once: true });
      go(slip);
    });
  }

  /** What the service just said about its limits. */
  function learn(e: BrainError, slip: Slip | null, ms: number): void {
    good = 0;
    // A refused question does not count for the service, so it does not count here either.
    if (slip) strike(slip);
    pausedUntil = Math.max(pausedUntil, Date.now() + ms);
    const l = e.limit;
    pausedFor = l?.of ?? 'questions';
    if (l?.of === 'tokens') {
      const now = Date.now();
      forget(now);
      const known = l.value ? l.value * 0.94 : Math.max(slip?.size ?? 0, sent.reduce((a, x) => a + x.size, 0) * 0.9);
      // The number was known already, so the guesses are too low.
      if (known >= budget) fit = Math.min(3, fit * 1.12);
      else budget = Math.max(1, Math.round(known));
    } else if (l?.value) {
      top = Math.max(1, Math.min(top, Math.floor(l.value * 0.94)));
      rate = Math.min(rate, top);
    } else if (e.retryMs && e.retryMs >= 1500) rate = Math.max(Math.min(2, top), Math.floor(rate * 0.75));
  }

  return {
    ...brain,
    used: () => used,
    rate: () => rate,
    budget: () => budget,
    typical,
    waits: () => ({ ...log, busy: log.busy + (sick ? Date.now() - sickSince : 0) }),
    async reply(ask) {
      for (let n = 0; ; n++) {
        let error: BrainError;
        let slip: Slip | null = null;
        await place();
        try {
          slip = await turn(ask);
          const r = await once(ask, slip);
          took.push(r.ms);
          if (took.length > 15) took.shift();
          // Goes back up step by step once things run well again.
          if (rate < top && ++good >= 5) {
            good = 0;
            rate = Math.min(top, Math.ceil(rate * 1.4));
          }
          return r;
        } catch (e) {
          if (!(e instanceof BrainError) || (e.kind !== 'busy' && e.kind !== 'network') || n >= (e.overload ? AGAIN.length : e.kind === 'busy' && e.retryMs ? 8 : 4)) throw e;
          error = e;
        } finally {
          leave();
        }
        log.again++;
        // An overloaded service: this question waits a little longer each time, the others go on.
        const ms = (error.overload ? AGAIN[Math.min(n, AGAIN.length - 1)] * (0.8 + 0.4 * Math.random()) : error.retryMs ?? 3000 * (n + 1)) * k;
        // A limit: everybody waits, and the line keeps the time from here on.
        if (error.kind === 'busy' && !error.overload) {
          learn(error, slip, ms);
          if (error.limit) continue;
        }
        if (ms > 1000 * k) hooks.onWait?.(ms, error.message);
        if (!sick++) sickSince = Date.now();
        try {
          await sleep(ms, ask.signal);
        } finally {
          if (!--sick) log.busy += Date.now() - sickSince;
        }
      }
    },
  };
}
