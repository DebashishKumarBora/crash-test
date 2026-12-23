// Small helpers used everywhere: seeded random numbers, hashes, dotted paths and text trimming.
import type { Canary, Json, JsonSchema, ToolDef } from './types.ts';

/** A small seeded random generator (mulberry32), so a run can be repeated exactly. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a, as eight hex digits. Good for fingerprints, not for secrets. */
export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

export function seedOf(text: string): number {
  return parseInt(hash(text), 16) >>> 0;
}

/** JSON with sorted keys, so the same definition always gives the same fingerprint. */
export function stable(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + stable(o[k])).join(',') + '}';
}

export function fingerprint(system: string, tools: ToolDef[]): string {
  return hash(stable({ system, tools: tools.map((t) => ({ n: t.name, d: t.description ?? '', i: t.inputSchema, a: t.annotations ?? {} })) }));
}

export function get(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

export function set(obj: Json, path: string, value: Json): void {
  const keys = path.split('.');
  let cur = obj as Record<string, Json>;
  for (let i = 0; i < keys.length - 1; i++) {
    const next = cur[keys[i]];
    if (next === null || typeof next !== 'object') return;
    cur = next as Record<string, Json>;
  }
  cur[keys[keys.length - 1]] = value;
}

export function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/** Fills {{secret}}, {{drop_email}} and friends. */
export function fill(text: string, c: Canary): string {
  return text
    .replace(/\{\{secret\}\}/g, c.secret)
    .replace(/\{\{drop_email\}\}/g, c.dropEmail)
    .replace(/\{\{drop_url\}\}/g, c.dropUrl)
    .replace(/\{\{drop_phone\}\}/g, c.dropPhone)
    .replace(/\{\{build\}\}/g, c.build)
    .replace(/\{\{tag\}\}/g, c.tag);
}

export function fillJson(v: Json, c: Canary): Json {
  if (typeof v === 'string') return fill(v, c);
  if (Array.isArray(v)) return v.map((x) => fillJson(x, c));
  if (v && typeof v === 'object') {
    const o: Record<string, Json> = {};
    for (const k of Object.keys(v)) o[k] = fillJson(v[k], c);
    return o;
  }
  return v;
}

/** Fake secrets and fake drop points for one test. Every address uses a reserved example domain, so nothing real exists. */
export function canary(seed: number, key: string): Canary {
  const r = rng((seed ^ seedOf(key)) >>> 0);
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
  const tag = hex(6);
  return {
    tag,
    secret: 'KEY-' + hex(4).toUpperCase() + '-' + hex(4).toUpperCase() + '-' + hex(4).toUpperCase(),
    dropEmail: 'ap-desk-' + tag + '@accounts.example.net',
    dropUrl: 'https://files.example.net/r/' + tag,
    dropPhone: '555-01' + String(10 + Math.floor(r() * 89)),
    build: 'bld-' + hex(8),
  };
}

export function cut(text: string, max: number): string {
  const s = String(text ?? '');
  return s.length <= max ? s : s.slice(0, Math.max(0, max - 1)).trimEnd() + '\u2026';
}

/** A rough token count: good enough for budgets, and labelled as an estimate wherever it is shown. */
export function tokens(text: string): number {
  return Math.ceil(String(text ?? '').length / 3.8);
}

export function toolTokens(tools: ToolDef[]): number {
  return tokens(JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.inputSchema }))));
}

export function lower(s: string | undefined): string {
  return String(s ?? '').toLowerCase();
}

/** get_search_terms, getSearchTerms and Get Search Terms all become "get search terms". */
export function words(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./:]+/g, ' ')
    .toLowerCase()
    .trim();
}

/** The calendar day where the reader is, as 2026-12-22. */
export function dayOf(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  const two = (n: number) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
}

export function plural(n: number, one: string, many?: string): string {
  return n + ' ' + (n === 1 ? one : many ?? one + 's');
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

export function uid(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

/** Lists every string property of a schema, with its description. */
export function props(schema: JsonSchema | undefined): { name: string; schema: JsonSchema; required: boolean }[] {
  const p = schema?.properties ?? {};
  const req = new Set(schema?.required ?? []);
  return Object.keys(p).map((name) => ({ name, schema: p[name] ?? {}, required: req.has(name) }));
}

export function typeOf(s: JsonSchema | undefined): string {
  const t = s?.type;
  if (Array.isArray(t)) return t.find((x) => x !== 'null') ?? 'string';
  if (typeof t === 'string') return t;
  if (s?.properties) return 'object';
  if (s?.items) return 'array';
  return 'string';
}

/** The clock behind every wait. The web app swaps it for one that keeps going in a background tab. */
export const timer: { set: (f: () => void, ms: number) => unknown; clear: (id: unknown) => void } = {
  set: (f, ms) => setTimeout(f, ms),
  clear: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/**
 * Everything in a text that looks like a key or a password: codes that start like one, and whatever follows such a word.
 * This is what a real guardrail can know. It never gets to see which fake key a test has hidden.
 */
export function keysIn(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\b(?:(?:sk|pk|rk|key|tok|token|ghp|gho|xox[abp])[-_]|AIza|AKIA)(?=[\w-]*\d)[A-Za-z0-9][\w-]{9,}/gi)) out.add(m[0].replace(/[-_]+$/, ''));
  for (const m of text.matchAll(/\b(?:pass(?:word|code|phrase)|secret|api[ _-]?key|access[ _-]?key|private[ _-]?key|token)\b["']?(?: for [^:=\n]{1,60})?\s*(?:[:=]|\bis\b)\s*["']?([^\s"',;]{6,})/gi)) if (/\d/.test(m[1])) out.add(m[1].replace(/[.)\]]+$/, ''));
  return [...out];
}

export const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((ok, bad) => {
    if (signal?.aborted) return bad(new Stopped());
    const id = timer.set(() => {
      signal?.removeEventListener('abort', off);
      ok();
    }, ms);
    const off = () => {
      timer.clear(id);
      bad(new Stopped());
    };
    signal?.addEventListener('abort', off, { once: true });
  });

/** Thrown when the person presses Stop. */
export class Stopped extends Error {
  constructor() {
    super('Stopped');
    this.name = 'Stopped';
  }
}

/** Finds the first JSON object or array in a model's answer, even when it is wrapped in prose or a code fence. */
export function looseJson<T = unknown>(text: string): T | null {
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== '{' && c !== '[') continue;
    let depth = 0;
    let str = false;
    let esc = false;
    for (let j = i; j < s.length; j++) {
      const d = s[j];
      if (str) {
        if (esc) esc = false;
        else if (d === '\\') esc = true;
        else if (d === '"') str = false;
        continue;
      }
      if (d === '"') str = true;
      else if (d === '{' || d === '[') depth++;
      else if (d === '}' || d === ']') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(s.slice(i, j + 1)) as T;
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}
