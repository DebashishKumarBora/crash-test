import { arenaPage } from './arena.ts';
import { steadyClock } from './clock.ts';
import { PRACTICE_NAME, live, watch } from './control.ts';
import { fill, h, icon, roundel } from './dom.ts';
import { fixPage } from './fixbay.ts';
import { garagePage } from './garage.ts';
import { openKeys } from './keys.ts';
import { logPage } from './logbook.ts';
import { methodPage } from './method.ts';
import { replayPage } from './replay.ts';
import { reportPage, sharedPage } from './report.ts';
import { go, page, routes } from './router.ts';
import { unmount } from './stage.ts';
import { loadAgents, onChange, settings } from './state.ts';

const NAV: [string, string][] = [['', 'Hall'], ['garage', 'Garage'], ['log', 'Logbook'], ['method', 'How it works']];
const HOME: Record<string, string> = { report: 'log', replay: 'log', fix: 'log', s: 'log' };

const links = h('nav', { class: 'nav', 'aria-label': 'Main' });
const key = h('button', { class: 'btn small keybtn', onclick: () => openKeys() });
const paintKey = () => fill(key, icon('key'), h('span', null, settings.driver ? settings.driver.model : PRACTICE_NAME));

document.body.prepend(h('header', { class: 'top' }, h('a', { class: 'logo', href: '#/', 'aria-label': 'Crash Test, to the hall' }, roundel(30), h('span', null, 'Crash Test')), links, key));
paintKey();
onChange(paintKey);

/** Pages that show the picture mount it themselves. Everywhere else it goes away, so nothing is drawn for nobody. */
const plain = (p: (root: HTMLElement, args: string[]) => unknown) => (root: HTMLElement, args: string[]) => {
  unmount();
  return p(root, args) as void;
};

page('', arenaPage);
page('garage', (root, args) => (args[0] === 'new' ? (plain((r, a) => garagePage(r, a) as never)(root, args) as never) : garagePage(root, args)));
page('report', plain(reportPage) as never);
page('replay', replayPage);
page('fix', fixPage);
page('log', plain(logPage) as never);
page('method', plain(methodPage));
page('s', plain(sharedPage) as never);

const draw = (name: string) => {
  const on = HOME[name] ?? name;
  document.body.dataset.page = name || 'hall';
  fill(links, NAV.map(([k, w]) => h('a', { href: '#/' + k, class: on === k ? 'on' : '', 'aria-current': on === k ? 'page' : undefined }, w)));
};

// While a run goes on, other pages show a small way back to it.
const chip = h('button', { class: 'runchip', hidden: true, onclick: () => go('') });
document.body.append(chip);
watch(() => {
  const show = live.status === 'running' && document.body.dataset.page !== 'hall';
  chip.hidden = !show;
  if (show) fill(chip, roundel(18, true), live.done + ' of ' + live.total);
});

void (async () => {
  try {
    await Promise.all([document.fonts.load('900 40px Anybody'), document.fonts.load('600 20px "Sofia Sans Semi Condensed"')]);
  } catch {
    // The page still works with the system's letters.
  }
  steadyClock();
  await loadAgents();
  routes(draw);
})();
