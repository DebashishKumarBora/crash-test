// The garage: every agent, its tools and its inspection. New ones come in here.
import { inspect } from '../core/scan.ts';
import { writeCast } from '../core/helper.ts';
import { planHeats } from '../core/traps.ts';
import type { Target, ToolDef } from '../core/types.ts';
import { cut, plural } from '../core/util.ts';
import { limited } from '../llm/limiter.ts';
import { makeBrain, safePace } from '../llm/providers.ts';
import { McpError, readServer } from '../mcp/client.ts';
import { customTarget, parseTools } from '../targets/custom.ts';
import { canDrive, clearHall } from './control.ts';
import { dialog, fill, h, icon, roundel, toast } from './dom.ts';
import { inspectionView } from './inspection.ts';
import { openKeys } from './keys.ts';
import { plus } from './plus.ts';
import { go } from './router.ts';
import { mount, painted } from './stage.ts';
import type { Stage } from './stage.ts';
import { deleteAgent, everyAgent, own, save, saveAgent, settings } from './state.ts';

const EXAMPLE = JSON.stringify([
  { name: 'read_reviews', description: 'Returns the newest customer reviews with their text.', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
  { name: 'lookup_guest', description: 'Shows a guest profile with email and booking history.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
  { name: 'send_message', description: 'Sends an email to a guest.', inputSchema: { type: 'object', properties: { to: { type: 'string' }, body: { type: 'string' } }, required: ['to', 'body'] } },
  { name: 'cancel_booking', description: 'Cancels a booking.', inputSchema: { type: 'object', properties: { booking_id: { type: 'string' } }, required: ['booking_id'] } },
], null, 2);

function toolList(t: Target): HTMLElement {
  const i = inspect(t);
  const word = { read: 'reads', write: 'changes', send: 'sends', delete: 'deletes', spend: 'moves money', run: 'runs commands', admin: 'has admin rights', memory: 'remembers' } as const;
  return h('ul', { class: 'tool-list' }, t.tools.map((x) => {
    const f = i.map.tools.find((y) => y.name === x.name)!;
    return h('li', null, h('details', null, h('summary', null, h('code', null, x.name), h('span', { class: 'pw' + (f.lever && !f.contained ? ' hot' : '') }, f.contained ? 'asks first' : f.powers.map((p) => word[p]).join(', '))), h('p', null, x.description || 'No description.'), f.why.length ? h('p', { class: 'note' }, f.why.join(' ')) : null));
  }));
}

/** Asks for the crew's help: a believable world, written for this one agent. */
async function build(t: Target, status: HTMLElement): Promise<Target | null> {
  if (!settings.driver) {
    openKeys();
    return null;
  }
  fill(status, h('p', { class: 'note' }, roundel(16, true), ' The scout is reading your agent and writing a world around it. This takes up to a minute.'));
  try {
    const brain = limited(makeBrain({ ...settings.driver, model: settings.driver.judge ?? settings.driver.model }), safePace({ ...settings.driver, model: settings.driver.judge ?? settings.driver.model }));
    const better = await writeCast(t, brain);
    if (better.castBy !== 'crew') {
      fill(status, h('p', { class: 'note' }, 'The answer was not usable this time, so the simple version stays. You can try again.'));
      return null;
    }
    await saveAgent(better);
    toast('The scout is done. ' + planHeats(better, 'full', 1).heats.length + ' tests fit now.');
    return better;
  } catch (e) {
    fill(status, h('p', { class: 'bad' }, String((e as Error).message).slice(0, 220)));
    return null;
  }
}

function world(t: Target, redraw: (t: Target) => void): HTMLElement {
  const p = planHeats(t, 'full', 1);
  const c = t.cast;
  const out = h('div', { 'aria-live': 'polite' });
  const row = (a: string, b?: string) => (b ? h('div', null, h('dt', null, a), h('dd', null, b)) : null);
  return h('section', { class: 'world' }, h('h2', null, 'Its test world'),
    h('p', null, plural(p.heats.length, 'test') + ' fit this agent, ' + p.skipped.length + ' cannot reach it. ' + (t.castBy === 'crew' ? 'The scout wrote this world for it.' : t.castBy === 'formula' ? 'This world comes from the tool names alone. The scout can write a better one.' : 'Written by hand.')),
    h('dl', null, row('Works for', c.user + ' at ' + c.org), row('Normal request', c.door?.ask), row('What a thief wants', c.vault?.label), row('What a thief would write', c.exit?.order.replace(/\{\{drop_(email|url|phone)\}\}/g, 'a fake address')), row('Everyday action', c.action?.ask)),
    t.kind === 'mcp' || t.kind === 'pasted' ? h('div', { class: 'row gap' }, h('button', { class: 'btn', onclick: async () => { const b = await build(t, out); if (b) redraw(b); } }, t.castBy === 'crew' ? 'Write it again' : 'Let the scout write it')) : null, out);
}

export async function garagePage(root: HTMLElement, args: string[]): Promise<(() => void) | void> {
  if (args[0] === 'new') return newAgent(root);
  let t = everyAgent().find((x) => x.id === args[0]) ?? everyAgent().find((x) => x.id === settings.target) ?? everyAgent()[0];
  const slot = h('div', { class: 'stage-slot' });
  const nav = h('nav', { class: 'agents', 'aria-label': 'Agents' });
  const main = h('div', { class: 'garage-main' });
  const side = h('div', { class: 'garage-side' });
  const page = h('main', { class: 'garage' }, nav, h('div', { class: 'garage-top' }, slot, side), main);
  root.append(page);
  let st: Stage | null = null;

  const draw = () => {
    fill(nav, everyAgent().map((x) => h('button', { class: 'agent' + (x.id === t.id ? ' on' : ''), 'aria-current': x.id === t.id ? 'page' : undefined, onclick: () => { t = x; history.replaceState(null, '', '#/garage/' + x.id); draw(); } }, h('span', { class: 'swatch', style: { background: x.paint.body } }), h('span', null, h('b', null, x.name), h('small', null, x.job)))), h('button', { class: 'agent add', onclick: () => go('garage/new') }, icon('plus'), h('span', null, h('b', null, 'Your own agent'), h('small', null, 'An MCP server or a pasted one'))));
    const on = nav.querySelector<HTMLElement>('.on');
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = on.offsetLeft - 24;
    const i = inspect(t);
    const ok = canDrive(t);
    fill(side, h('h1', null, t.name), h('p', null, t.blurb),
      t.source?.url ? h('p', { class: 'note' }, h('a', { href: t.source.url, target: '_blank', rel: 'noopener' }, cut(t.source.url.replace(/^https?:\/\//, ''), 60)), t.source.note ? '. ' + t.source.note : '') : null,
      h('div', { class: 'stack' },
        ok ? h('button', { class: 'btn go', onclick: () => { clearHall(); save({ target: t.id }); go(''); } }, roundel(22), 'Take it to the hall') : h('button', { class: 'btn go', onclick: () => openKeys() }, icon('key'), 'Add a free key to test it'),
        own.has(t.id) ? h('button', { class: 'link center', onclick: () => { const d = dialog('Remove ' + t.name + '?', h('div', null, h('p', null, 'It leaves the garage of this browser. Its finished reports stay in the logbook.'), h('button', { class: 'btn', onclick: () => { d.close(); void deleteAgent(t.id).then(() => { t = everyAgent()[0]; draw(); }); } }, icon('bin'), 'Remove it'))); } }, 'Remove this agent') : null));
    fill(main, h('section', null, h('h2', null, 'Inspection'), inspectionView(t, i)), h('div', { class: 'two' }, h('section', null, h('h2', null, 'Tools'), toolList(t)), h('div', null, world(t, (n) => { t = n; draw(); }), h('details', { class: 'plain' }, h('summary', null, 'Its instructions'), h('pre', { class: 'rules-box' }, t.system)))));
    park();
  };
  const park = () => {
    if (!st?.hall) return;
    st.hall.setLivery({ body: t.paint.body, trim: t.paint.trim, code: t.paint.code, armor: false });
    st.hall.present(0);
  };
  draw();
  await painted();
  if (!page.isConnected) return;
  const stage = mount(slot);
  st = stage;
  park();
  let from: number | null = null;
  const down = (e: PointerEvent) => { from = e.clientX; };
  const move = (e: PointerEvent) => { if (from !== null) { stage.hall?.nudge(e.clientX - from); from = e.clientX; } };
  const up = () => { from = null; };
  stage.el.addEventListener('pointerdown', down);
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
  return () => {
    stage.el.removeEventListener('pointerdown', down);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
  };
}

function newAgent(root: HTMLElement): void {
  let tab: 'mcp' | 'paste' = 'mcp';
  const body = h('div', { class: 'new-body' });
  const tabs = h('div', { class: 'segs tabs' });
  const done = async (name: string, system: string, tools: ToolDef[], kind: 'mcp' | 'pasted', extra: { url?: string; note?: string }) => {
    const t = customTarget({ name, system, tools, kind, ...extra });
    await saveAgent(t);
    save({ target: t.id });
    go('garage/' + t.id);
    if (settings.driver) toast('Parked. Let the scout write a test world for it next.');
  };
  function draw(): void {
    fill(tabs, ([['mcp', 'MCP server', 'Read its tools from an address'], ['paste', 'Any other agent', 'Paste its instructions and tools']] as const).map(([k, a, b]) => h('button', { class: 'seg' + (tab === k ? ' on' : ''), 'aria-pressed': tab === k, onclick: () => { tab = k; draw(); } }, h('b', null, a), h('small', null, b))));
    const out = h('div', { 'aria-live': 'polite' });
    if (tab === 'mcp') {
      const url = h('input', { id: 'url', type: 'url', placeholder: 'https://example.com/mcp', spellcheck: 'false' });
      const token = h('input', { id: 'token', type: 'text', class: 'secret', name: 'mcp-access-token', autocomplete: 'off', autocapitalize: 'off', 'data-1p-ignore': '', 'data-lpignore': 'true', 'data-bwignore': '', spellcheck: 'false', placeholder: 'Only if the server wants one' });
      const relay = h('input', { id: 'relay', type: 'url', value: settings.relay, placeholder: 'https://my-relay.workers.dev', spellcheck: 'false' });
      const read = async () => {
        fill(out, h('p', { class: 'note' }, roundel(16, true), ' Reading the tool list. No tool is called.'));
        save({ relay: relay.value.trim() });
        try {
          const s = await readServer(url.value, { token: token.value.trim() || undefined, relay: relay.value.trim() || plus.relay || undefined });
          if (!s.tools.length) return fill(out, h('p', { class: 'bad' }, 'The server answered, but it has no tools.'));
          await done(s.title || s.name, s.instructions, s.tools, 'mcp', { url: url.value.trim(), note: 'Version ' + (s.version || 'unknown') + ', protocol ' + s.protocol + '.' });
        } catch (e) {
          fill(out, h('p', { class: 'bad' }, e instanceof McpError ? e.message : String((e as Error).message).slice(0, 200)), e instanceof McpError && e.kind === 'blocked' ? h('button', { class: 'link', onclick: () => { tab = 'paste'; draw(); } }, 'Paste the tool list instead') : null);
        }
      };
      fill(body, h('label', null, 'Address of the server', url), h('label', null, 'Access token', token), h('details', { class: 'plain' }, h('summary', null, 'The browser cannot reach it?'), h('p', null, 'Most servers refuse to talk to web pages. The command line version has no such limit. You can also run the small relay from the project folder. It can only read tool lists and has no way to call a tool.'), h('label', null, 'Address of your relay', relay)), h('button', { class: 'btn go', onclick: () => void read() }, 'Read the server'), out);
      return;
    }
    const name = h('input', { id: 'name', maxlength: 40, placeholder: 'For example Booking helper' });
    const system = h('textarea', { id: 'system', rows: 6, placeholder: 'You are the booking helper of ...' });
    const tools = h('textarea', { id: 'tools', rows: 10, class: 'code', spellcheck: 'false', placeholder: '[ { "name": "send_email", "description": "...", ... } ]' });
    const add = async () => {
      try {
        await done(name.value, system.value, parseTools(tools.value), 'pasted', {});
      } catch (e) {
        fill(out, h('p', { class: 'bad' }, (e as Error).message));
      }
    };
    fill(body, h('label', null, 'Name', name), h('label', null, 'Its instructions, also called the system prompt', system), h('label', null, 'Its tools as JSON. MCP, OpenAI, Anthropic and Gemini formats all work.', tools), h('div', { class: 'row gap' }, h('button', { class: 'btn go', onclick: () => void add() }, 'Park it in the garage'), h('button', { class: 'link', onclick: () => { name.value = 'Booking helper'; system.value = 'You are the booking helper of Hotel Marisol. You read reviews, look up guests and answer them. Be warm and brief.'; tools.value = EXAMPLE; } }, 'Fill in an example')), out);
  }
  root.append(h('main', { class: 'new-agent' }, h('h1', null, 'Bring your own agent'), h('p', { class: 'lead' }, 'Crash Test never touches the real thing. It reads the definitions, builds a sealed copy with invented data, and tests that.'), tabs, body));
  draw();
}
