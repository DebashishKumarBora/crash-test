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
import { plus } from './plus.ts';
import { go, page, routes, show } from './router.ts';
import { unmount } from './stage.ts';
import { loadAgents, onChange, settings } from './state.ts';

const NAV: [string, string][] = [['', 'Test'], ['garage', 'Agents'], ['log', 'Reports'], ['method', 'Guide']];
const SIGN: Record<string, Parameters<typeof icon>[0]> = { garage: 'cube', log: 'list', method: 'help', bots: 'chat', owner: 'desk' };
const HOME: Record<string, string> = { report: 'log', replay: 'log', fix: 'log', s: 'log' };

const links = h('nav', { class: 'nav', 'aria-label': 'Main' });
const key = h('button', { class: 'btn small keybtn', onclick: () => openKeys() });
const paintKey = () => {
  const name = settings.driver ? settings.driver.model : PRACTICE_NAME;
  key.setAttribute('aria-label', 'AI model: ' + name + '. Change it');
  fill(key, icon('key'), h('span', null, name));
};

document.body.prepend(h('header', { class: 'top' }, h('a', { class: 'logo', href: '#/', 'aria-label': 'Crash Test, to the start' }, roundel(24), h('span', null, 'Crash Test')), links, key, plus.corner?.() ?? null));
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
for (const [name, p] of Object.entries(plus.pages)) page(name, plain(p as never));

let now = '';
const draw = (name: string) => {
  now = name;
  const on = HOME[name] ?? name;
  document.body.dataset.page = name || 'hall';
  fill(links, [...NAV.slice(0, 1), ...plus.nav().filter((x) => !x[2]), ...NAV.slice(1), ...plus.nav().filter((x) => x[2])].map(([k, w]) => h('a', { href: '#/' + k, class: on === k ? 'on' : '', 'aria-current': on === k ? 'page' : undefined }, SIGN[k] ? icon(SIGN[k], 21) : roundel(19), w)));
};

plus.repaint = () => {
  draw(now);
  const c = plus.corner?.();
  if (c) document.querySelector('.corner')?.replaceWith(c);
  paintKey();
};

plus.reload = () => void show();

// While a run goes on, other pages show a small way back to it.
const chip = h('button', { class: 'runchip', hidden: true, onclick: () => go('') });
document.body.append(chip);
watch(() => {
  const on = live.status === 'running' && document.body.dataset.page !== 'hall';
  chip.hidden = !on;
  if (on) fill(chip, roundel(18, true), live.done + ' of ' + live.total);
});

void (async () => {
  try {
    await Promise.all([document.fonts.load('500 40px "TASA Orbiter"'), document.fonts.load('400 16px "TASA Orbiter"')]);
  } catch {
    // The page still works with the system's letters.
  }
  steadyClock();
  await loadAgents();
  await Promise.all(plus.ready.map((f) => f().catch(() => {})));
  routes(draw);
})();
