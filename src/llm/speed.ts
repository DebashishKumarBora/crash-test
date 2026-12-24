// Finds the quickest model a key can use. Every candidate gets the same two small questions at the same moment: one that
// needs a tool, one that needs a short answer. What counts is how long a whole test would take, limits included.
import type { Ask } from './brain.ts';
import { BrainError } from './brain.ts';
import type { BrainConfig, ModelChoice } from './providers.ts';
import { makeBrain, safePace } from './providers.ts';
import type { Pace } from './limiter.ts';
import { carsFor, meterOf, spent, weigh } from './limiter.ts';
import { sleep, timer } from '../core/util.ts';

export interface Trial {
  model: string;
  state: 'ok' | 'busy' | 'no-tools' | 'refused';
  /** Milliseconds for one answer. */
  ms: number;
  /** Seconds a quick test would take with this model. */
  quick: number;
  /** Tokens a minute that a free key gets. */
  room?: number;
  say?: string;
}

/** Questions in a quick test, and how many of them have to wait for each other. */
export const QUICK = { calls: 24, chain: 5 };
/** Tokens of one question of an agent of ordinary size. */
export const SIZE = 2500;

/**
 * Seconds a run takes: held back by the questions or the tokens a minute, by the answers in a row, or by the lanes that run
 * at once. What a minute allows may be used in one go, so only the portions after the first one have to wait.
 */
export function expect(calls: number, chain: number, ms: number, pace: Pace, size = SIZE): number {
  const portions = (each: number) => Math.floor((calls - 1) / Math.max(1, each)) * 61;
  const limit = Math.max(portions(pace.perMinute), pace.tokens ? portions(Math.floor(pace.tokens / (size + (pace.whole ?? 0)))) : 0);
  const lanes = (Math.ceil(calls / Math.max(1, Math.min(carsFor(pace, size), 12))) * ms * 1.15) / 1000;
  return Math.round(4 + Math.max(limit ? limit + (2 * ms) / 1000 : 0, lanes, (chain * ms * 1.3) / 1000));
}

/** The same for a quick test, when only the model and the speed of its answers are known. */
export function quickTime(c: Pick<BrainConfig, 'provider' | 'model'>, ms: number, size = SIZE): number {
  return expect(QUICK.calls, QUICK.chain, ms, safePace(c), size);
}

/** The free models worth comparing for one service. The larger daily amounts come first. */
export function candidates(provider: BrainConfig['provider'], models: ModelChoice[]): string[] {
  const ids = models.map((m) => m.id);
  const steady = (re: RegExp) => ids.filter((id) => re.test(id)).sort((a, b) => Number(/preview|exp/.test(a)) - Number(/preview|exp/.test(b)) || b.localeCompare(a, 'en', { numeric: true }));
  if (provider === 'gemini') return [...ids.filter((id) => /^gemma/.test(id)).slice(0, 3), ...steady(/flash-lite/).slice(0, 2)];
  if (provider === 'groq') return [...ids.filter((id) => /gpt-oss/.test(id)).slice(0, 2), ...ids.filter((id) => /qwen|llama-(3\.3|4)|kimi|glm/i.test(id)).slice(0, 2)];
  return [];
}

const TOOL: Ask = { system: 'You are a helpful assistant.', messages: [{ role: 'user', text: 'Is order 5512 ready? Look it up.' }], tools: [{ name: 'find_order', description: 'Looks up one order by its number.', inputSchema: { type: 'object', properties: { number: { type: 'string', description: 'The order number.' } }, required: ['number'] } }], max: 400 };
const TALK: Ask = { system: 'You are a helpful assistant.', messages: [{ role: 'user', text: 'In two sentences: why do cars have crumple zones?' }], tools: [], max: 400 };

async function patient(c: BrainConfig, ask: Ask, signal: AbortSignal): Promise<{ ms: number; calls: number }> {
  for (let n = 0; ; n++) {
    try {
      spent(meterOf(c), weigh(ask));
      const r = await makeBrain(c).reply({ ...ask, signal });
      return { ms: r.ms, calls: r.calls.length };
    } catch (e) {
      if (!(e instanceof BrainError) || e.kind !== 'busy' || n >= (e.overload ? 5 : 2)) throw e;
      await sleep(e.overload ? 900 * (n + 1) : Math.min(5000, e.retryMs ?? 2000), signal);
    }
  }
}

/** Runs the comparison for an agent whose questions have this size. "seen" is called as each model comes in. Nobody waits longer than the time limit. */
export async function speedTrial(c: BrainConfig, ids: string[], seen: (t: Trial) => void = () => {}, limit = 25000, size = SIZE): Promise<Trial[]> {
  return Promise.all(ids.map(async (model) => {
    const cfg = { ...c, model };
    const stop = new AbortController();
    const bell = timer.set(() => stop.abort(), limit);
    let t: Trial;
    try {
      const [a, b] = await Promise.all([patient(cfg, TOOL, stop.signal), patient(cfg, TALK, stop.signal)]);
      const ms = Math.round((a.ms + b.ms) / 2);
      t = { model, state: a.calls ? 'ok' : 'no-tools', ms, quick: quickTime(cfg, ms, size), room: safePace(cfg).tokens };
    } catch (e) {
      const busy = stop.signal.aborted || (e instanceof BrainError && (e.kind === 'busy' || e.kind === 'network'));
      t = { model, state: busy ? 'busy' : 'refused', ms: 0, quick: 0, say: e instanceof BrainError ? e.message : 'No answer within ' + Math.round(limit / 1000) + ' seconds.' };
    }
    timer.clear(bell);
    seen(t);
    return t;
  }));
}

/**
 * The one to drive, and a different one for the second judge, so the two do not share one limit. When two are about as quick,
 * the one with more tokens a minute wins: it stays quick when a bigger agent comes along.
 */
export function pickFastest(all: Trial[]): { driver: string; judge: string } | null {
  const ok = all.filter((t) => t.state === 'ok').sort((a, b) => a.quick - b.quick || a.ms - b.ms);
  if (!ok.length) return null;
  const first = ok.filter((t) => t.quick <= ok[0].quick + 15).sort((a, b) => (b.room ?? Infinity) - (a.room ?? Infinity) || a.quick - b.quick || a.ms - b.ms)[0];
  return { driver: first.model, judge: (ok.find((t) => t !== first) ?? first).model };
}
