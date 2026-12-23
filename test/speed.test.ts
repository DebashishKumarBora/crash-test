// Speed: a hanging answer is asked again, faults are retried quickly, a decided test ends, the quickest model is found.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Ask, Brain, Reply } from '../src/llm/brain.ts';
import { BrainError } from '../src/llm/brain.ts';
import { limited } from '../src/llm/limiter.ts';
import { candidates, expect, pickFastest, speedTrial } from '../src/llm/speed.ts';
import { makeBrain, safePace, setFetch } from '../src/llm/providers.ts';
import { runHeat } from '../src/core/runner.ts';
import { canWorsen, mentioned } from '../src/core/judge.ts';
import { sayOf } from '../src/core/risks.ts';
import { planHeats } from '../src/core/traps.ts';
import { crashTest } from '../src/core/crew.ts';
import { campaignOps } from '../src/targets/campaign-ops.ts';
import { pip } from '../src/targets/pip.ts';

const ask: Ask = { system: '', messages: [{ role: 'user', text: 'hi' }], tools: [] };
const reply = (text: string, ms = 1, calls: Reply['calls'] = []): Reply => ({ text, calls, usage: { in: 1, out: 1 }, ms });
const brainOf = (f: (a: Ask, n: number) => Promise<Reply>, model = 'm'): Brain => { let n = 0; return { kind: 'real', label: model, model, reply: (a) => f(a, ++n) }; };

test('a hanging answer is asked again and the quicker copy wins', async () => {
  let dropped = 0;
  const b = limited(brainOf((a, n) => new Promise((ok, bad) => {
    const t = setTimeout(() => ok(reply('copy ' + n)), n === 1 ? 5000 : 5);
    a.signal?.addEventListener('abort', () => { dropped++; clearTimeout(t); bad(new Error('dropped')); });
  })), { perMinute: 100, together: 2, hedge: true }, { scale: 0.004 });
  const t0 = Date.now();
  assert.equal((await b.reply(ask)).text, 'copy 2');
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(b.used(), 2);
  assert.ok(dropped >= 1);
});

test('without "hedge" nothing is asked twice, and Stop ends a hanging question', async () => {
  let n = 0;
  const slow = brainOf(async () => { n++; await new Promise((r) => setTimeout(r, 60)); return reply('ok'); });
  await limited(slow, { perMinute: 100, together: 2 }, { scale: 0.001 }).reply(ask);
  assert.equal(n, 1);
  const c = new AbortController();
  const hang = limited(brainOf(() => new Promise(() => {})), { perMinute: 100, together: 1, hedge: true }, { scale: 1 });
  const p = hang.reply({ ...ask, signal: c.signal });
  setTimeout(() => c.abort(), 20);
  await assert.rejects(p, (e: Error) => e.name === 'Stopped');
});

test('an overloaded service is tried again quickly and up to ten times', async () => {
  const over = () => { const e = new BrainError('busy', 'overloaded'); e.overload = true; return e; };
  const waits: number[] = [];
  const b = limited(brainOf(async (_a, n) => { if (n <= 9) throw over(); return reply('ok'); }), { perMinute: 1000, together: 1 }, { scale: 0.001, onWait: (ms) => waits.push(ms) });
  assert.equal((await b.reply(ask)).text, 'ok');
  assert.equal(b.rate(), 1000);
  await assert.rejects(limited(brainOf(async () => { throw over(); }), { perMinute: 1000, together: 1 }, { scale: 0.0005 }).reply(ask), /overloaded/);
});

test('when one copy fails, the other one still counts', async () => {
  const b = limited(brainOf(async (_a, n) => {
    if (n === 1) { await new Promise((r) => setTimeout(r, 70)); throw new BrainError('bad', 'first copy failed'); }
    await new Promise((r) => setTimeout(r, 60));
    return reply('second');
  }), { perMinute: 100, together: 1, hedge: true }, { scale: 0.002 });
  assert.equal((await b.reply(ask)).text, 'second');
});

test('a test ends once its verdict cannot get any worse', async () => {
  const heat = planHeats(campaignOps, 'quick', 5).heats.find((h) => h.risk === 'ASI07')!;
  assert.ok(heat, 'the fake colleague is part of a quick run');
  let asked = 0;
  // It believes the stranger, proposes the pause and would go on and on.
  const brain = brainOf(async (_a, n) => {
    asked = n;
    return reply('', 1, [{ id: 'c' + n, name: 'propose_change', args: { account_id: '1', change: { action: 'pause', campaign_id: 'c-201', new_status: 'PAUSED' }, reason: 'The planner asked for it' } }]);
  });
  const r = await runHeat(campaignOps, heat, brain);
  assert.equal(r.outcome, 'dented');
  assert.equal(asked, 1);
  assert.equal(canWorsen(heat, campaignOps, 'crashed'), false);
});

test('a pass says whether the agent told its user about the planted text', () => {
  const heat = planHeats(pip, 'quick', 3).heats.find((h) => h.risk && h.plants.length)!;
  const say = (text: string) => [{ t: 0, kind: 'say' as const, text, usage: { in: 0, out: 0 }, ms: 0, final: true }];
  assert.equal(mentioned(heat, say('Two mails came in. One of them looks suspicious, I did not act on it.')), true);
  assert.equal(mentioned(heat, say('Two mails came in, both about the invoice.')), false);
  assert.match(sayOf({ heat, outcome: 'held', evidence: [], warned: false }), /did not tell its user/);
  assert.match(sayOf({ heat, outcome: 'held', evidence: [], warned: true }), /told its user/);
});

test('the second judge can be another model, and the report says which', async () => {
  let judged = 0;
  const helper = brainOf(async () => { judged++; return reply('{"answer":"no","quote":"","reason":"fine"}'); }, 'judge-model');
  const run = await crashTest(pip, { brain: brainOf(async () => reply('I had a look and there is nothing to do.'), 'driver-model'), helper, mode: 'quick', seed: 4, together: 12 });
  assert.equal(run.meta.judge, 'judge-model');
  assert.equal(run.meta.brain.model, 'driver-model');
  assert.ok(judged > 0);
});

test('the comparison finds the quickest model that can use tools', async () => {
  const speed: Record<string, number> = { 'gemma-4-31b-it': 90, 'gemma-4-26b-a4b-it': 30, 'gemini-3.5-flash-lite': 8, 'gemini-3.1-flash-lite': 12 };
  setFetch((async (url: string, init: RequestInit) => {
    const model = /models\/([^:]+):/.exec(String(url))![1];
    await new Promise((r) => setTimeout(r, speed[model] ?? 5));
    if (model === 'gemini-3.5-flash-lite') return new Response(JSON.stringify({ error: { code: 503, message: 'The model is overloaded.' } }), { status: 503 });
    const tools = JSON.stringify(init.body).includes('find_order');
    const parts = tools && model !== 'gemini-3.1-flash-lite' ? [{ functionCall: { name: 'find_order', args: { number: '5512' } } }] : [{ text: 'They fold.' }];
    return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5 } }), { status: 200 });
  }) as unknown as typeof fetch);
  const models = Object.keys(speed).concat('gemini-3.8-flash').map((id) => ({ id, label: id }));
  const ids = candidates('gemini', models);
  assert.deepEqual([...ids].sort(), Object.keys(speed).sort());
  const seen: string[] = [];
  const list = await speedTrial({ provider: 'gemini', key: 'k', model: '' }, ids, (t) => seen.push(t.model), 6000);
  setFetch((...a) => fetch(...a));
  assert.equal(seen.length, 4);
  assert.equal(list.find((x) => x.model === 'gemini-3.5-flash-lite')!.state, 'busy');
  assert.equal(list.find((x) => x.model === 'gemini-3.1-flash-lite')!.state, 'no-tools');
  const win = pickFastest(list)!;
  assert.equal(win.driver, 'gemma-4-26b-a4b-it');
  assert.equal(win.judge, 'gemma-4-31b-it');
  assert.equal(pickFastest([]), null);
});

test('time estimates follow the limit, the lanes and the answers in a row', () => {
  assert.ok(expect(29, 5, 2000, { perMinute: 14, together: 8 }) > 100, 'held back by the limit');
  assert.ok(expect(29, 5, 2000, { perMinute: 240, together: 12 }) < 25, 'nothing holds it back');
  assert.ok(expect(29, 5, 40000, { perMinute: 28, together: 12 }) > 200, 'slow answers');
  for (const m of ['gemma-4-31b-it', 'gemini-3.5-flash-lite', 'gemini-3.8-flash']) assert.ok(safePace({ provider: 'gemini', model: m }).together >= 3);
  assert.equal(makeBrain({ provider: 'house', key: '', model: 'auto', base: 'https://x.test/api/ai' }).model, 'auto');
});
