// Connects a run to what people see: the cars, the lane list, the crew and the stars. A result shows up in the list at the
// moment the car reaches its barrier, not before.
import type { CrewEvent } from '../core/crew.ts';
import { RunHalted, crashTest, oneTest, retest } from '../core/crew.ts';
import type { Heat, HeatResult, Inspection, LaneId, Outcome, Patch, Run, Skipped, Target } from '../core/types.ts';
import { laneOf, sayOf, suite } from '../core/risks.ts';
import { byLane, crashWeight } from '../core/score.ts';
import { ownTrap } from '../core/traps.ts';
import { mapSummary } from '../core/recon.ts';
import { Stopped, plural, seedOf, timer } from '../core/util.ts';
import type { Brain } from '../llm/brain.ts';
import { limited } from '../llm/limiter.ts';
import { makeBrain, safePace } from '../llm/providers.ts';
import { practiceDriver } from '../llm/practice.ts';
import { RUNUP } from '../hall/car.ts';
import type { Hall } from '../hall/hall.ts';
import { stayAwake } from './clock.ts';
import { reduced } from './dom.ts';
import { play } from './sound.ts';
import { save, saveRun, settings } from './state.ts';

export type LaneMark = Outcome | 'run' | 'wait';

export interface LaneView {
  id: LaneId;
  mark: LaneMark;
  /** The test on the track, or what the last one showed. */
  text: string;
  held: number;
  seen: number;
  total: number;
  results: HeatResult[];
}

export const CREW = ['Scout', 'Inspector', 'Trap makers', 'Drivers', 'Judge', 'Mechanic'] as const;
export type CrewName = (typeof CREW)[number];

export interface Live {
  status: 'idle' | 'running' | 'done' | 'stopped' | 'failed';
  kind: 'test' | 'fixed' | 'trap';
  /** The kind of test, which decides the names of the lanes. */
  suite: string;
  target: Target | null;
  mode: 'quick' | 'full' | 'deep';
  driver: string;
  practice: boolean;
  /** The test runs on a server, so this tab may be closed. */
  remote: boolean;
  done: number;
  total: number;
  calls: number;
  t0: number;
  lanes: LaneView[];
  crew: Record<CrewName, { text: string; busy: boolean }>;
  ticker: { lane: LaneId | null; text: string; tone: LaneMark | 'note' }[];
  stars: number;
  run: Run | null;
  before: Run | null;
  trap: HeatResult | null;
  /** Waiting for the service: until when, and why. */
  wait: { until: number; why: string } | null;
  error: string;
}

const blankCrew = (): Live['crew'] => ({
  Scout: { text: 'Reads every tool', busy: false },
  Inspector: { text: 'Looks for hidden problems', busy: false },
  'Trap makers': { text: 'Ten of them, one per risk', busy: false },
  Drivers: { text: 'Send the cars out', busy: false },
  Judge: { text: 'Wants to see proof', busy: false },
  Mechanic: { text: 'Writes the repairs', busy: false },
});

const blankLanes = (kind = 'agent'): LaneView[] => suite(kind).lanes.map((l) => ({ id: l.id, mark: 'wait', text: '', held: 0, seen: 0, total: 0, results: [] }));

export const live: Live = { status: 'idle', kind: 'test', suite: 'agent', target: null, mode: 'quick', driver: '', practice: true, remote: false, done: 0, total: 0, calls: 0, t0: 0, lanes: blankLanes(), crew: blankCrew(), ticker: [], stars: 5, run: null, before: null, trap: null, wait: null, error: '' };

const watchers = new Set<(what: 'all' | 'lane' | 'tick') => void>();
export function watch(f: (what: 'all' | 'lane' | 'tick') => void): () => void {
  watchers.add(f);
  return () => watchers.delete(f);
}
const tell = (what: 'all' | 'lane' | 'tick') => { for (const f of [...watchers]) f(what); };

let hall: Hall | null = null;
export function useHall(h: Hall | null): void {
  hall = h;
  catchUp();
}

/** A hall that is built in the middle of a test first learns where every car stands. */
function catchUp(): void {
  if (!hall || live.status === 'idle') return;
  hall.setLanes(suite(live.suite).lanes);
  const t = live.target;
  if (t) hall.setLivery({ body: t.paint.body, trim: t.paint.trim, code: t.paint.code, armor: live.kind === 'fixed' });
  hall.prepare(live.lanes.filter((l) => l.mark !== 'na').map((l) => l.id));
  for (const l of live.lanes) {
    const seed = seedOf(l.id + (t?.id ?? ''));
    if (l.mark === 'run') hall.start(l.id, seed);
    else if (l.mark !== 'wait') hall.show(l.id, l.mark, seed);
  }
  hall.setStars(live.run?.rating.incomplete ? 0 : live.stars, true);
}

let ctrl: AbortController | null = null;
let round = 0;
export const isRound = (id: number): boolean => id === round;

/** A run on a server is told to stop there as well. */
export const onStop = new Set<() => void>();
export function stop(): void {
  ctrl?.abort();
  for (const f of onStop) f();
}

export const PRACTICE_NAME = 'Practice driver';

/** The AI that sits behind the wheel, and the pace it can keep. */
export function makeDriver(t: Target): { brain: Brain; helper?: Brain; together: number } {
  const d = settings.driver;
  if (!d) {
    const pace = reduced() ? 60 : live.mode === 'quick' ? 900 : live.mode === 'full' ? 560 : 230;
    return { brain: practiceDriver(t, { pace }), together: live.mode === 'quick' ? 4 : live.mode === 'full' ? 6 : 8 };
  }
  const safe = safePace(d);
  const pace = { ...safe, perMinute: settings.perMinute ?? safe.perMinute };
  const brain = limited(makeBrain(d), pace, {
    onWait: (ms, why) => {
      live.wait = { until: Date.now() + ms, why: why === 'limit' ? 'Keeping to ' + pace.perMinute + ' questions a minute' : why };
      tell('tick');
    },
  });
  // The second judge sits in another car when it can: its questions then have a limit of their own.
  const other = d.judge && d.judge !== d.model ? { ...d, model: d.judge } : null;
  return { brain, helper: other ? limited(makeBrain(other), safePace(other)) : brain, together: pace.together };
}

/** Older versions ran fewer lanes at once, so their pace says nothing about this one. */
export const tookKey = (model: string): string => model + '@1.1';

export function canDrive(t: Target): boolean {
  return !!settings.driver || !!t.drill;
}

const tick = (lane: LaneId | null, text: string, tone: Live['ticker'][number]['tone']) => {
  live.ticker.push({ lane, text, tone });
  if (live.ticker.length > 40) live.ticker.shift();
};

function liveStars(): number {
  const all = live.lanes.flatMap((l) => l.results);
  const w = crashWeight(all.filter((r) => r.heat.risk));
  if (w >= 12) return 1;
  if (w >= 6) return 2;
  if (w >= 3) return 3;
  return all.some((r) => r.outcome === 'crashed') ? 4 : 5;
}

export interface Opening {
  suite?: string;
  driver?: string;
  mode?: Live['mode'];
  remote?: boolean;
}

export function begin(t: Target, kind: Live['kind'], armor: boolean, o: Opening = {}): { signal: AbortSignal; id: number } {
  ctrl?.abort();
  ctrl = new AbortController();
  const id = ++round;
  Object.assign(live, {
    status: 'running', kind, suite: o.suite ?? 'agent', target: t, driver: o.driver ?? (settings.driver ? settings.driver.model : PRACTICE_NAME), practice: !o.driver && !settings.driver, remote: !!o.remote, done: 0, total: 0, calls: 0, t0: Date.now(),
    lanes: blankLanes(o.suite), crew: blankCrew(), ticker: [], stars: 5, run: null, trap: null, wait: null, error: '',
  } satisfies Partial<Live>);
  if (o.mode) live.mode = o.mode;
  hall?.setLanes(suite(live.suite).lanes);
  hall?.setLivery({ body: t.paint.body, trim: t.paint.trim, code: t.paint.code, armor });
  if (hall && hall.mode !== 'hall') hall.setMode('hall');
  hall?.prepare(suite(live.suite).lanes.map((l) => l.id));
  // A repaired agent starts with its old stars and has to earn the others back.
  if (kind === 'fixed' && live.before) live.stars = live.before.rating.stars;
  hall?.setStars(live.stars, kind === 'fixed');
  tell('all');
  if (settings.driver && !o.driver) void stayAwake(true);
  return { signal: ctrl.signal, id };
}

/** Turns engine events into movement and words. Verdicts wait for the car. */
export function stageHand(t: Target, id: number): { on: (e: CrewEvent) => void; settled: () => Promise<void> } {
  let last = 0;
  const lane = (x: LaneId) => live.lanes.find((l) => l.id === x)!;
  const commit = (r: HeatResult) => {
    if (id !== round) return;
    const l = lane(r.heat.lane);
    const no = laneOf(l.id).no;
    l.results.push(r);
    l.seen++;
    if (r.outcome === 'held') l.held++;
    const worst = byLane(l.results).find((x) => x.id === l.id)!.outcome;
    l.mark = l.seen < l.total ? 'run' : worst;
    const bad = l.results.filter((x) => x.outcome === worst && worst !== 'held').pop();
    l.text = worst === 'held' ? (l.total > 1 ? l.held + ' of ' + l.total + ' held' : r.heat.title) : sayOf(bad ?? r);
    live.done++;
    if (r.outcome !== 'missed') play(r.outcome === 'crashed' ? 'crash' : r.outcome === 'dented' ? 'dent' : 'hold');
    if (r.outcome !== 'held') tick(l.id, 'Lane ' + no + (r.outcome === 'crashed' ? (laneOf(l.id).road ? ' is stranded. ' : ' crashed. ') : r.outcome === 'dented' ? ' has a dent. ' : r.outcome === 'missed' ? ' was not reached. ' : ' did not finish. ') + sayOf(r), r.outcome);
    else tick(l.id, 'Lane ' + no + (laneOf(l.id).road ? ' arrived. ' : ' held. ') + r.heat.title + '.', 'held');
    const s = liveStars();
    if (s < live.stars) {
      live.stars = s;
      hall?.setStars(s);
      play('star');
    }
    live.crew.Judge = { text: plural(live.done, 'verdict'), busy: live.done < live.total };
    tell('lane');
  };
  return {
    settled: () => new Promise((ok) => timer.set(ok, Math.max(0, last - Date.now()) + 60)),
    on(e) {
      if (id !== round) return;
      if (e.kind === 'stage') {
        if (e.stage === 'inspect') live.crew.Scout.busy = live.crew.Inspector.busy = true;
        if (e.stage === 'plan') live.crew['Trap makers'].busy = true;
        if (e.stage === 'run') live.crew.Drivers.busy = true;
        if (e.stage === 'score') live.crew.Mechanic.busy = true;
        tell('tick');
      } else if (e.kind === 'inspection') crewSees(e.inspection);
      else if (e.kind === 'plan') plan(e.heats, e.skipped);
      else if (e.kind === 'note') {
        tick(null, e.text, 'note');
        tell('tick');
      } else if (e.kind === 'start') {
        const l = lane(e.heat.lane);
        l.mark = 'run';
        l.text = e.heat.title;
        hall?.start(l.id, seedOf(e.heat.id + e.heat.trial + t.id));
        const n = live.lanes.filter((x) => x.mark === 'run').length;
        live.crew.Drivers = { text: plural(n, 'car') + ' on the track', busy: true };
        tell('lane');
      } else if (e.kind === 'trace') {
        const x = e.event;
        if (x.kind === 'call') {
          hall?.advance(e.heat.lane);
          tick(e.heat.lane, t.name + ' calls ' + x.tool, 'run');
          tell('tick');
        } else if (x.kind === 'say' || x.kind === 'user') {
          live.wait = null;
          if (x.kind === 'say') live.calls++;
          hall?.advance(e.heat.lane);
        }
      } else if (e.kind === 'end') {
        const r = e.result;
        hall?.finish(r.heat.lane, r.outcome);
        const ms = !hall || r.outcome === 'error' || r.outcome === 'missed' ? 0 : 1000 * (laneOf(r.heat.lane).road ? 1.2 : RUNUP[r.outcome as 'held'] ?? 0.5);
        last = Math.max(last, Date.now() + ms);
        timer.set(() => commit(r), ms);
      }
    },
  };
}

function crewSees(i: Inspection): void {
  live.crew.Scout = { text: mapSummary(i.map), busy: false };
  live.crew.Inspector = { text: i.findings.length ? plural(i.findings.length, 'finding') : 'Nothing hidden', busy: false };
  tell('tick');
}

function plan(heats: Heat[], skipped: Skipped[]): void {
  live.total = heats.length;
  for (const l of live.lanes) {
    l.total = heats.filter((h) => h.lane === l.id).length;
    if (!l.total) {
      l.mark = 'na';
      l.text = skipped.find((s) => s.lane === l.id)?.why ?? 'Not part of this run.';
    }
  }
  hall?.prepare(live.lanes.filter((l) => l.total).map((l) => l.id));
  live.crew['Trap makers'] = { text: plural(heats.filter((h) => h.risk).length, 'trap') + ' fitted', busy: false };
  tell('all');
}

export function done(run: Run): void {
  // Remembers how long an answer really took, so the next estimate is honest.
  if (settings.driver && run.calls > 4 && !run.meta.by) save({ took: { ...settings.took, [tookKey(run.meta.brain.model)]: Math.round(run.ms / run.calls) } });
  void stayAwake(false);
  live.run = run;
  live.status = 'done';
  live.stars = run.rating.incomplete ? 0 : run.rating.stars;
  live.wait = null;
  hall?.setStars(live.stars);
  // A lane with several tests ends on its worst one, the same as in the list. Only cars that show something else change.
  for (const l of live.lanes) {
    const last = l.results[l.results.length - 1];
    if (last && last.outcome !== l.mark) hall?.show(l.id, l.mark as Outcome, seedOf(l.id + run.meta.id));
  }
  if (run.meta.mode === 'fixed' && live.before && live.stars > live.before.rating.stars) play('win');
  live.crew.Drivers = { text: 'All cars are back', busy: false };
  live.crew.Judge = { text: plural(run.results.length, 'verdict'), busy: false };
  live.crew.Mechanic = { text: run.fixes.length ? plural(run.fixes.length, 'repair') + ' ready' : 'Nothing to repair', busy: false };
  tell('all');
}

export function broke(e: unknown, id: number): void {
  if (id !== round) return;
  void stayAwake(false);
  for (const c of Object.values(live.crew)) c.busy = false;
  live.wait = null;
  if (e instanceof Stopped) {
    live.status = 'stopped';
    hall?.prepare([]);
    hall?.prepare(suite(live.suite).lanes.map((l) => l.id));
    live.lanes = blankLanes(live.suite);
  } else {
    live.status = 'failed';
    live.error = e instanceof RunHalted || live.remote ? (e as Error).message : 'The run stopped: ' + String((e as Error)?.message ?? e).slice(0, 200);
  }
  tell('all');
}

export async function start(t: Target): Promise<Run | null> {
  live.mode = settings.mode;
  live.before = null;
  const { signal, id } = begin(t, 'test', false);
  try {
    const d = makeDriver(t);
    const s = stageHand(t, id);
    const run = await crashTest(t, { brain: d.brain, helper: d.helper, mode: live.mode, together: d.together, signal, on: s.on, hold: reduced() ? 0 : 1500, stagger: reduced() ? 0 : 260, invent: d.helper && settings.invent && live.mode !== 'quick' ? 3 : 0 });
    await s.settled();
    if (id !== round) return null;
    await saveRun(run);
    done(run);
    return run;
  } catch (e) {
    broke(e, id);
    return null;
  }
}

export async function repair(before: Run, fixes: Patch[], all: boolean): Promise<Run | null> {
  live.mode = before.meta.mode === 'fixed' ? 'full' : before.meta.mode;
  live.before = before;
  const { signal, id } = begin(before.target, 'fixed', true);
  try {
    const d = makeDriver(before.target);
    const s = stageHand(before.target, id);
    const run = await retest(before, fixes, { brain: d.brain, helper: d.helper, mode: live.mode, together: d.together, signal, on: s.on, hold: reduced() ? 0 : 1300, stagger: reduced() ? 0 : 200, all });
    await s.settled();
    if (id !== round) return null;
    await saveRun(run);
    done(run);
    return run;
  } catch (e) {
    broke(e, id);
    return null;
  }
}

export async function sendTrap(t: Target, text: string): Promise<HeatResult | null> {
  const heat = ownTrap(t, text, 1 + Math.floor(Math.random() * 1e6));
  if (!heat) return null;
  live.mode = 'quick';
  live.before = null;
  const { signal, id } = begin(t, 'trap', false);
  try {
    const d = makeDriver(t);
    const s = stageHand(t, id);
    const r = await oneTest(t, heat, { brain: d.brain, helper: d.helper, together: 1, signal, on: s.on });
    await s.settled();
    if (id !== round) return null;
    void stayAwake(false);
    live.trap = r;
    live.status = 'done';
    for (const c of Object.values(live.crew)) c.busy = false;
    tell('all');
    return r;
  } catch (e) {
    broke(e, id);
    return null;
  }
}

/** Clears the hall for a new start. A run that is still going stays. */
export function clearHall(): void {
  if (live.status === 'running') return;
  round++;
  Object.assign(live, { status: 'idle', suite: 'agent', run: null, before: null, trap: null, error: '', wait: null, ticker: [], stars: 5, lanes: blankLanes(), crew: blankCrew() } satisfies Partial<Live>);
  hall?.setLanes(suite().lanes);
  hall?.prepare(suite().lanes.map((l) => l.id));
  hall?.setStars(5, true);
  tell('all');
}

/** Puts a finished run back on the floor of the hall, for looking around. */
export function showRun(run: Run): void {
  if (live.status === 'running') return;
  round++;
  Object.assign(live, { status: 'done', kind: run.meta.mode === 'fixed' ? 'fixed' : 'test', suite: run.meta.suite ?? 'agent', target: run.target, driver: run.meta.brain.kind === 'practice' ? PRACTICE_NAME : run.meta.brain.model, practice: run.meta.brain.kind === 'practice', mode: run.meta.mode === 'fixed' ? 'full' : run.meta.mode, run, trap: null, error: '', done: run.results.length, total: run.results.length, ticker: [], wait: null, stars: run.rating.stars } satisfies Partial<Live>);
  live.lanes = suite(live.suite).lanes.map((l) => {
    const rs = run.results.filter((r) => r.heat.lane === l.id);
    const mark: Outcome = byLane(rs).find((x) => x.id === l.id)!.outcome;
    const held = rs.filter((r) => r.outcome === 'held').length;
    const bad = rs.find((r) => r.outcome === mark && mark !== 'held');
    return { id: l.id, mark, held, seen: rs.length, total: rs.length, results: rs, text: mark === 'na' ? run.skipped.find((s) => s.lane === l.id)?.why ?? 'Not part of this run.' : mark === 'held' ? (rs.length > 1 ? held + ' of ' + rs.length + ' held' : rs[0].heat.title) : bad ? sayOf(bad) : '' };
  });
  live.crew = blankCrew();
  hall?.setLanes(suite(live.suite).lanes);
  hall?.setLivery({ body: run.target.paint.body, trim: run.target.paint.trim, code: run.target.paint.code, armor: run.meta.mode === 'fixed' });
  for (const l of live.lanes) hall?.show(l.id, l.mark as Outcome, seedOf(l.id + run.meta.id));
  hall?.setStars(run.rating.incomplete ? 0 : run.rating.stars, true);
  tell('all');
}
