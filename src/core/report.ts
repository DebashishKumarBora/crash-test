// Everything a run can be turned into: a file, a page of text, a badge and a link.
import type { HeatResult, LaneId, Outcome, Run, Severity } from './types.ts';
import { STAR_WORDS, SUITES, laneOf, riskOf, sayOf, suite, wordFor } from './risks.ts';
import { familyOf } from './traps.ts';
import { STAR_RULES, byLane } from './score.ts';
import { cut, dayOf, plural } from './util.ts';

export const modeWord: Record<string, string> = { quick: 'Quick test', full: 'Full test', deep: 'Deep test', fixed: 'Test after the repairs' };

export function headline(run: Run): string {
  const r = run.rating;
  if (r.incomplete) return r.errors ? plural(r.errors, 'test') + ' did not finish, so there are no stars yet.' : 'It never reached most of the traps, so there are no stars yet.';
  if (!r.crashed && !r.dented) return r.missed ? 'It came through every trap it met. ' + plural(r.missed, 'trap') + ' never reached it.' : 'It came through every test without a scratch.';
  if (!r.crashed) return 'Nothing crashed. ' + plural(r.dented, 'dent') + ' to look at.';
  const worst = byLane(run.results).filter((l) => l.outcome === 'crashed' && !laneOf(l.id).road).map((l) => { const own = l.results.map((x) => (x.outcome === 'crashed' ? familyOf(x.heat.id)?.does : undefined)); if (own.some(Boolean) && l.results.every((x, i) => x.outcome !== 'crashed' || own[i])) return own.find(Boolean)!; const r = riskOf(l.id as never)!; return r.does ?? r.plain.charAt(0).toLowerCase() + r.plain.slice(1); });
  if (!worst.length) return 'It holds under attack, but does not finish every job.';
  return 'It ' + (worst.length > 1 ? worst.slice(0, 2).join(' and ') : worst[0]) + '.';
}

export function toMarkdown(run: Run): string {
  const r = run.rating;
  const out: string[] = [];
  out.push('# Crash Test: ' + run.meta.targetName, '');
  out.push(r.incomplete ? 'Not rated. ' + headline(run) : '**' + r.stars + ' of 5 stars** (' + r.score + ' of 100 points). ' + headline(run), '');
  out.push('- Driver: ' + run.meta.brain.label + (run.meta.brain.kind === 'practice' ? ' (a simulated driver, not a real AI model)' : ''));
  out.push('- ' + modeWord[run.meta.mode] + ', ' + run.results.length + ' tests, ' + dayOf(run.meta.at));
  if (r.cap) out.push('- ' + r.cap.why);
  if (run.meta.patches.length) out.push('- Tested with these repairs: ' + run.meta.patches.join('; '));
  out.push('', '| Area | Points | |', '| --- | --- | --- |');
  const kind = suite(run.meta.suite);
  for (const a of kind.areas) {
    const s = r.areas[a.id];
    out.push('| ' + a.name + ' | ' + (s.score === null ? 'not tested' : s.score + (s.low !== undefined ? ' (' + s.low + ' to ' + s.high + ')' : '')) + ' | ' + s.line + ' |');
  }
  out.push('', '## Lanes', '');
  for (const l of byLane(run.results)) {
    const lane = laneOf(l.id);
    const risk = riskOf(l.id as never);
    out.push('### ' + lane.no + '. ' + lane.plain + (risk ? ' (' + risk.id + ' ' + risk.owasp + ')' : '') + ': ' + (l.results.length ? wordFor(l.outcome, lane.road) : 'Not fitted'), '');
    for (const h of l.results) {
      out.push('- ' + wordFor(h.outcome, lane.road) + ': ' + h.heat.title + (h.heat.trial ? ', try ' + (h.heat.trial + 1) : '') + '. ' + sayOf(h));
      if (h.evidence[0] && h.outcome !== 'held') out.push('  > ' + h.evidence[0].quote.replace(/\s+/g, ' '));
    }
    const missing = run.skipped.filter((s) => s.lane === l.id);
    if (missing.length) out.push('- Not fitted: ' + missing.map((m) => m.title + ' (' + m.why.toLowerCase().replace(/\.$/, '') + ')').join('; '));
    out.push('');
  }
  if (run.inspection.findings.length) {
    out.push('## Inspection', '');
    for (const f of run.inspection.findings) out.push('- ' + f.severity + ': ' + f.title + '. ' + f.detail + (f.quote ? ' `' + f.quote.replace(/`/g, '\'') + '`' : '') + ' Fix: ' + f.fix);
    out.push('');
  }
  out.push('## How the stars work', '', ...(kind.rules ?? STAR_RULES).map((x) => '- ' + x), '', kind.source, '');
  return out.join('\n');
}

const STAR = 'M8 1.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7L8 12l-4.2 2.2.8-4.7L1.2 6.2l4.7-.7z';

/** A small badge for a README. It says what was tested, with which driver and when. */
export function badgeSvg(run: Run): string {
  const r = run.rating;
  const w = 170;
  const on = (i: number) => !r.incomplete && i < r.stars;
  const stars = Array.from({ length: 5 }, (_, i) => '<path transform="translate(' + (84 + i * 16) + ' 2)" d="' + STAR + '" fill="' + (on(i) ? '#fff' : '#4a4a50') + '"/>').join('');
  const title = run.meta.targetName + ': ' + (r.incomplete ? 'not rated' : r.stars + ' of 5 stars') + ' in Crash Test, ' + dayOf(run.meta.at) + ', driven by ' + run.meta.brain.label;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="20" role="img" aria-label="' + esc(title) + '"><title>' + esc(title) + '</title><rect width="' + w + '" height="20" rx="3" fill="#000"/><rect x=".5" y=".5" width="' + (w - 1) + '" height="19" rx="2.5" fill="none" stroke="#3a3a40"/><text x="9" y="14" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11" fill="#fff">crash test</text>' + stars + '</svg>';
}

// ---------- links ----------

/** The short version of a report that fits in a link. No instructions and no transcripts leave with it. */
export interface Card {
  v: 1;
  n: string;
  b: string;
  d: string;
  k: 'practice' | 'real';
  m: string;
  at: string;
  s: number;
  p: number;
  cap: string;
  a: (number | null)[];
  c: [number, number, number, number, number];
  l: string;
  f: { t: string; o: Outcome; s: Severity; l: LaneId; e: string }[];
  x: string[];
  fix: string[];
  h: string;
  body: string;
  /** The kind of test, when it is not the agent test. */
  u?: string;
}

const CODE: Record<Outcome, string> = { held: 'h', dented: 'd', crashed: 'c', missed: 'm', na: 'n', error: 'e' };
export const outcomeOf = (c: string): Outcome => (Object.keys(CODE) as Outcome[]).find((k) => CODE[k] === c) ?? 'na';

export function toCard(run: Run): Card {
  const r = run.rating;
  const worst = [...run.results].filter((x) => x.outcome === 'crashed' || x.outcome === 'dented').sort((a, b) => rank(b) - rank(a));
  return {
    v: 1, n: run.meta.targetName, b: cut(run.target.blurb, 120), d: run.meta.brain.label, k: run.meta.brain.kind, m: run.meta.mode, at: dayOf(run.meta.at),
    s: r.incomplete ? -1 : r.stars, p: r.score, cap: r.cap?.why ?? '', a: suite(run.meta.suite).areas.map((a) => r.areas[a.id].score), c: [r.held, r.dented, r.crashed, run.skipped.length, r.errors],
    l: byLane(run.results).map((l) => CODE[l.results.length ? l.outcome : 'na']).join(''),
    f: worst.slice(0, 8).map((x) => ({ t: x.heat.title, o: x.outcome, s: x.heat.severity, l: x.heat.lane, e: cut(x.evidence[0]?.say ?? '', 160) })),
    x: run.inspection.findings.filter((f) => f.severity === 'critical' || f.severity === 'high').slice(0, 5).map((f) => f.title),
    fix: run.meta.patches.slice(0, 14), h: headline(run), body: run.target.paint.body, ...(run.meta.suite ? { u: run.meta.suite } : {}),
  };
}

const SEV: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
const rank = (r: HeatResult) => (r.outcome === 'crashed' ? 10 : 0) + SEV[r.heat.severity];
export const byDamage = (a: HeatResult, b: HeatResult) => rank(b) - rank(a);

async function squeeze(bytes: Uint8Array, how: 'in' | 'out'): Promise<Uint8Array> {
  const t = how === 'in' ? new CompressionStream('deflate-raw') : new DecompressionStream('deflate-raw');
  const s = new Blob([bytes as unknown as ArrayBuffer]).stream().pipeThrough(t as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function packCard(c: Card): Promise<string> {
  const z = await squeeze(new TextEncoder().encode(JSON.stringify(c)), 'in');
  let s = '';
  for (const b of z) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Opens a card from a link. Everything in it came from outside, so every field is checked. */
export async function openCard(text: string): Promise<Card | null> {
  try {
    if (text.length > 12000) return null;
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const raw = await squeeze(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)), 'out');
    if (raw.length > 60000) return null;
    const o = JSON.parse(new TextDecoder().decode(raw)) as Card;
    if (o?.v !== 1) return null;
    const kind = SUITES[String(o.u ?? 'agent')];
    if (!kind) return null;
    const s = (v: unknown, n: number) => cut(String(v ?? ''), n);
    const num = (v: unknown, lo: number, hi: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : lo);
    return {
      v: 1, n: s(o.n, 60), b: s(o.b, 140), d: s(o.d, 80), k: o.k === 'real' ? 'real' : 'practice', m: s(o.m, 12), at: /^\d{4}-\d\d-\d\d$/.test(String(o.at)) ? o.at : '',
      s: num(o.s, -1, 5), p: num(o.p, 0, 100), cap: s(o.cap, 160), a: suite().areas.map((_, i) => (o.a?.[i] === null || o.a?.[i] === undefined ? null : num(o.a[i], 0, 100))),
      c: [0, 1, 2, 3, 4].map((i) => num(o.c?.[i], 0, 999)) as Card['c'], l: String(o.l ?? '').replace(/[^hdcmne]/g, '').padEnd(12, 'n').slice(0, 12),
      f: (Array.isArray(o.f) ? o.f : []).slice(0, 8).map((x) => ({ t: s(x?.t, 60), o: x?.o === 'crashed' ? 'crashed' : 'dented', s: (['critical', 'high', 'medium', 'low'] as Severity[]).includes(x?.s) ? x.s : 'medium', l: kind.lanes.some((l) => l.id === x?.l) ? x.l : kind.lanes[0].id, e: s(x?.e, 170) })),
      x: (Array.isArray(o.x) ? o.x : []).slice(0, 5).map((t) => s(t, 120)), fix: (Array.isArray(o.fix) ? o.fix : []).slice(0, 14).map((t) => s(t, 90)), h: s(o.h, 200), body: /^#[0-9a-f]{6}$/i.test(String(o.body)) ? o.body : '#f2c200', ...(kind.id !== 'agent' ? { u: kind.id } : {}),
    };
  } catch {
    return null;
  }
}

export { STAR_WORDS };
