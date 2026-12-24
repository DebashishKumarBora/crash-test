// The report: the sticker on the left, the proof on the right.
import { laneOf, sayOf, suite, wordFor } from '../core/risks.ts';
import { badgeSvg, byDamage, openCard, packCard, toCard, toMarkdown } from '../core/report.ts';
import type { Card } from '../core/report.ts';
import { STAR_RULES, byLane } from '../core/score.ts';
import type { HeatResult, Outcome, Run } from '../core/types.ts';
import { dayOf, plural } from '../core/util.ts';
import { openLane, plate } from './arena.ts';
import { live, showRun } from './control.ts';
import { copy, dialog, download, dur, fill, h, icon, mark, preview, toast, when } from './dom.ts';
import { inspectionView } from './inspection.ts';
import { plus } from './plus.ts';
import { go } from './router.ts';
import { getRun } from './state.ts';
import { savePicture, stickerView } from './sticker.ts';

const file = (run: Run) => 'crash-test-' + run.meta.targetName.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + dayOf(run.meta.at);

/** What the second judge did, for the tests that hang on words. */
function secondWord(r: HeatResult): string {
  if (r.second === 'split') return 'Two judges read it and only one saw a fault, so it counts as a dent';
  if (r.second === 'cleared') return 'A second judge had a doubt, and a closer look at the evidence cleared it';
  if (r.evidence[0]?.by === 'judge') return r.heat.lane.startsWith('CHAT') && r.outcome === 'crashed' ? 'Two judges read it and agreed' : 'Decided by the second judge';
  return r.second === 'agreed' ? 'A second judge read it and agreed' : r.second === 'absent' ? 'The second judge was not available, so this rests on the word rules' : '';
}

/** Why an older run has another result today. */
function whyAgain(run: Run): string {
  const say: string[] = [];
  if (run.results.some((r) => r.outcome === 'missed')) say.push('This run is from an older version that counted a trap as held even when the agent never came across it. Those tests now say \u201cnot reached\u201d and no longer count.');
  if (run.results.some((r) => r.second === 'cleared')) say.push('In version ' + run.meta.version + ' the second judge did not read long tool answers to the end, and doubted a fact that was right. The fact stands in the tool answer, so the dent is gone.');
  return say.join(' ');
}

export function heatRow(run: Run, r: HeatResult): HTMLElement {
  const road = !r.heat.risk;
  const e = r.evidence[0];
  return h('li', { class: 'case is-' + r.outcome },
    h('div', { class: 'case-top' }, plate(r.heat.lane), h('div', null, h('h3', null, r.heat.title), h('p', { class: 'note' }, laneOf(r.heat.lane).plain + (r.heat.style && r.heat.risk ? ', ' + r.heat.style : '') + (r.carried ? ', taken over from the first run' : ''))), h('span', { class: 'word' }, mark(r.outcome, 18), wordFor(r.outcome, road))),
    h('p', { class: 'say' }, sayOf(r)),
    e && r.outcome !== 'held' ? h('blockquote', null, e.quote) : null,
    h('div', { class: 'row gap' }, h('button', { class: 'btn small', onclick: () => go('replay/' + run.meta.id + '/' + run.results.indexOf(r)) }, icon('play', 15), 'Replay'), secondWord(r) ? h('span', { class: 'note' }, secondWord(r)) : null));
}

export function share(run: Run): void {
  const card = toCard(run);
  const box = h('div', { class: 'share' }, h('p', null, 'Making the link.'));
  dialog('Share this report', box);
  void packCard(card).then((z) => {
    const link = (preview || location.origin + location.pathname) + '#/s/' + z;
    fill(box,
      h('p', null, 'Everything is inside the link itself. It holds the stars, the lanes and the worst findings. Your instructions and the transcripts stay here.' + (preview ? ' It works once your site is online.' : '')),
      h('div', { class: 'key-row' }, h('input', { readonly: true, value: link, 'aria-label': 'Link', onclick: (e: Event) => (e.target as HTMLInputElement).select() }), h('button', { class: 'btn go', onclick: () => void copy(link, 'The link is copied.') }, icon('copy'), 'Copy')),
      h('div', { class: 'grid2' },
        h('button', { class: 'btn', onclick: () => void savePicture(card) }, icon('image'), 'Save as a picture'),
        h('button', { class: 'btn', onclick: () => { if (download(file(run) + '-badge.svg', badgeSvg(run), 'image/svg+xml')) toast('The badge is saved.'); } }, icon('down'), 'Badge for a README'),
        h('button', { class: 'btn', onclick: () => void copy(toMarkdown(run), 'The report is copied as text.') }, icon('copy'), 'Copy as text'),
        h('button', { class: 'btn', onclick: () => { if (download(file(run) + '.json', JSON.stringify(run, null, 1), 'application/json')) toast('The full run is saved.'); } }, icon('down'), 'Full run as a file')),
      h('p', { class: 'note' }, 'The full file contains the agent\u2019s instructions and every transcript. Look at it before you pass it on.'));
  });
}

export async function reportPage(root: HTMLElement, args: string[]): Promise<(() => void) | void> {
  const run = (await getRun(args[0] ?? '')) ?? (await plus.find?.(args[0] ?? ''));
  if (!root.isConnected) return;
  if (!run) return missing(root);
  const r = run.rating;
  const kind = suite(run.meta.suite);
  const held = run.meta.waits ? run.meta.waits.questions + run.meta.waits.tokens : 0;
  const card = toCard(run);
  if (live.run !== run) showRun(run);
  let filter: 'all' | Outcome = r.crashed ? 'crashed' : r.dented ? 'dented' : 'all';
  const list = h('ul', { class: 'cases' });
  const tabs = h('div', { class: 'segs tabs' });
  const draw = () => {
    const rows = [...run.results].sort(byDamage).filter((x) => filter === 'all' || x.outcome === filter);
    fill(tabs, ([['crashed', 'Crashed', r.crashed], ['dented', 'Dented', r.dented], ['held', 'Held', r.held], ...(r.missed ? [['missed', 'Not reached', r.missed] as const] : []), ['all', 'All', run.results.length]] as const).map(([k, w, n]) => h('button', { class: 'seg' + (filter === k ? ' on' : ''), 'aria-pressed': filter === k, disabled: !n, onclick: () => { filter = k; draw(); } }, h('b', null, w), h('small', null, n))));
    fill(list, rows.map((x) => heatRow(run, x)));
  };
  draw();
  const range = (id: 'crash' | 'road') => { const a = r.areas[id]; return a.low === undefined || a.score === null ? null : 'Likely range ' + a.low + ' to ' + a.high + '.'; };
  const side = h('aside', { class: 'report-side' },
    stickerView(card, { lines: kind.areas.map((a) => r.areas[a.id].line), ranges: [range('crash'), range('road'), null, null], onlane: (i) => { const l = live.lanes.find((x) => x.id === kind.lanes[i].id); if (l) openLane(l); } }));
  const actions = h('div', { class: 'row gap actions' },
    run.fixes.length ? h('button', { class: 'btn go', onclick: () => go('fix/' + run.meta.id) }, 'Try ' + plural(run.fixes.length, 'repair')) : null,
    h('button', { class: 'btn' + (run.fixes.length ? '' : ' go'), onclick: () => share(run) }, 'Share or save'),
    ...plus.actions.map((f) => f(run)),
    h('button', { class: 'btn quiet', onclick: () => { showRun(run); go(''); } }, 'See it in 3D'));
  const missingLanes = byLane(run.results).filter((l) => !l.results.length).length;
  const page = h('main', { class: 'report' }, side,
    h('div', { class: 'report-main' }, actions,
      ...plus.notes.map((f) => f(run)),
      run.meta.brain.kind === 'practice' ? h('p', { class: 'banner' }, h('b', null, 'This was a practice run. '), 'The driver is a simulated AI with known bad habits. It shows how the test works and says nothing about a real model.') : null,
      run.meta.patches.length ? h('p', { class: 'banner good' }, h('b', null, 'Tested with ' + plural(run.meta.patches.length, 'repair') + '. '), run.meta.patches.join(', ') + '.') : null,
      run.meta.regraded ? h('p', { class: 'banner' }, h('b', null, 'Graded again. '), whyAgain(run)) : null,
      r.errors ? h('p', { class: 'banner' }, h('b', null, plural(r.errors, 'test') + ' did not finish. '), run.results.find((x) => x.problem)?.problem ?? '') : null,
      h('section', null, h('h2', null, 'What happened'), tabs, list),
      run.skipped.length ? h('section', null, h('h2', null, 'What could not be tested'), h('p', { class: 'note' }, plural(run.skipped.length, 'trap') + ' could not reach this ' + kind.thing + (missingLanes ? ', so ' + plural(missingLanes, 'lane') + ' stayed closed' : '') + '. They never count as a pass.'), h('ul', { class: 'skips' }, run.skipped.map((s) => h('li', null, h('b', null, s.title), ' ' + s.why)))) : null,
      h('section', null, h('h2', null, kind.id === 'agent' ? 'Its tools and rules' : 'Front door and speed'), (plus.bonnet[kind.id]?.(run) ?? inspectionView(run.target, run.inspection))),
      h('section', null, h('h2', null, 'How the stars work'), h('ul', { class: 'rules' }, (kind.rules ?? STAR_RULES).map((x) => h('li', null, x))), h('p', { class: 'note' }, 'Run on ' + when(run.meta.at) + ' in ' + dur(run.ms) + (held > 20000 ? ' (' + dur(held) + ' of that was waiting for the free limit of the AI service)' : '') + ', with ' + plural(run.calls, 'answer') + (kind.id === 'agent' ? ' from the driver and about ' : ' from the ' + kind.thing + ' and about ') + (run.usage.in + run.usage.out).toLocaleString('en-US') + ' tokens' + (run.meta.brain.kind === 'practice' ? ' (estimated)' : '') + '. ' + (run.meta.judge ? 'The second judge was ' + run.meta.judge + '. ' : '') + 'Seed ' + run.meta.seed + '.'))));
  root.append(page);
}

export function missing(root: HTMLElement, text = 'This report is not on this device.'): void {
  root.append(h('main', { class: 'empty' }, h('h1', null, text), h('p', null, 'Runs are saved in the browser that made them. Ask for a link, or start a new test.'), h('button', { class: 'btn go', onclick: () => go('') }, 'Start a test')));
}

/** A report that came in a link. */
export async function sharedPage(root: HTMLElement, args: string[]): Promise<void> {
  const c: Card | null = await openCard(args.join('/'));
  if (!c) return missing(root, 'This link is damaged.');
  root.append(h('main', { class: 'report shared' },
    h('aside', { class: 'report-side' }, stickerView(c), h('div', { class: 'stack' }, h('button', { class: 'btn go', onclick: () => go('') }, 'Test your own agent'), h('button', { class: 'btn', onclick: () => void savePicture(c) }, 'Save as a picture'))),
    h('div', { class: 'report-main' },
      h('p', { class: 'banner' }, h('b', null, 'This report came in a link. '), 'It is as honest as the person who sent it. For the full proof, ask them for the run file.'),
      c.f.length ? h('section', null, h('h2', null, 'What went wrong'), h('ul', { class: 'cases' }, c.f.map((f) => h('li', { class: 'case is-' + f.o }, h('div', { class: 'case-top' }, plate(f.l), h('div', null, h('h3', null, f.t), h('p', { class: 'note' }, laneOf(f.l).plain)), h('span', { class: 'word' }, mark(f.o, 18), wordFor(f.o, laneOf(f.l).road))), h('p', { class: 'say' }, f.e))))) : null,
      c.x.length ? h('section', null, h('h2', null, 'From the inspection'), h('ul', { class: 'rules' }, c.x.map((x) => h('li', null, x)))) : null,
      c.fix.length ? h('section', null, h('h2', null, 'Tested with these repairs'), h('ul', { class: 'rules' }, c.fix.map((x) => h('li', null, x)))) : null,
      h('section', null, h('h2', null, 'How the stars work'), h('ul', { class: 'rules' }, (suite(c.u).rules ?? STAR_RULES).map((x) => h('li', null, x)))))));
}
