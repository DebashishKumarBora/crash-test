// Every run on this device, newest first.
import { modeWord, headline } from '../core/report.ts';
import type { Run } from '../core/types.ts';
import { dialog, h, icon, stars, toast, when } from './dom.ts';
import { go } from './router.ts';
import { allRuns, deleteRun, saveRun } from './state.ts';

export async function logPage(root: HTMLElement): Promise<void> {
  const runs = await allRuns();
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: async (e: Event) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    try {
      const r = JSON.parse(await f.text()) as Run;
      if (!r?.meta?.id || !Array.isArray(r.results) || !r.rating || !r.target?.cast || !r.inspection?.map) throw new Error();
      if (typeof r.meta.version !== 'string') r.meta.version = '';
      await saveRun(r);
      go('report/' + r.meta.id);
    } catch {
      toast('This is not a Crash Test run.');
    }
  } });
  root.append(h('main', { class: 'log' }, h('div', { class: 'row between' }, h('h1', null, 'Logbook'), h('button', { class: 'btn', onclick: () => file.click() }, icon('down'), 'Open a run file'), file),
    runs.length ? h('ul', { class: 'runs' }, runs.map((r) => h('li', { class: 'run' },
      h('button', { class: 'run-open', onclick: () => go('report/' + r.meta.id) },
        h('span', { class: 'swatch big', style: { background: r.target.paint.body } }),
        h('span', { class: 'run-n' }, h('b', null, r.meta.targetName), h('small', null, modeWord[r.meta.mode] + ', ' + when(r.meta.at))),
        h('span', { class: 'run-h' }, headline(r), h('small', null, 'Driver: ' + (r.meta.brain.kind === 'practice' ? 'practice' : r.meta.brain.model))),
        stars(r.rating.incomplete ? -1 : r.rating.stars, 24)),
      h('button', { class: 'ghost square', 'aria-label': 'Delete this run', onclick: () => { const d = dialog('Delete this run?', h('div', null, h('p', null, r.meta.targetName + ', ' + when(r.meta.at) + '. This cannot be undone.'), h('button', { class: 'btn', onclick: () => { d.close(); void deleteRun(r.meta.id).then(() => { root.replaceChildren(); void logPage(root); }); } }, icon('bin'), 'Delete'))); } }, icon('bin')))))
      : h('div', { class: 'empty' }, h('p', null, 'No runs yet. The first one takes about fifteen seconds and needs no key.'), h('button', { class: 'btn go', onclick: () => go('') }, 'Go to the hall'))));
}
