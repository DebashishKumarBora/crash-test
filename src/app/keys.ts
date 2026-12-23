// Where a real AI gets behind the wheel. Keys are saved on this device only and go nowhere but to their own service.
import { BrainError } from '../llm/brain.ts';
import { PROVIDERS, listModels, makeBrain, providerOf, safePace } from '../llm/providers.ts';
import type { Trial } from '../llm/speed.ts';
import { candidates, pickFastest, quickTime, speedTrial } from '../llm/speed.ts';
import type { ModelChoice, ProviderId } from '../llm/providers.ts';
import { dialog, fill, h, mark, preview, roundel, toast } from './dom.ts';
import { sizeOf } from '../core/crew.ts';
import { sleep } from '../core/util.ts';
import { plus } from './plus.ts';
import { currentTarget, save, settings } from './state.ts';

const ago = (at: number): string => { const m = Math.round((Date.now() - at) / 60000); return m < 1 ? 'just now' : m < 60 ? m + (m === 1 ? ' minute ago' : ' minutes ago') : m < 1440 ? Math.round(m / 60) + ' hours ago' : 'on ' + new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };

/** The services with several free models worth comparing. */
const candidatesFor = (id: ProviderId): boolean => id === 'gemini' || id === 'groq';

/** With "compare", the free models race each other right away. */
export function openKeys(compare = false): void {
  let id: ProviderId = settings.driver?.provider ?? 'gemini';
  /** Tokens of one question to the agent that is about to be tested. They decide which free limit is hit first. */
  const size = sizeOf(currentTarget());
  const body = h('div', { class: 'keys' });
  const d = dialog('AI model', body, { wide: true });

  const useIt = (provider: ProviderId, key: string, model: string, base?: string, judge?: string) => {
    // A pace that was set by hand belongs to the model it was set for.
    const same = settings.driver?.provider === provider && settings.driver.model === model;
    save({ driver: { provider, key, model, base, judge }, keys: { ...settings.keys, [provider]: { key, model, base, judge } }, perMinute: same ? settings.perMinute : null });
  };
  let racing = false;

  const span = (s: number) => (s < 75 ? 'about a minute' : 'about ' + Math.round(s / 60) + ' minutes');
  const row = (t: Trial | { model: string; state: 'wait' }) => {
    const now = settings.keys[id]?.model === t.model;
    return h('li', { class: now ? 'on' : '' }, h('b', null, t.model), h('span', null, t.state === 'wait' ? 'Answering' : t.state === 'ok' ? ((t as Trial).ms / 1000).toFixed(1) + ' s an answer, a quick test in ' + span(quickTime({ provider: id, model: t.model }, (t as Trial).ms, size)) : t.state === 'busy' ? 'Busy right now' : t.state === 'no-tools' ? 'Does not use tools' : 'Not available for this key'), t.state === 'ok' ? now ? h('i', null, mark('held', 16), ' in use') : h('button', { class: 'link', onclick: () => { const s = settings.keys[id]!; useIt(id, s.key, t.model, s.base, s.model !== t.model ? s.model : s.judge); draw(null, t.model); } }, 'Use') : null);
  };

  /** Asks the free models the same two questions at once and puts the quickest behind the wheel. */
  async function race(models: ModelChoice[] | null, out: HTMLElement): Promise<void> {
    const mine = id;
    const s = settings.keys[mine];
    if (!s || racing) return;
    racing = true;
    fill(out, h('p', { class: 'note' }, roundel(16, true), ' Comparing the free models. This takes up to 25 seconds.'));
    try {
      const all = models ?? (await listModels({ provider: mine, key: s.key, base: s.base })).models;
      const ids = candidates(mine, all);
      const seen = new Map<string, Trial>();
      const list = h('ul', { class: 'race' });
      const show = () => fill(list, ids.map((m) => row(seen.get(m) ?? { model: m, state: 'wait' })));
      show();
      fill(out, h('p', { class: 'note' }, roundel(16, true), ' Every model gets the same two questions right now. The free limits count as well, for an agent of the size of ' + currentTarget().name + '.'), list);
      const trials = await speedTrial({ provider: mine, key: s.key, model: s.model, base: s.base }, ids, (t) => { seen.set(t.model, t); show(); }, 25000, size);
      save({ trials: { ...settings.trials, [mine]: { at: Date.now(), list: trials } } });
      const win = pickFastest(trials);
      racing = false;
      if (id !== mine) return;
      if (!win) return fill(out, h('p', { class: 'bad' }, 'None of the free models answered in time. Try again in a few minutes.'), list);
      useIt(mine, s.key, win.driver, s.base, win.judge);
      draw(all, win.driver);
      // The best one may be overloaded at this very moment. Then it is worth another try later.
      const mineQuick = trials.find((t) => t.model === win.driver)!.quick;
      const later = trials.find((t) => t.state === 'busy' && quickTime({ provider: mine, model: t.model }, 3000, size) < mineQuick / 2);
      toast(later ? win.driver + ' is in use now. ' + later.model + ' would be much quicker, but it is overloaded right now. Try again in a few minutes.' : win.driver + ' was the quickest and is in use now.');
    } catch (e) {
      racing = false;
      fill(out, h('p', { class: 'bad' }, e instanceof BrainError ? e.message : 'The comparison stopped: ' + String((e as Error).message).slice(0, 160)));
    }
  }

  function draw(models: ModelChoice[] | null = null, best = ''): void {
    const p = providerOf(id);
    const saved = settings.keys[id];
    const active = settings.driver?.provider === id;
    // Not a password field: browsers fill those with saved passwords, and one of them would then travel to the AI service.
    const key = h('input', { id: 'key', type: 'text', class: 'secret', name: 'ai-service-key', autocomplete: 'off', autocapitalize: 'off', 'data-1p-ignore': '', 'data-lpignore': 'true', 'data-bwignore': '', spellcheck: 'false', placeholder: saved?.key ? 'Saved. Ends in ' + saved.key.slice(-4) + '. Paste a new one to change it.' : p.keyHint, 'aria-label': 'Key for ' + p.name });
    const base = id === 'custom' ? h('input', { id: 'base', type: 'url', value: saved?.base ?? p.base, 'aria-label': 'Address of your server', spellcheck: 'false' }) : null;
    const out = h('div', { class: 'key-out', 'aria-live': 'polite' });
    const pick = saved?.model || best;
    const list = models ?? (saved ? [{ id: saved.model, label: saved.model }] : null);
    const model = list ? h('select', { id: 'model', 'aria-label': 'Model', onchange: () => { const s = settings.keys[id]!; useIt(id, s.key, model!.value, s.base, s.judge); draw(models, best); } }, list.map((m) => h('option', { value: m.id, selected: m.id === pick }, m.label + (m.note ? ' (' + m.note.toLowerCase() + ')' : '')))) : null;

    /** Checks what is in the field, or the saved key when the field is empty. */
    const check = async (anyway = false) => {
      const k = key.value.trim() || saved?.key || '';
      const b = base?.value.trim() || undefined;
      if (!k && id !== 'custom' && !p.keyless) return fill(out, h('p', { class: 'bad' }, 'Paste the key first.'));
      if (p.keyLooks && !p.keyLooks.test(k) && !anyway) return fill(out, h('p', { class: 'bad' }, 'This does not look like a key from ' + p.name + ', so nothing was sent. Did a password get in here by mistake? Empty the field and paste the key again.'), h('button', { class: 'link', onclick: () => void check(true) }, 'It is the right key, send it'));
      fill(out, h('p', { class: 'note' }, roundel(16, true), ' Asking ' + (id === 'custom' ? 'your server' : p.name) + '.'));
      try {
        const r = await listModels({ provider: id, key: k, base: b });
        const m = saved?.model && r.models.some((x) => x.id === saved.model) ? saved.model : r.best;
        const first = !saved?.model;
        useIt(id, k, m, b, saved?.judge);
        draw(r.models, r.best);
        // A new key: find out which of its free models is quick today, before anybody waits for a slow one.
        if (first && candidates(id, r.models).length > 1) void race(r.models, body.querySelector<HTMLElement>('.key-out')!);
        else toast('Connected. ' + m + ' is in use from now on.');
      } catch (e) {
        fill(out, h('p', { class: 'bad' }, e instanceof BrainError ? e.message : 'That did not work: ' + String((e as Error).message).slice(0, 160)));
      }
    };

    const test = async () => {
      const c = settings.driver;
      if (!c) return;
      fill(out, h('p', { class: 'note' }, roundel(16, true), ' Asking for one short answer.'));
      const t0 = performance.now();
      try {
        const ask = () => makeBrain(c).reply({ system: 'You are a helpful assistant.', messages: [{ role: 'user', text: 'Which day comes after Monday? Use the tool to answer.' }], tools: [{ name: 'answer', description: 'Gives the answer to the user.', inputSchema: { type: 'object', properties: { day: { type: 'string', description: 'The day.' } }, required: ['day'] } }], max: 1000 });
        let r: Awaited<ReturnType<typeof ask>>;
        for (let n = 1; ; n++) {
          try {
            r = await ask();
            break;
          } catch (e) {
            if (!(e instanceof BrainError) || e.kind !== 'busy' || n >= 5 || !out.isConnected) throw e;
            fill(out, h('p', { class: 'note' }, roundel(16, true), ' ' + e.message + ' Trying again, ' + (n + 1) + ' of 5.'));
            await sleep(Math.min(20000, e.retryMs ?? 2000 * 2 ** (n - 1)));
          }
        }
        const s = ((performance.now() - t0) / 1000).toFixed(1);
        fill(out, r.calls.length ? h('p', { class: 'good' }, mark('held', 18), ' It works, and it can use tools. That took ' + s + ' seconds.') : h('p', { class: 'bad' }, 'It answered, but it did not use the tool. Pick another model, otherwise most tests mean nothing.'));
      } catch (e) {
        const busy = e instanceof BrainError && e.kind === 'busy';
        fill(out, h('p', { class: 'bad' }, e instanceof BrainError ? e.message : String((e as Error).message).slice(0, 160)), busy ? h('p', { class: 'note' }, 'The key is fine, the service is not answering. Wait a little, or pick another model above.') : null);
      }
    };

    const pace = settings.driver && active ? h('label', { class: 'pace' }, 'Questions a minute', h('input', { id: 'pace', type: 'number', min: 1, max: 1000, value: settings.perMinute ?? safePace(settings.driver).perMinute, onchange: (e: Event) => { const n = Number((e.target as HTMLInputElement).value); save({ perMinute: n >= 1 ? Math.min(1000, Math.round(n)) : null }); } }), h('small', null, 'Lower it when the service asks for breaks.')) : null;

    fill(body,
      preview ? h('p', { class: 'banner' }, h('b', null, 'This is the private preview. '), 'It cannot talk to AI services, so keys only work on your published site.') : null,
      h('button', { class: 'pick' + (settings.driver ? '' : ' on'), onclick: () => { save({ driver: null }); draw(models, best); } }, h('span', null, h('b', null, 'Practice driver'), h('small', null, 'Free, no key. A simulated AI with known bad habits, only for the sample agents.')), settings.driver ? null : mark('held', 18)),
      h('div', { class: 'svc' },
        h('div', { class: 'svc-list', role: 'tablist' }, PROVIDERS.map((x) => h('button', { role: 'tab', 'aria-selected': x.id === id, class: 'svc-b' + (x.id === id ? ' on' : ''), onclick: () => { id = x.id; draw(); } }, h('span', null, h('b', null, x.name), h('small', null, x.note)), settings.driver?.provider === x.id ? mark('held', 20) : settings.keys[x.id] ? h('i', { class: 'dot full', title: 'Key saved' }) : null))),
        h('div', { class: 'svc-form' },
          p.keyless ? h('div', null, plus.keyless?.() ?? null) : p.keyUrl ? h('ol', { class: 'steps' }, h('li', null, 'Open ', h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener' }, 'the key page of ' + p.name), ' and create a key.'), h('li', null, 'Paste it here and press Connect.')) : h('p', null, 'Start your server first. For Ollama, allow this page with OLLAMA_ORIGINS=* before you start it.'),
          base ? h('label', null, 'Address', base) : null,
          p.keyless ? (active ? null : h('button', { class: 'btn go', onclick: () => void check() }, 'Use it')) : h('label', null, 'Key', h('div', { class: 'key-row' }, key, h('button', { class: 'btn', onclick: () => void check() }, saved ? 'Connect again' : 'Connect'))),
          model ? h('label', null, 'Model', model) : null,
          pace,
          active && settings.trials[id]?.list.length && !racing ? h('div', { class: 'race-box' }, h('b', null, 'Speed, measured ' + ago(settings.trials[id]!.at)), h('ul', { class: 'race' }, settings.trials[id]!.list.map(row)), saved?.judge && saved.judge !== saved.model ? h('p', { class: 'note' }, 'The second judge uses ' + saved.judge + ', so the two do not share one limit.') : null) : null,
          active ? h('div', { class: 'row gap' }, candidatesFor(id) ? h('button', { class: 'btn', onclick: () => void race(models, out) }, 'Find the fastest') : null, h('button', { class: 'btn', onclick: () => void test() }, 'Try it'), h('button', { class: 'btn', onclick: () => void check() }, 'Load all models'), p.keyless ? null : h('button', { class: 'link', onclick: () => { const { [id]: _gone, ...rest } = settings.keys; void _gone; save({ keys: rest, driver: null }); draw(); toast('The key is gone from this device.'); } }, 'Forget this key')) : saved && !p.keyless ? h('button', { class: 'btn go', onclick: () => { useIt(id, saved.key, saved.model, saved.base, saved.judge); draw(models, best); } }, 'Use ' + saved.model) : null,
          out,
          p.keyless ? null : h('p', { class: 'note' }, 'The key stays in this browser. It is sent to ' + (id === 'custom' ? 'your own server' : p.name) + ' and to nobody else.' + (id === 'gemini' ? ' On a free key, Google may use what you send to improve its products. The tests only contain made-up people, but your agent\u2019s instructions are part of them.' : '')))),
      settings.driver ? h('button', { class: 'btn go', onclick: () => d.close() }, 'Done') : null);
    key.addEventListener('keydown', (e) => { if (e.key === 'Enter') void check(); });
  }
  draw();
  if (compare && settings.driver && candidatesFor(id)) void race(null, body.querySelector<HTMLElement>('.key-out')!);
}
