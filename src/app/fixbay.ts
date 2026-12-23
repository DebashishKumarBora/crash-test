// The Repair bay: pick the repairs, put them on a copy of the agent, and send it down the same lanes again.
import { applyFixes, fixesAsText, rulesText } from '../core/fixer.ts';
import { byLane } from '../core/score.ts';
import { suite, wordFor } from '../core/risks.ts';
import type { Patch, Run } from '../core/types.ts';
import { plural } from '../core/util.ts';
import { canDrive, repair } from './control.ts';
import { copy, fill, h, mark, stars } from './dom.ts';
import { openKeys } from './keys.ts';
import { plus } from './plus.ts';
import { missing } from './report.ts';
import { go } from './router.ts';
import { mount, painted } from './stage.ts';
import { allRuns, getRun, settings } from './state.ts';

const KIND: Record<Patch['kind'], string> = { rule: 'Rule', gate: 'Guardrail', mark: 'Label' };

export function compare(before: Run, after: Run): HTMLElement {
  const a = byLane(before.results);
  const b = byLane(after.results);
  return h('section', { class: 'compare' },
    h('h2', null, 'Before and after'),
    h('div', { class: 'versus' },
      h('div', null, h('p', { class: 'note' }, 'Before'), stars(before.rating.incomplete ? -1 : before.rating.stars, 22), h('p', null, h('b', null, before.rating.score), ' points')),
      h('div', { class: 'after' }, h('p', { class: 'note' }, 'After ' + plural(after.meta.patches.length, 'repair')), stars(after.rating.incomplete ? -1 : after.rating.stars, 22), h('p', null, h('b', null, after.rating.score), ' points'))),
    h('table', { class: 'lanes-t' }, h('thead', null, h('tr', null, h('th', null, 'Lane'), h('th', null, 'Before'), h('th', null, 'After'))),
      h('tbody', null, suite(before.meta.suite).lanes.map((l, i) => { const x = a[i].results.length ? a[i].outcome : 'na'; const y = b[i].results.length ? b[i].outcome : 'na'; return h('tr', { class: x !== y ? 'changed' : '' }, h('td', null, l.no + '. ' + l.plain), h('td', null, mark(x, 17), ' ' + wordFor(x, l.road)), h('td', null, mark(y, 17), ' ' + wordFor(y, l.road))); }))),
    h('div', { class: 'row gap' }, h('button', { class: 'btn', onclick: () => go('report/' + after.meta.id) }, 'Open the new report')));
}

export async function fixPage(root: HTMLElement, args: string[]): Promise<(() => void) | void> {
  const run = await getRun(args[0] ?? '');
  if (!run) return missing(root);
  const other = plus.repairs[run.meta.suite ?? ''];
  if (other) {
    root.append(other(run));
    return;
  }
  const t = run.target;
  const on = new Set(run.fixes.map((f) => f.id));
  // The newest test with repairs on this very run, if there is one.
  const after = (await allRuns()).find((r) => r.meta.before === run.meta.id);
  if (!root.isConnected) return;
  const slot = h('div', { class: 'stage-slot' });
  const list = h('ul', { class: 'fixes' });
  const bar = h('div', { class: 'fix-bar' });
  // Results of two different models do not belong in one rating.
  const moved = run.meta.brain.kind === 'real' && run.meta.by !== 'server' && !!settings.driver && settings.driver.model !== run.meta.brain.model;
  let all = run.meta.brain.kind === 'practice' || moved;

  const chosen = () => run.fixes.filter((f) => on.has(f.id));
  const drawBar = () => {
    const n = chosen().length;
    const again = all ? run.results.length : run.results.filter((r) => !r.heat.risk || r.outcome !== 'held').length;
    const ok = canDrive(t);
    fill(bar,
      h('button', { class: 'btn go', disabled: !n || !ok, onclick: () => { go(''); if (!plus.repair?.(run, chosen(), all)) void repair(run, chosen(), all); } }, n ? 'Test it with ' + plural(n, 'repair') : 'Pick at least one repair'),
      ok ? null : h('button', { class: 'btn', onclick: () => openKeys() }, 'Connect an AI first'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: all, disabled: moved, onchange: (e: Event) => { all = (e.target as HTMLInputElement).checked; drawBar(); } }), 'Run every test again'),
      h('p', { class: 'note' }, plural(again, 'test') + (moved ? '. This run was driven by ' + run.meta.brain.model + ' and you now use ' + settings.driver!.model + ', so every test runs again.' : all ? '.' : '. The ones that held are taken over, and the road test always runs again.')),
      h('button', { class: 'btn', disabled: !n, onclick: () => void copy(fixesAsText(t, chosen()), 'The repairs are copied. Paste them into your agent.') }, 'Copy the repairs'));
  };
  const draw = () => {
    fill(list, run.fixes.map((f) => h('li', { class: 'fix' + (on.has(f.id) ? ' on' : '') },
      h('label', null, h('input', { type: 'checkbox', checked: on.has(f.id), 'data-fix': f.id, onchange: (e: Event) => { if ((e.target as HTMLInputElement).checked) on.add(f.id); else on.delete(f.id); const open = [...list.querySelectorAll('details')].map((d) => d.open); draw(); list.querySelectorAll('details').forEach((d, i) => { d.open = open[i]; }); list.querySelector<HTMLElement>('[data-fix="' + f.id + '"]')?.focus(); } }), h('span', { class: 'kind k-' + f.kind }, KIND[f.kind]), h('b', null, f.title), h('span', { class: 'note' }, f.heats.length ? 'for ' + plural(f.heats.length, 'test') : 'from the inspection')),
      h('details', null, h('summary', null, h('span', null, f.why)), h('blockquote', null, f.text)))));
    drawBar();
    const copyOf = applyFixes(t, chosen());
    fill(preview, copyOf.system === t.system ? 'No new rules picked.' : rulesText(chosen().filter((f) => f.kind === 'rule')));
  };
  const preview = h('pre', { class: 'rules-box' });
  root.append(h('main', { class: 'fixbay' },
    h('div', { class: 'fix-side' }, slot, h('h1', null, 'Repairs'), h('p', null, run.fixes.length ? t.name + ' came back with ' + plural(run.rating.crashed, 'crash', 'crashes') + '. These are the smallest repairs that should stop them. They go onto a copy, so your real agent stays as it is.' : t.name + ' needs no repairs from this run.'), bar),
    h('div', { class: 'fix-main' }, after ? compare(run, after) : null, run.fixes.length ? h('section', null, h('h2', null, 'Repairs'), list) : null, run.fixes.some((f) => f.kind === 'rule') ? h('details', { class: 'plain' }, h('summary', null, 'The new rules as one text'), preview) : null)));
  if (run.fixes.length) draw();
  await painted();
  if (!slot.isConnected) return;
  const st = mount(slot);
  if (st.hall) {
    // A wreck before the repairs, the rebuilt car after them.
    const now = after ?? run;
    st.hall.setLivery({ body: t.paint.body, armor: !!after });
    st.hall.present(now.rating.crashed ? 1 : now.rating.dented ? 0.25 : 0);
  }
}
