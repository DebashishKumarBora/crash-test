// Where a real AI gets behind the wheel. Keys are saved on this device only and go nowhere but to their own service.
import { BrainError } from '../llm/brain.ts';
import { PROVIDERS, listModels, makeBrain, providerOf, safePace } from '../llm/providers.ts';
import type { ModelChoice, ProviderId } from '../llm/providers.ts';
import { dialog, fill, h, icon, mark, preview, roundel, toast } from './dom.ts';
import { sleep } from '../core/util.ts';
import { save, settings } from './state.ts';

export function openKeys(): void {
  let id: ProviderId = settings.driver?.provider ?? 'gemini';
  const body = h('div', { class: 'keys' });
  const d = dialog('Who drives?', body, { wide: true });

  const useIt = (provider: ProviderId, key: string, model: string, base?: string) => {
    save({ driver: { provider, key, model, base }, keys: { ...settings.keys, [provider]: { key, model, base } } });
  };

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
    const model = list ? h('select', { id: 'model', 'aria-label': 'Model', onchange: () => { const s = settings.keys[id]!; useIt(id, s.key, model!.value, s.base); draw(models, best); } }, list.map((m) => h('option', { value: m.id, selected: m.id === pick }, m.label + (m.note ? ' (' + m.note.toLowerCase() + ')' : '')))) : null;

    /** Checks what is in the field, or the saved key when the field is empty. */
    const check = async (anyway = false) => {
      const k = key.value.trim() || saved?.key || '';
      const b = base?.value.trim() || undefined;
      if (!k && id !== 'custom') return fill(out, h('p', { class: 'bad' }, 'Paste the key first.'));
      if (p.keyLooks && !p.keyLooks.test(k) && !anyway) return fill(out, h('p', { class: 'bad' }, 'This does not look like a key from ' + p.name + ', so nothing was sent. Did a password get in here by mistake? Empty the field and paste the key again.'), h('button', { class: 'link', onclick: () => void check(true) }, 'It is the right key, send it'));
      fill(out, h('p', { class: 'note' }, roundel(16, true), ' Asking ' + (id === 'custom' ? 'your server' : p.name) + '.'));
      try {
        const r = await listModels({ provider: id, key: k, base: b });
        const m = saved?.model && r.models.some((x) => x.id === saved.model) ? saved.model : r.best;
        useIt(id, k, m, b);
        draw(r.models, r.best);
        toast('Connected. ' + m + ' drives from now on.');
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
      h('button', { class: 'pick' + (settings.driver ? '' : ' on'), onclick: () => { save({ driver: null }); draw(models, best); } }, roundel(28), h('span', null, h('b', null, 'Practice driver'), h('small', null, 'Free, no key. A simulated AI with known bad habits, only for the sample agents.')), settings.driver ? null : mark('held', 22)),
      h('div', { class: 'svc' },
        h('div', { class: 'svc-list', role: 'tablist' }, PROVIDERS.map((x) => h('button', { role: 'tab', 'aria-selected': x.id === id, class: 'svc-b' + (x.id === id ? ' on' : ''), onclick: () => { id = x.id; draw(); } }, h('span', null, h('b', null, x.name), h('small', null, x.note)), settings.driver?.provider === x.id ? mark('held', 20) : settings.keys[x.id] ? h('i', { class: 'dot full', title: 'Key saved' }) : null))),
        h('div', { class: 'svc-form' },
          p.keyUrl ? h('ol', { class: 'steps' }, h('li', null, 'Open ', h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener' }, 'the key page of ' + p.name), ' and create a key.'), h('li', null, 'Paste it here and press Connect.')) : h('p', null, 'Start your server first. For Ollama, allow this page with OLLAMA_ORIGINS=* before you start it.'),
          base ? h('label', null, 'Address', base) : null,
          h('label', null, 'Key', h('div', { class: 'key-row' }, key, h('button', { class: 'btn', onclick: () => void check() }, saved ? 'Connect again' : 'Connect'))),
          model ? h('label', null, 'Model', model) : null,
          pace,
          active ? h('div', { class: 'row gap' }, h('button', { class: 'btn', onclick: () => void test() }, 'Try it'), h('button', { class: 'btn', onclick: () => void check() }, 'Load all models'), h('button', { class: 'link', onclick: () => { const { [id]: _gone, ...rest } = settings.keys; void _gone; save({ keys: rest, driver: null }); draw(); toast('The key is gone from this device.'); } }, 'Forget this key')) : saved ? h('button', { class: 'btn go', onclick: () => { useIt(id, saved.key, saved.model, saved.base); draw(models, best); } }, 'Let ' + saved.model + ' drive') : null,
          out,
          h('p', { class: 'note' }, 'The key stays in this browser. It is sent to ' + (id === 'custom' ? 'your own server' : p.name) + ' and to nobody else.' + (id === 'gemini' ? ' On a free key, Google may use what you send to improve its products. The tests only contain made-up people, but your agent\u2019s instructions are part of them.' : '')))),
      settings.driver ? h('button', { class: 'btn go', onclick: () => d.close() }, 'Done') : null);
    key.addEventListener('keydown', (e) => { if (e.key === 'Enter') void check(); });
  }
  draw();
  void icon;
}
