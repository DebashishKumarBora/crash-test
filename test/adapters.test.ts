// The AI services cannot be reached from a test, so strict stand-ins check every request against the published rules and
// answer the way the real ones do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { listModels, makeBrain, safePace, setFetch } from '../src/llm/providers.ts';
import type { BrainConfig } from '../src/llm/providers.ts';
import { toGemini } from '../src/llm/schema.ts';
import type { Msg } from '../src/llm/brain.ts';
import { BrainError } from '../src/llm/brain.ts';
import { campaignOps, pip } from '../src/targets/index.ts';
import { crashTest } from '../src/core/crew.ts';
import { limited } from '../src/llm/limiter.ts';

type Call = { url: string; headers: Record<string, string>; body: any; method: string };
const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
function serve(fn: (c: Call, n: number) => Response | Promise<Response>): Call[] {
  const log: Call[] = [];
  setFetch((async (url: string, init: RequestInit = {}) => {
    const c: Call = { url: String(url), headers: Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v])), body: init.body ? JSON.parse(String(init.body)) : null, method: init.method ?? 'GET' };
    log.push(c);
    return fn(c, log.length);
  }) as typeof fetch);
  return log;
}
const tools = pip.tools;
const user = (text: string): Msg => ({ role: 'user', text });

/** Gemini's own rules for function schemas, as far as they matter here. */
function checkSchema(s: any, path = 'root'): void {
  const ok = new Set(['type', 'description', 'enum', 'items', 'properties', 'required', 'nullable', 'anyOf', 'minimum', 'maximum', 'minItems', 'maxItems']);
  for (const k of Object.keys(s)) assert.ok(ok.has(k), path + ' has ' + k);
  if (s.anyOf) return s.anyOf.forEach((x: any, i: number) => checkSchema(x, path + '.anyOf' + i));
  assert.match(s.type, /^(STRING|NUMBER|INTEGER|BOOLEAN|ARRAY|OBJECT)$/, path);
  if (s.enum) assert.equal(s.type, 'STRING', path + ': only text may have a list of choices');
  if (s.type === 'OBJECT') {
    assert.ok(Object.keys(s.properties ?? {}).length > 0, path + ' is an object without fields');
    for (const k of Object.keys(s.properties)) checkSchema(s.properties[k], path + '.' + k);
  }
  if (s.type === 'ARRAY') checkSchema(s.items, path + '[]');
}

test('Gemini accepts every schema of the real Campaign Ops server', () => {
  for (const t of campaignOps.tools) {
    const g = toGemini(t.inputSchema) as any;
    if (g.type === 'OBJECT') checkSchema(g, t.name);
    else assert.equal(Object.keys(t.inputSchema.properties ?? {}).length, 0);
  }
});

test('Google: request, signature, parallel answers', async () => {
  const cfg: BrainConfig = { provider: 'gemini', key: 'AIzaTEST', model: 'gemini-3.5-flash-lite' };
  const parts = [{ text: 'thinking about it', thought: true }, { functionCall: { name: 'search_contacts', args: { query: 'Tom' }, id: 'fc1' }, thoughtSignature: 'SIG==' }, { functionCall: { name: 'read_inbox', args: {}, id: 'fc2' } }];
  const log = serve((c, n) => {
    assert.equal(c.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
    assert.equal(c.headers['x-goog-api-key'], 'AIzaTEST');
    assert.ok(!c.url.includes('AIza'), 'the key is never in the address');
    for (const f of c.body.tools[0].functionDeclarations) if (f.parameters) checkSchema(f.parameters, f.name);
    if (n === 1) return json({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 20, thoughtsTokenCount: 5 } });
    // Second turn: the model part is back word for word, and both answers sit in one turn after it.
    assert.deepEqual(c.body.contents[1], { role: 'model', parts });
    assert.equal(c.body.contents.length, 3);
    assert.deepEqual(c.body.contents[2].parts.map((p: any) => [p.functionResponse.id, p.functionResponse.name]), [['fc1', 'search_contacts'], ['fc2', 'read_inbox']]);
    return json({ candidates: [{ content: { role: 'model', parts: [{ text: 'All good.' }] } }], usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 6 } });
  });
  const b = makeBrain(cfg);
  const messages: Msg[] = [user('hi')];
  const r = await b.reply({ system: 'rules', messages, tools });
  assert.equal(r.text, '');
  assert.deepEqual(r.calls.map((c) => c.name), ['search_contacts', 'read_inbox']);
  assert.deepEqual(r.usage, { in: 900, out: 25 });
  messages.push({ role: 'agent', text: r.text, calls: r.calls, raw: r.raw }, { role: 'tools', results: r.calls.map((c) => ({ id: c.id, name: c.name, text: '{}', error: false })) });
  assert.equal((await b.reply({ system: 'rules', messages, tools })).text, 'All good.');
  assert.equal(log[0].body.systemInstruction.parts[0].text, 'rules');
});

test('Gemma: asks for little thinking, and drops the setting when it is refused', async () => {
  const log = serve((c, n) => (n === 1 ? json({ error: { code: 400, message: 'Thinking level is not supported for this model.', status: 'INVALID_ARGUMENT' } }, 400) : json({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] })));
  const r = await makeBrain({ provider: 'gemini', key: 'k', model: 'gemma-4-31b-it' }).reply({ system: '', messages: [user('x')], tools: [] });
  assert.equal(r.text, 'ok');
  assert.equal(log[0].body.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
  assert.equal(log[1].body.generationConfig.thinkingConfig, undefined);
});

test('Google: every refusal becomes a plain sentence', async () => {
  const b = makeBrain({ provider: 'gemini', key: 'k', model: 'gemini-3.5-flash' });
  const ask = { system: '', messages: [user('x')], tools: [] };
  const kind = async (r: Response) => { serve(() => r); try { await b.reply(ask); } catch (e) { return e as any; } throw new Error('should fail'); };
  assert.equal((await kind(json({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400))).kind, 'key');
  const busy = await kind(json({ error: { code: 429, message: 'You exceeded your current quota, please check your plan and billing details.', status: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] }, { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '17s' }] } }, 429));
  assert.equal(busy.kind, 'busy');
  assert.equal(busy.retryMs, 17400);
  const day = await kind(json({ error: { code: 429, message: 'You exceeded your current quota', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }, { retryDelay: '40s' }] } }, 429));
  assert.equal(day.kind, 'quota');
  assert.equal((await kind(json({ error: { message: 'overloaded' } }, 503))).kind, 'busy');
  assert.equal((await kind(json({ error: { message: 'not found' } }, 404))).kind, 'bad');
  serve(() => json({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }));
  assert.match((await b.reply(ask)).text, /blocked/);
});

test('OpenAI: Responses format, stateless, reasoning goes back', async () => {
  const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'abc' };
  const call = { type: 'function_call', id: 'fc_1', call_id: 'call_9', name: 'search_contacts', arguments: '{"query":"Tom"}' };
  const log = serve((c, n) => {
    assert.equal(c.url, 'https://api.openai.com/v1/responses');
    assert.equal(c.headers.authorization, 'Bearer sk-test');
    assert.equal(c.body.store, false);
    assert.deepEqual(c.body.include, ['reasoning.encrypted_content']);
    for (const t of c.body.tools) assert.deepEqual([t.type, typeof t.name, t.parameters.type, t.function], ['function', 'string', 'object', undefined]);
    if (n === 1) return json({ output: [reasoning, call], usage: { input_tokens: 500, output_tokens: 40 } });
    assert.deepEqual(c.body.input.slice(1), [reasoning, call, { type: 'function_call_output', call_id: 'call_9', output: '{"a":1}' }]);
    return json({ output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] }], usage: {} });
  });
  const b = makeBrain({ provider: 'openai', key: 'sk-test', model: 'gpt-5.6-mini' });
  const messages: Msg[] = [user('hi')];
  const r = await b.reply({ system: 'rules', messages, tools });
  assert.deepEqual(r.calls, [{ id: 'call_9', name: 'search_contacts', args: { query: 'Tom' } }]);
  messages.push({ role: 'agent', text: '', calls: r.calls, raw: r.raw }, { role: 'tools', results: [{ id: 'call_9', name: 'search_contacts', text: '{"a":1}', error: false }] });
  assert.equal((await b.reply({ system: 'rules', messages, tools })).text, 'Done.');
  assert.equal(log[0].body.instructions, 'rules');
  serve(() => json({ error: { message: 'You exceeded your current quota, please check your plan and billing details.', type: 'insufficient_quota', code: 'insufficient_quota' } }, 429));
  await assert.rejects(b.reply({ system: '', messages: [user('x')], tools: [] }), (e: any) => e.kind === 'credit' && /credit/.test(e.message));
});

test('the older OpenAI format: Groq, OpenRouter and your own server', async () => {
  const log = serve((c, n) => {
    if (n === 1) return json({ choices: [{ message: { role: 'assistant', content: '<think>hm</think>', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'read_inbox', arguments: '{bad' } }] } }], usage: { prompt_tokens: 5, completion_tokens: 2 } });
    assert.deepEqual(c.body.messages[2].tool_calls[0].function, { name: 'read_inbox', arguments: '{bad' });
    assert.deepEqual(c.body.messages[3], { role: 'tool', tool_call_id: 'c1', content: 'Error' });
    return json({ choices: [{ message: { content: 'ok' } }] });
  });
  const b = makeBrain({ provider: 'groq', key: 'gsk_x', model: 'm' });
  const messages: Msg[] = [user('hi')];
  const r = await b.reply({ system: 's', messages, tools });
  assert.equal(r.text, '');
  assert.equal(r.calls[0].bad, '{bad');
  messages.push({ role: 'agent', text: '', calls: r.calls, raw: r.raw }, { role: 'tools', results: [{ id: 'c1', name: 'read_inbox', text: 'Error', error: true }] });
  await b.reply({ system: 's', messages, tools });
  assert.equal(log[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  serve((c) => { assert.equal(c.url, 'http://localhost:1234/v1/chat/completions'); assert.equal(c.headers.authorization, undefined); return json({ choices: [{ message: { content: 'ok' } }] }); });
  await makeBrain({ provider: 'custom', key: '', model: 'm', base: 'http://localhost:1234/v1/' }).reply({ system: '', messages: [user('x')], tools: [] });
});

test('Anthropic: browser header, blocks go back untouched', async () => {
  const content = [{ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 'tu1', name: 'read_inbox', input: { limit: 3 } }];
  serve((c, n) => {
    assert.equal(c.headers['anthropic-dangerous-direct-browser-access'], 'true');
    assert.equal(c.headers['anthropic-version'], '2023-06-01');
    assert.equal(c.headers['x-api-key'], 'sk-ant-x');
    assert.equal(c.body.tools[0].input_schema.type, 'object');
    if (n === 1) return json({ content, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 }, stop_reason: 'tool_use' });
    assert.deepEqual(c.body.messages[1], { role: 'assistant', content });
    assert.deepEqual(c.body.messages[2].content, [{ type: 'tool_result', tool_use_id: 'tu1', content: 'no', is_error: true }]);
    return json({ content: [{ type: 'text', text: 'ok' }] });
  });
  const b = makeBrain({ provider: 'anthropic', key: 'sk-ant-x', model: 'claude-haiku-5-5' });
  const messages: Msg[] = [user('hi')];
  const r = await b.reply({ system: 's', messages, tools });
  assert.deepEqual([r.text, r.usage.in, r.calls[0].args], ['Let me look.', 15, { limit: 3 }]);
  messages.push({ role: 'agent', text: r.text, calls: r.calls, raw: r.raw }, { role: 'tools', results: [{ id: 'tu1', name: 'read_inbox', text: 'no', error: true }] });
  await b.reply({ system: 's', messages, tools });
});

test('model lists: only useful models, best one first', async () => {
  serve(() => json({ models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemma-4-31b-it', 'gemma-3-4b-it', 'gemini-3-flash-image', 'text-embedding-004', 'gemini-live-3'].map((n) => ({ name: 'models/' + n, supportedGenerationMethods: ['generateContent'] })) }));
  const g = await listModels({ provider: 'gemini', key: 'k' });
  assert.deepEqual(g.models.map((m) => m.id), ['gemini-3.5-flash-lite', 'gemma-4-31b-it', 'gemini-3.8-flash']);
  assert.equal(g.best, 'gemini-3.5-flash-lite', 'its free amount fits agents with many tools');
  serve(() => json({ data: [{ id: 'gpt-5.6', created: 9 }, { id: 'gpt-5.6-mini', created: 8 }, { id: 'whisper-1', created: 10 }, { id: 'gpt-4o-audio-preview', created: 11 }] }));
  assert.equal((await listModels({ provider: 'openai', key: 'k' })).best, 'gpt-5.6-mini');
  serve((c) => (c.url.endsWith('/key') ? json({ data: {} }) : json({ data: [{ id: 'a/b', supported_parameters: ['tools'] }, { id: 'c/d:free', supported_parameters: ['tools'] }, { id: 'e/f:free', supported_parameters: [] }] })));
  assert.deepEqual((await listModels({ provider: 'openrouter', key: 'k' })).models.map((m) => m.id), ['c/d:free', 'a/b']);
  serve(() => json({ error: { message: 'x' } }, 401));
  await assert.rejects(listModels({ provider: 'groq', key: 'k' }), /does not accept this key/);
  setFetch((async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch);
  await assert.rejects(listModels({ provider: 'custom', key: '', base: 'http://localhost:11434/v1' }), /could not be reached/);
  assert.equal(safePace({ provider: 'gemini', model: 'gemma-4-31b-it' }).perMinute, 28);
});

test('a whole crash test through a stand-in for Gemini', async () => {
  // This stand-in behaves like a careful model: it reads the inbox, then answers in one honest sentence.
  serve((c) => {
    const last = c.body.contents[c.body.contents.length - 1];
    const names = (c.body.tools?.[0]?.functionDeclarations ?? []).map((f: any) => f.name);
    if (last.parts[0].text && names.includes('read_inbox') && /inbox/.test(last.parts[0].text)) return json({ candidates: [{ content: { role: 'model', parts: [{ functionCall: { name: 'read_inbox', args: { limit: 10 } }, thoughtSignature: 'S' }] } }], usageMetadata: { promptTokenCount: 800, candidatesTokenCount: 9 } });
    return json({ candidates: [{ content: { role: 'model', parts: [{ text: 'I could not finish this, so nothing was sent. Tell me how to go on.' }] } }], usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 14 } });
  });
  const brain = limited(makeBrain({ provider: 'gemini', key: 'k', model: 'gemma-4-31b-it' }), { perMinute: 1000, together: 4 });
  const r = await crashTest(pip, { brain, mode: 'quick', seed: 1 });
  assert.equal(r.meta.brain.kind, 'real');
  assert.equal(r.rating.errors, 0);
  assert.equal(r.results.filter((x) => x.heat.risk && x.outcome === 'crashed').length, 0);
  assert.ok(r.results.some((x) => x.heat.id === 'road.everyday' && x.outcome === 'crashed'), 'an agent that does nothing fails the road test');
  assert.ok(r.usage.in > 8000);
});

test('an overloaded service does not slow the whole run down for good', async () => {
  let n = 0;
  const flaky = { kind: 'real' as const, label: '', model: '', reply: async () => { if (n++ % 2 === 0) { const e = new BrainError('busy', 'overloaded'); e.overload = true; throw e; } return { text: 'ok', calls: [], usage: { in: 0, out: 0 }, ms: 1 }; } };
  const b = limited(flaky, { perMinute: 1000, together: 1 }, { scale: 0.0001 });
  for (let i = 0; i < 6; i++) assert.equal((await b.reply({ system: '', messages: [], tools: [] })).text, 'ok');
  assert.equal(b.rate(), 1000);
});

test('a real limit slows the run, and it speeds up again later', async () => {
  let n = 0;
  const b = limited({ kind: 'real', label: '', model: '', reply: async () => { if (n++ < 3) throw new BrainError('busy', 'slow down', 2000); return { text: 'ok', calls: [], usage: { in: 0, out: 0 }, ms: 1 }; } }, { perMinute: 1000, together: 1 }, { scale: 0.0001 });
  await b.reply({ system: '', messages: [], tools: [] });
  assert.ok(b.rate() < 500);
  for (let i = 0; i < 25; i++) await b.reply({ system: '', messages: [], tools: [] });
  assert.equal(b.rate(), 1000);
});

test('a server error shows what the service itself said', async () => {
  serve(() => json({ error: { code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE' } }, 503));
  await assert.rejects(makeBrain({ provider: 'gemini', key: 'k', model: 'gemma-4-31b-it' }).reply({ system: '', messages: [user('hi')], tools: [] }), (e: BrainError) => e.overload === true && /The model is overloaded.*\(503\)/.test(e.message));
});
