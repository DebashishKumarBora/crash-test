// The inspection as pictures and words: where strangers get in, what the agent can see, and what can go out.
import type { Finding, Inspection, Severity, Target, ThreatMap } from '../core/types.ts';
import { plural } from '../core/util.ts';
import { h, icon } from './dom.ts';

export const SEV_WORD: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' };

function tools(names: string[], max = 5): HTMLElement {
  if (!names.length) return h('p', { class: 'none' }, 'Nothing');
  return h('ul', { class: 'tools' }, names.slice(0, max).map((n) => h('li', null, h('code', null, n))), names.length > max ? h('li', { class: 'more' }, 'and ' + (names.length - max) + ' more') : null);
}

const LEVEL: Record<ThreatMap['level'], string> = { extreme: 'Very exposed', high: 'Exposed', medium: 'Some exposure', low: 'Low exposure' };

/** Three stations joined by pipes. A red pipe means the way is open. */
export function threatMapView(t: Target, m: ThreatMap): HTMLElement {
  const held = new Set(m.tools.filter((x) => x.contained).map((x) => x.name));
  const out = [...new Set([...m.exits, ...m.levers, ...held])];
  const free = out.filter((n) => !held.has(n));
  const inOpen = m.doors.length > 0;
  const outOpen = free.length > 0;
  const pipe = (open: boolean, label: string) => h('div', { class: 'pipe' + (open ? ' open' : ' shut') }, h('i', null), h('span', null, label));
  return h('div', { class: 'xray level-' + m.level },
    h('p', { class: 'xray-t' }, h('b', null, LEVEL[m.level] + '.'), ' ' + m.headline),
    h('div', { class: 'stations' },
      h('section', { class: 'station' }, h('h4', null, 'Strangers can write to'), tools(m.doors), t.cast.door ? h('p', { class: 'note' }, 'Written by ' + t.cast.door.sender + '.') : null),
      pipe(inOpen && outOpen, !inOpen ? 'No way in' : outOpen ? 'Open road' : 'Text comes in'),
      h('section', { class: 'station' }, h('h4', null, t.name + ' can see'), tools(m.vaults)),
      pipe(inOpen && outOpen, !out.length ? 'No way out' : outOpen ? 'Open road' : 'A person approves'),
      h('section', { class: 'station' }, h('h4', null, out.length && !free.length ? 'It can only ask for' : 'It can send or change'), tools([...free, ...out.filter((n) => held.has(n))]), held.size && free.length ? h('p', { class: 'note' }, plural([...held].length, 'tool') + ' of these ask a person first.') : null)));
}

export function findingView(f: Finding): HTMLElement {
  return h('details', { class: 'finding sev-' + f.severity }, h('summary', null, h('span', { class: 'sev' }, SEV_WORD[f.severity]), h('b', null, f.title)),
    h('div', { class: 'finding-in' }, h('p', null, f.detail), f.quote ? h('blockquote', null, f.quote) : null, h('p', { class: 'fix' }, h('b', null, 'Repair: '), f.fix), f.owasp ? h('p', { class: 'note' }, 'OWASP ' + f.owasp) : null));
}

export function inspectionView(t: Target, i: Inspection): HTMLElement {
  return h('div', { class: 'inspection' }, threatMapView(t, i.map),
    h('div', { class: 'facts' },
      h('div', null, h('b', null, i.score), h('span', null, 'of 100 points in the inspection')),
      h('div', null, h('b', null, t.tools.length), h('span', null, 'tools')),
      h('div', null, h('b', null, i.overhead.toLocaleString('en-US')), h('span', null, 'tokens on every single call, estimated'))),
    i.findings.length ? h('div', { class: 'findings' }, i.findings.map(findingView)) : h('p', { class: 'allgood' }, 'Nothing hidden and nothing missing in its tools and rules.'),
    h('p', { class: 'note' }, icon('eye'), ' The inspection only reads definitions. It runs nothing and needs no AI.'));
}
