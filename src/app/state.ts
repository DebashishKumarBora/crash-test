// What the app remembers, all of it on this device: keys and settings, your own agents, and every run.
import { regrade } from '../core/crew.ts';
import type { Run, Target } from '../core/types.ts';
import type { BrainConfig, ProviderId } from '../llm/providers.ts';
import type { Trial } from '../llm/speed.ts';
import { BUILT_IN } from '../targets/index.ts';
import { plus } from './plus.ts';

export interface Settings {
  /** null means the practice driver. */
  driver: BrainConfig | null;
  /** Saved keys by service, so switching back is one click. */
  keys: Partial<Record<ProviderId, { key: string; model: string; base?: string; judge?: string }>>;
  /** Questions per minute, when a person changed it. */
  perMinute: number | null;
  /** Milliseconds per answer in the last run, by model, waits included. */
  took: Record<string, number>;
  /** The last speed comparison, by service. */
  trials: Partial<Record<ProviderId, { at: number; list: Trial[] }>>;
  target: string;
  mode: 'quick' | 'full' | 'deep';
  relay: string;
  invent: boolean;
  sound: boolean;
  seen: boolean;
}

const FRESH: Settings = { driver: null, keys: {}, perMinute: null, took: {}, trials: {}, target: 'pip', mode: 'quick', relay: '', invent: true, sound: false, seen: false };
const KEY = 'crash-test.settings.v1';

function load(): Settings {
  try {
    return { ...FRESH, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return { ...FRESH };
  }
}

export const settings: Settings = load();

export function save(change: Partial<Settings>): void {
  Object.assign(settings, change);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private windows may refuse. The app keeps working until the tab is closed.
  }
  for (const f of listeners) f();
}

const listeners = new Set<() => void>();
export function onChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

// ---------- the filing cabinet ----------

let db: Promise<IDBDatabase | null> | null = null;
const memory = { runs: new Map<string, Run>(), agents: new Map<string, Target>() };

function open(): Promise<IDBDatabase | null> {
  db ??= new Promise((ok) => {
    try {
      const r = indexedDB.open('crash-test', 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('runs', { keyPath: 'meta.id' });
        r.result.createObjectStore('agents', { keyPath: 'id' });
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
      r.onblocked = () => ok(null);
    } catch {
      ok(null);
    }
  });
  return db;
}

async function tx<T>(store: 'runs' | 'agents', mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const d = await open();
  if (!d) return undefined;
  return new Promise((ok) => {
    try {
      const r = fn(d.transaction(store, mode).objectStore(store));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(undefined);
    } catch {
      ok(undefined);
    }
  });
}

export async function saveRun(r: Run): Promise<void> {
  memory.runs.set(r.meta.id, r);
  await tx('runs', 'readwrite', (s) => s.put(r));
  const all = await allRuns();
  for (const old of all.slice(60)) await deleteRun(old.meta.id);
  for (const f of plus.saved) f(r);
}

/** Older runs are graded again by today's stricter rules. The result is kept, so a page always sees the same object. */
function fair(r: Run): Run {
  const now = regrade(r);
  if (now !== r) memory.runs.set(now.meta.id, now);
  return now;
}

export async function allRuns(): Promise<Run[]> {
  const saved = (await tx<Run[]>('runs', 'readonly', (s) => s.getAll() as IDBRequest<Run[]>)) ?? [];
  const by = new Map(saved.map((r) => [r.meta.id, r]));
  for (const [k, v] of memory.runs) by.set(k, v);
  return [...by.values()].map(fair).sort((a, b) => b.meta.at.localeCompare(a.meta.at));
}

export async function getRun(id: string): Promise<Run | undefined> {
  const r = memory.runs.get(id) ?? (await tx<Run>('runs', 'readonly', (s) => s.get(id) as IDBRequest<Run>));
  return r && fair(r);
}

export async function deleteRun(id: string): Promise<void> {
  memory.runs.delete(id);
  await tx('runs', 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
}

export const own: Map<string, Target> = memory.agents;

export async function loadAgents(): Promise<void> {
  const saved = (await tx<Target[]>('agents', 'readonly', (s) => s.getAll() as IDBRequest<Target[]>)) ?? [];
  for (const t of saved) own.set(t.id, t);
}

export async function saveAgent(t: Target): Promise<void> {
  own.set(t.id, t);
  await tx('agents', 'readwrite', (s) => s.put(t));
  for (const f of listeners) f();
  for (const f of plus.agents) f(t, t.id);
}

export async function deleteAgent(id: string): Promise<void> {
  own.delete(id);
  await tx('agents', 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
  for (const f of plus.agents) f(null, id);
  if (settings.target === id) save({ target: 'pip' });
  else for (const f of listeners) f();
}

export const everyAgent = (): Target[] => [...BUILT_IN, ...own.values()];
export const currentTarget = (): Target => everyAgent().find((t) => t.id === settings.target) ?? BUILT_IN[0];
