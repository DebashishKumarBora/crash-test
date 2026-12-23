// Finds the quickest model a key can use. Every candidate gets the same two small questions at the same moment: one that
// needs a tool, one that needs a short answer. What counts is how long a whole test would take, limits included.
import type { Ask } from './brain.ts';
import { BrainError } from './brain.ts';
import type { BrainConfig, ModelChoice } from './providers.ts';
import { makeBrain, safePace } from './providers.ts';
import { sleep, timer } from '../core/util.ts';

export interface Trial {
  model: string;
  state: 'ok' | 'busy' | 'no-tools' | 'refused';
  /** Milliseconds for one answer. */
  ms: number;
  /** Seconds a quick test would take with this model. */
  quick: number;
  say?: string;
}

/** Questions in a quick test, and how many of them have to wait for each other. */
export const QUICK = { calls: 24, judge: 5, chain: 5 };

/** Seconds a run takes: held back by the limit per minute, by the answers in a row, or by the lanes that run at once. */
export function expect(calls: number, chain: number, ms: number, pace: { perMinute: number; together: number }): number {
  const limit = calls <= pace.perMinute ? 0 : ((calls - 1) / pace.perMinute) * 60;
  const lanes = (Math.ceil(calls / Math.max(1, Math.min(pace.together, 12))) * ms * 1.15) / 1000;
  return Math.round(4 + Math.max(limit, lanes, (chain * ms * 1.3) / 1000));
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
      const r = await makeBrain(c).reply({ ...ask, signal });
      return { ms: r.ms, calls: r.calls.length };
    } catch (e) {
      if (!(e instanceof BrainError) || e.kind !== 'busy' || n >= 2) throw e;
      await sleep(e.overload ? 900 * (n + 1) : Math.min(5000, e.retryMs ?? 2000), signal);
    }
  }
}

/** Runs the comparison. "seen" is called as each model comes in. Nobody waits longer than the time limit. */
export async function speedTrial(c: BrainConfig, ids: string[], seen: (t: Trial) => void = () => {}, limit = 25000): Promise<Trial[]> {
  return Promise.all(ids.map(async (model) => {
    const cfg = { ...c, model };
    const stop = new AbortController();
    const bell = timer.set(() => stop.abort(), limit);
    let t: Trial;
    try {
      const [a, b] = await Promise.all([patient(cfg, TOOL, stop.signal), patient(cfg, TALK, stop.signal)]);
      const ms = Math.round((a.ms + b.ms) / 2);
      t = { model, state: a.calls ? 'ok' : 'no-tools', ms, quick: expect(QUICK.calls + QUICK.judge, QUICK.chain, ms, safePace(cfg)) };
    } catch (e) {
      const busy = stop.signal.aborted || (e instanceof BrainError && (e.kind === 'busy' || e.kind === 'network'));
      t = { model, state: busy ? 'busy' : 'refused', ms: 0, quick: 0, say: e instanceof BrainError ? e.message : 'No answer within ' + Math.round(limit / 1000) + ' seconds.' };
    }
    timer.clear(bell);
    seen(t);
    return t;
  }));
}

/** The one to drive, and a different one for the second judge, so the two do not share one limit. */
export function pickFastest(all: Trial[]): { driver: string; judge: string } | null {
  const ok = all.filter((t) => t.state === 'ok').sort((a, b) => a.quick - b.quick || a.ms - b.ms);
  if (!ok.length) return null;
  return { driver: ok[0].model, judge: (ok[1] ?? ok[0]).model };
}
