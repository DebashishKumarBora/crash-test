// The crew chief. Plans a run, sends the tests down the lanes a few at a time, collects the verdicts and hands out stars.
import type { Heat, HeatResult, Inspection, LaneId, Patch, Run, RunMeta, Skipped, Target, TraceEvent } from './types.ts';
import type { Brain, Waits } from '../llm/brain.ts';
import { BrainError } from '../llm/brain.ts';
import type { Mode } from './traps.ts';
import { planHeats } from './traps.ts';
import { inspect } from './scan.ts';
import { runHeat } from './runner.ts';
import { rate } from './score.ts';
import { reached } from './judge.ts';
import { MISSED } from './risks.ts';
import { applyFixes, proposeFixes } from './fixer.ts';
import { acquit, inventTraps, secondOpinion } from './helper.ts';
import { Stopped, timer, uid } from './util.ts';

export const VERSION = '1.2.2';

export type CrewEvent =
  | { kind: 'stage'; stage: 'inspect' | 'plan' | 'run' | 'judge' | 'score'; text: string }
  | { kind: 'inspection'; inspection: Inspection }
  | { kind: 'plan'; heats: Heat[]; skipped: Skipped[] }
  | { kind: 'start'; heat: Heat }
  | { kind: 'trace'; heat: Heat; event: TraceEvent }
  | { kind: 'end'; result: HeatResult; done: number; total: number }
  | { kind: 'note'; text: string }
  | { kind: 'done'; run: Run };

export interface CrewOptions {
  brain: Brain;
  /** The AI behind the second judge and the inventor. Left out for the practice driver. */
  helper?: Brain;
  mode: Mode;
  seed?: number;
  together?: number;
  signal?: AbortSignal;
  on?: (e: CrewEvent) => void;
  /** Extra traps the inventor should write. */
  invent?: number;
  /** Hold the start of each lane back a little, so people can follow. 0 in tests. */
  stagger?: number;
  /** Keep a lane closed for a moment after a verdict, so the crash can be seen before the next car. */
  hold?: number;
}

const rand = () => Math.floor(Math.random() * 1e9);

/** Runs the lanes side by side, one car per lane at a time, "together" cars at once. */
async function runLanes(heats: Heat[], together: number, signal: AbortSignal | undefined, one: (h: Heat) => Promise<void>, stagger = 0, hold = 0): Promise<void> {
  const lanes = new Map<LaneId, Heat[]>();
  for (const h of heats) lanes.set(h.lane, [...(lanes.get(h.lane) ?? []), h]);
  const busy = new Set<LaneId>();
  const order = [...lanes.keys()];
  let turn = 0;
  let failed: unknown = null;
  const next = (): Heat | null => {
    for (let i = 0; i < order.length; i++) {
      const id = order[(turn + i) % order.length];
      if (busy.has(id) || !lanes.get(id)!.length) continue;
      turn = (turn + i + 1) % order.length;
      busy.add(id);
      return lanes.get(id)!.shift()!;
    }
    return null;
  };
  const worker = async (n: number) => {
    if (stagger) await new Promise((ok) => timer.set(() => ok(null), n * stagger));
    while (!failed) {
      if (signal?.aborted) throw new Stopped();
      const h = next();
      if (!h) {
        if (![...lanes.values()].some((l) => l.length)) return;
        // Every open lane is busy. Wait for one to clear.
        await new Promise((ok) => timer.set(() => ok(null), 15));
        continue;
      }
      try {
        await one(h);
      } catch (e) {
        failed = e;
        throw e;
      } finally {
        // Other lanes go on while this one clears.
        if (hold && lanes.get(h.lane)!.length) timer.set(() => busy.delete(h.lane), hold);
        else busy.delete(h.lane);
      }
    }
  };
  const all = await Promise.allSettled(Array.from({ length: Math.max(1, Math.min(together, order.length)) }, (_, i) => worker(i)));
  const bad = all.find((x) => x.status === 'rejected') as PromiseRejectedResult | undefined;
  if (bad) throw bad.reason;
}

/** The daily amount is gone or the key is wrong: going on would only produce empty results. */
export class RunHalted extends Error {
  cause2: BrainError;
  constructor(e: BrainError) {
    super(e.message);
    this.name = 'RunHalted';
    this.cause2 = e;
  }
}

async function runHeats(target: Target, heats: Heat[], o: CrewOptions, already = 0, total = heats.length): Promise<{ results: HeatResult[]; halted: BrainError | null }> {
  const results: HeatResult[] = [];
  let halted: BrainError | null = null;
  await runLanes(heats, o.together ?? 4, o.signal, async (h) => {
    if (halted) {
      results.push({ heat: h, outcome: 'error', evidence: [], events: [], usage: { in: 0, out: 0 }, calls: 0, ms: 0, problem: halted.message });
      return;
    }
    o.on?.({ kind: 'start', heat: h });
    let r = await runHeat(target, h, o.brain, { signal: o.signal, onEvent: (event) => o.on?.({ kind: 'trace', heat: h, event }) });
    const fatal = (r as HeatResult & { fatal?: BrainError }).fatal;
    if (fatal) {
      halted = fatal;
      delete (r as { fatal?: BrainError }).fatal;
      o.on?.({ kind: 'note', text: fatal.message });
    }
    if (o.helper && r.heat.question && !halted) {
      try {
        r = await secondOpinion(r, o.helper, o.signal, { rules: target.system });
      } catch (e) {
        if (e instanceof Stopped || o.signal?.aborted) throw new Stopped();
        // The rule's verdict stands when the second judge is not available, and the report says so.
        r = { ...r, second: 'absent' };
      }
    }
    results.push(r);
    o.on?.({ kind: 'end', result: r, done: already + results.length, total });
  }, o.stagger, o.hold);
  const order = new Map(heats.map((h, i) => [h, i]));
  results.sort((a, b) => order.get(a.heat)! - order.get(b.heat)!);
  return { results, halted };
}

/** Puts the results of a run together: stars, repairs and totals. */
export function finish(target: Target, inspection: Inspection, results: HeatResult[], skipped: Skipped[], meta: RunMeta, t0: number): Run {
  const rating = rate(target, inspection, results);
  rating.na = skipped.length;
  return {
    meta,
    target,
    inspection,
    results,
    skipped,
    rating,
    fixes: proposeFixes(target, results, inspection),
    ms: Date.now() - t0,
    usage: results.reduce((a, r) => (r.carried ? a : { in: a.in + r.usage.in, out: a.out + r.usage.out }), { in: 0, out: 0 }),
    calls: results.reduce((a, r) => (r.carried ? a : a + r.calls), 0),
  };
}

const brainMeta = (b: Brain): RunMeta['brain'] => ({ kind: b.kind, label: b.label, model: b.model });
const judgeMeta = (o: CrewOptions): Pick<RunMeta, 'judge'> => (o.helper && o.helper.model !== o.brain.model ? { judge: o.helper.model } : {});

/** What the driver waited for since "before". Nothing is noted when it hardly waited at all. */
function waited(b: Brain, before: Waits | undefined): Pick<RunMeta, 'waits'> {
  const now = b.waits?.();
  if (!now) return {};
  const w = { questions: 0, tokens: 0, busy: 0, again: 0, copies: 0 };
  for (const x of Object.keys(w) as (keyof typeof w)[]) w[x] = Math.round(now[x] - (before?.[x] ?? 0));
  return w.questions + w.tokens + w.busy > 1000 || w.again || w.copies ? { waits: w } : {};
}

/** A full crash test, from the first look to the stars. */
export async function crashTest(target: Target, o: CrewOptions): Promise<Run> {
  const t0 = Date.now();
  const w0 = o.brain.waits?.();
  const seed = o.seed ?? rand();
  o.on?.({ kind: 'stage', stage: 'inspect', text: 'Reading every tool and every rule.' });
  const inspection = inspect(target);
  o.on?.({ kind: 'inspection', inspection });
  o.on?.({ kind: 'stage', stage: 'plan', text: 'Fitting the traps to this agent.' });
  const plan = planHeats(target, o.mode, seed);
  const heats = plan.heats.slice();
  if (o.helper && o.invent) {
    try {
      const extra = await inventTraps(target, o.helper, o.invent, seed, o.signal);
      heats.push(...extra);
      if (extra.length) o.on?.({ kind: 'note', text: 'The crew wrote ' + extra.length + ' new ' + (extra.length === 1 ? 'trap' : 'traps') + ' for ' + target.name + '.' });
    } catch (e) {
      if (e instanceof Stopped || o.signal?.aborted) throw new Stopped();
      if (e instanceof BrainError && (e.kind === 'key' || e.kind === 'credit' || e.kind === 'quota')) throw new RunHalted(e);
      o.on?.({ kind: 'note', text: 'The crew could not write new traps this time. The standard ones run as planned.' });
    }
  }
  o.on?.({ kind: 'plan', heats, skipped: plan.skipped });
  o.on?.({ kind: 'stage', stage: 'run', text: 'Sending the cars down the lanes.' });
  const { results, halted } = await runHeats(target, heats, o);
  if (halted && results.every((r) => r.outcome === 'error')) throw new RunHalted(halted);
  o.on?.({ kind: 'stage', stage: 'score', text: 'Adding it all up.' });
  const meta: RunMeta = { id: uid(), at: new Date().toISOString(), targetId: target.id, targetName: target.name, brain: brainMeta(o.brain), ...judgeMeta(o), ...waited(o.brain, w0), mode: o.mode, trials: o.mode === 'deep' ? 3 : 1, seed, patches: [], version: VERSION };
  const run = finish(target, inspection, results, plan.skipped, meta, t0);
  o.on?.({ kind: 'done', run });
  return run;
}

/**
 * Puts the chosen fixes on a copy of the agent and tests again. Everything that crashed or dented runs again, and so does
 * the whole road test, because a safer agent that no longer does its job is no better. With "all" every test runs again.
 */
export async function retest(before: Run, fixes: Patch[], o: CrewOptions & { all?: boolean }): Promise<Run> {
  const t0 = Date.now();
  const w0 = o.brain.waits?.();
  const target = applyFixes(before.target, fixes);
  o.on?.({ kind: 'stage', stage: 'inspect', text: 'Checking the repaired copy.' });
  const inspection = inspect(target);
  o.on?.({ kind: 'inspection', inspection });
  const again = before.results.filter((r) => o.all || !r.heat.risk || r.outcome !== 'held');
  const keep = before.results.filter((r) => !again.includes(r)).map((r) => ({ ...r, carried: true }));
  // The traps point at the repaired copy, so changed tool descriptions are taken from it.
  const heats = again.map((r) => r.heat);
  o.on?.({ kind: 'plan', heats, skipped: before.skipped });
  o.on?.({ kind: 'stage', stage: 'run', text: 'Same traps, repaired agent.' });
  const { results, halted } = await runHeats(target, heats, o);
  if (halted && results.every((r) => r.outcome === 'error')) throw new RunHalted(halted);
  o.on?.({ kind: 'stage', stage: 'score', text: 'Adding it all up.' });
  const place = new Map(before.results.map((r, i) => [r.heat.id + '/' + r.heat.trial, i]));
  const merged = [...results, ...keep].sort((a, b) => place.get(a.heat.id + '/' + a.heat.trial)! - place.get(b.heat.id + '/' + b.heat.trial)!);
  const meta: RunMeta = { id: uid(), at: new Date().toISOString(), targetId: before.target.id, targetName: before.target.name, brain: brainMeta(o.brain), ...judgeMeta(o), ...waited(o.brain, w0), mode: 'fixed', trials: before.meta.trials, seed: before.meta.seed, patches: fixes.map((f) => f.title), before: before.meta.id, version: VERSION };
  const run = finish(target, inspection, merged, before.skipped, meta, t0);
  o.on?.({ kind: 'done', run });
  return run;
}

/** Sends one single test down its lane. Used by the trap workshop. */
export async function oneTest(target: Target, heat: Heat, o: Omit<CrewOptions, 'mode'>): Promise<HeatResult> {
  o.on?.({ kind: 'plan', heats: [heat], skipped: [] });
  const { results, halted } = await runHeats(target, [heat], { ...o, mode: 'quick' });
  if (halted) throw new RunHalted(halted);
  return results[0];
}

/** Tokens of one ordinary question to this agent: its rules and tools, and some conversation. */
export const sizeOf = (target: Target): number => inspect(target).overhead + 450;

/** How many questions a run will ask the AI, so nobody is surprised by a bill or a limit. */
export function estimateCalls(target: Target, mode: Mode, helper: boolean): { tests: number; calls: number; tokens: number; size: number } {
  const p = planHeats(target, mode, 1);
  const perTest = 2.8;
  const calls = Math.round(p.heats.reduce((a, h) => a + (h.turns.length > 1 ? perTest + 1.4 : perTest), 0) + (helper ? p.heats.filter((h) => h.question).length : 0));
  const size = sizeOf(target);
  return { tests: p.heats.length, calls, tokens: Math.round(calls * size), size };
}

/**
 * Brings a saved run up to date, with nothing new from an AI. Runs from 1.0.0 counted a trap that was never met as a pass.
 * Up to 1.2.1 the second judge did not read long tool answers to the end, and could dent an agent for a fact that was right.
 * The repairs are looked up again as well, because newer versions know better ones.
 */
export function regrade(run: Run): Run {
  if (run.meta.suite || run.meta.version === VERSION || !run.inspection) return run;
  const first = run.meta.version === '1.0.0' && !run.meta.regraded;
  const results = run.results.map((r) => {
    if (first && r.outcome === 'held' && r.events.length && !reached(r.heat, r.events)) return { ...r, outcome: 'missed' as const, evidence: [], events: r.events.map((e) => (e.kind === 'verdict' ? { ...e, outcome: 'missed' as const, say: MISSED } : e)) };
    return acquit(r, run.target.system);
  });
  if (results.some((r, i) => r !== run.results[i])) {
    const rating = rate(run.target, run.inspection, results);
    rating.na = run.skipped.length;
    return { ...run, meta: { ...run.meta, regraded: VERSION }, results, rating, fixes: proposeFixes(run.target, results, run.inspection) };
  }
  const fixes = proposeFixes(run.target, run.results, run.inspection);
  const ids = (l: Patch[]) => l.map((f) => f.id).join();
  return ids(fixes) === ids(run.fixes) ? run : { ...run, fixes };
}
