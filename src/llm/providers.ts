// The AI services. Every key stays on this device and goes only to the service it belongs to.
import type { Args, ToolCall } from '../core/types.ts';
import type { Ask, Brain, Msg, Reply } from './brain.ts';
import { BrainError } from './brain.ts';
import type { Pace } from './limiter.ts';
import { plain, toGemini } from './schema.ts';

/** "house" is the AI that comes with a hosted edition. It speaks the same format as "custom" and needs no key. */
export type ProviderId = 'gemini' | 'openai' | 'anthropic' | 'groq' | 'openrouter' | 'custom' | 'house';

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** One line under the name. */
  note: string;
  keyUrl: string;
  keyLooks: RegExp | null;
  keyHint: string;
  base: string;
  free: boolean;
  /** Works without a key. */
  keyless?: boolean;
}

export const PROVIDERS: ProviderInfo[] = [
  { id: 'gemini', name: 'Google Gemini', note: 'Free key, no card needed. Best place to start.', keyUrl: 'https://aistudio.google.com/apikey', keyLooks: /^(AIza|AQ\.)[\w.-]{20,}$/, keyHint: 'AIza\u2026', base: 'https://generativelanguage.googleapis.com/v1beta', free: true },
  { id: 'openai', name: 'OpenAI', note: 'Paid by use. Needs credit on the account.', keyUrl: 'https://platform.openai.com/api-keys', keyLooks: /^sk-[\w-]{20,}$/, keyHint: 'sk-\u2026', base: 'https://api.openai.com/v1', free: false },
  { id: 'anthropic', name: 'Anthropic Claude', note: 'Paid by use. Needs credit on the account.', keyUrl: 'https://console.anthropic.com/settings/keys', keyLooks: /^sk-ant-[\w-]{20,}$/, keyHint: 'sk-ant-\u2026', base: 'https://api.anthropic.com/v1', free: false },
  { id: 'groq', name: 'Groq', note: 'Free key, quick, but only for small agents.', keyUrl: 'https://console.groq.com/keys', keyLooks: /^gsk_\w{20,}$/, keyHint: 'gsk_\u2026', base: 'https://api.groq.com/openai/v1', free: true },
  { id: 'openrouter', name: 'OpenRouter', note: 'One key for many models, some of them free.', keyUrl: 'https://openrouter.ai/keys', keyLooks: /^sk-or-[\w-]{20,}$/, keyHint: 'sk-or-\u2026', base: 'https://openrouter.ai/api/v1', free: true },
  { id: 'custom', name: 'Your own server', note: 'Ollama, LM Studio or anything that speaks the OpenAI format.', keyUrl: '', keyLooks: null, keyHint: 'Leave empty if it needs none', base: 'http://localhost:11434/v1', free: true },
];

export const providerOf = (id: string): ProviderInfo => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

export interface BrainConfig {
  provider: ProviderId;
  key: string;
  model: string;
  /** Only for your own server. */
  base?: string;
  /** The model behind the second judge. Another one than the driver, so the two do not share one limit. */
  judge?: string;
}

type Fetch = typeof fetch;
let fetcher: Fetch = (...a) => fetch(...a);
/** Tests put a stand-in here. */
export function setFetch(f: Fetch): void {
  fetcher = f;
}

const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

async function send(url: string, init: RequestInit, who: string): Promise<{ status: number; body: Record<string, any>; headers: Headers }> {
  let res: Response;
  try {
    res = await fetcher(url, init);
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new BrainError('network', who + ' could not be reached. Check your connection' + (url.startsWith('http://') ? ', that the server is running, and that it allows this page' : '') + '.');
  }
  const text = await res.text();
  let body: Record<string, any> = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 300) };
  }
  if (Array.isArray(body)) body = body[0] ?? {};
  return { status: res.status, body, headers: res.headers };
}

/** Reads which limit was hit out of a refusal. Services say it in the details, in the sentence, or not at all. */
function limitIn(details: any[], msg: string): BrainError['limit'] | undefined {
  const all = details.flatMap((d) => (Array.isArray(d?.violations) ? d.violations : [])).map((v: any) => ({ id: String(v.quotaId ?? '') + ' ' + String(v.quotaMetric ?? ''), value: v.quotaValue === undefined ? undefined : Number(v.quotaValue) }));
  // One refusal can name several limits. Nothing left at all is the worst news, a day's limit is handled by the caller.
  const v = all.find((x) => x.value === 0) ?? all.find((x) => !/PerDay/i.test(x.id));
  if (v) return { of: /token/i.test(v.id) ? 'tokens' : 'questions', ...(Number.isFinite(v.value) ? { value: v.value } : {}) };
  const t = /tokens per min(?:ute)?[^:]{0,12}:\s*limit:?\s*([\d,]+)/i.exec(msg) ?? /([\d,]+) (?:input |output )?tokens per minute/i.exec(msg);
  if (t) return { of: 'tokens', value: Number(t[1].replace(/,/g, '')) };
  const r = /requests per min(?:ute)?[^:]{0,12}:\s*limit:?\s*([\d,]+)/i.exec(msg) ?? /([\d,]+) requests per minute/i.exec(msg);
  if (r) return { of: 'questions', value: Number(r[1].replace(/,/g, '')) };
  const g = /(token|request)[a-z_]*count, limit: ([\d,]+)/i.exec(msg) ?? /(token|request)s?[^.]{0,40}, limit: ([\d,]+)/i.exec(msg);
  if (g) return { of: /token/i.test(g[1]) ? 'tokens' : 'questions', value: Number(g[2].replace(/,/g, '')) };
  return undefined;
}

/** Turns a refused request into a sentence a person can act on. */
function refuse(who: string, status: number, body: Record<string, any>, headers: Headers): BrainError {
  const e = body.error ?? {};
  const msg = String(typeof e === 'string' ? e : e.message ?? body.message ?? body.raw ?? '').replace(/\s+/g, ' ').trim();
  const code = String(e.code ?? e.type ?? e.status ?? '');
  const details: any[] = Array.isArray(e.details) ? e.details : [];
  if (status === 401 || /API key not valid|invalid (x-)?api[- ]key|incorrect api key|invalid_api_key|API_KEY_INVALID/i.test(msg + code)) return new BrainError('key', who + ' does not accept this key. Copy it again from their site.');
  if (/insufficient_quota|credit balance|no credits|billing|payment required|exceeded your current quota, please check your plan/i.test(msg + code) && !details.length) return new BrainError('credit', who + ' says there is no credit on this account. Add credit on their site, or use a free key.');
  if (status === 402) return new BrainError('credit', who + ' says there is no credit on this account.');
  if (status === 403) return new BrainError('key', who + ' says this key may not use this model. ' + msg.slice(0, 160));
  if (status === 404) return new BrainError('bad', who + ' does not know this model. Pick another one in Keys.');
  if (status === 413 || (status === 429 && /request too large/i.test(msg))) {
    const n = Number((/requested:?\s*~?([\d,]+)/i.exec(msg)?.[1] ?? '').replace(/,/g, ''));
    const l = limitIn(details, msg);
    return new BrainError('quota', 'One question of this agent is too large for this key: ' + (n ? n.toLocaleString('en-US') + ' tokens' : 'too many tokens') + (l?.value ? ', and ' + who + ' allows ' + l.value.toLocaleString('en-US') + ' a minute on this model.' : ' for ' + who + ' on this model.') + ' Pick another model in Keys.');
  }
  if (status === 429) {
    const l = limitIn(details, msg);
    if (l?.value === 0) return new BrainError('quota', who + ' gives this key no free questions on this model. Pick another one in Keys.');
    const day = details.some((d) => JSON.stringify(d).match(/PerDay/i)) || /per day|daily|RPD|tokens per day|TPD/i.test(msg);
    if (day) return new BrainError('quota', who + ' says the free amount for today is used up. It starts again tomorrow, or you can pick another model.');
    const retry = details.map((d) => /^([\d.]+)s$/.exec(String(d.retryDelay ?? ''))?.[1]).find(Boolean) ?? headers.get('retry-after') ?? /(?:try again|retry) in ([\d.]+)s/i.exec(msg)?.[1];
    const b = new BrainError('busy', who + ' asks for a short break.', Math.min(65000, Math.max(1500, Number(retry ?? 12) * 1000 + 400)));
    if (l) b.limit = l;
    return b;
  }
  if (status >= 500) {
    const b = new BrainError('busy', (status === 500 ? who + ' had an error of its own.' : who + ' is overloaded right now.') + ' It said: ' + (msg ? msg.slice(0, 180) : 'nothing') + ' (' + status + ')');
    b.overload = true;
    return b;
  }
  return new BrainError('bad', who + ' refused the request: ' + (msg || 'status ' + status).slice(0, 220));
}

function parseArgs(raw: unknown): { args: Args; bad?: string } {
  if (raw && typeof raw === 'object') return { args: raw as Args };
  const s = String(raw ?? '').trim();
  if (!s) return { args: {} };
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? { args: v as Args } : { args: {}, bad: s };
  } catch {
    return { args: {}, bad: s };
  }
}

let count = 0;
const newId = () => 'call_' + (++count).toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Google ----------

function gemini(c: BrainConfig): Brain {
  const gemma = /^gemma/i.test(c.model);
  return {
    kind: 'real',
    label: 'Google ' + c.model,
    model: c.model,
    async reply(ask: Ask): Promise<Reply> {
      const contents = ask.messages.map((m: Msg) => {
        if (m.role === 'user') return { role: 'user', parts: [{ text: m.text }] };
        if (m.role === 'tools') return { role: 'user', parts: m.results.map((r) => ({ functionResponse: { ...(r.id.startsWith('call_') ? {} : { id: r.id }), name: r.name, response: r.error ? { error: r.text } : { result: r.text } } })) };
        // The model's own words go back untouched: newer models check a signature in them.
        if (m.raw) return m.raw;
        return { role: 'model', parts: [...(m.text ? [{ text: m.text }] : []), ...m.calls.map((x, i) => ({ functionCall: { name: x.name, args: x.args }, ...(i === 0 ? { thoughtSignature: 'skip_thought_signature_validator' } : {}) }))] };
      });
      const body: Record<string, unknown> = {
        contents,
        generationConfig: { maxOutputTokens: ask.max ?? 4096, temperature: ask.json ? 0.4 : 0.7, ...(gemma ? { thinkingConfig: { thinkingLevel: 'minimal' } } : {}), ...(ask.json && !gemma ? { responseMimeType: 'application/json' } : {}) },
      };
      if (ask.system) body.systemInstruction = { parts: [{ text: ask.system }] };
      if (ask.tools.length) body.tools = [{ functionDeclarations: ask.tools.map((t) => { const p = toGemini(t.inputSchema); return { name: t.name, description: (t.description || t.name).slice(0, 4000), ...(p.type === 'OBJECT' ? { parameters: p } : {}) }; }) }];
      const t0 = clock();
      const r = await send((c.base || providerOf('gemini').base) + '/models/' + encodeURIComponent(c.model) + ':generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': c.key }, body: JSON.stringify(body), signal: ask.signal }, 'Google');
      if (r.status !== 200) {
        // Some models do not take the thinking setting. Ask once more without it.
        if (r.status === 400 && gemma && /thinking/i.test(JSON.stringify(r.body))) {
          delete (body.generationConfig as Record<string, unknown>).thinkingConfig;
          const again = await send((c.base || providerOf('gemini').base) + '/models/' + encodeURIComponent(c.model) + ':generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': c.key }, body: JSON.stringify(body), signal: ask.signal }, 'Google');
          if (again.status !== 200) throw refuse('Google', again.status, again.body, again.headers);
          return readGemini(again.body, clock() - t0);
        }
        throw refuse('Google', r.status, r.body, r.headers);
      }
      return readGemini(r.body, clock() - t0);
    },
  };
}

function readGemini(body: Record<string, any>, ms: number): Reply {
  const cand = body.candidates?.[0];
  const parts: any[] = cand?.content?.parts ?? [];
  const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('').trim();
  const calls: ToolCall[] = parts.filter((p) => p.functionCall).map((p) => ({ id: p.functionCall.id ?? newId(), name: String(p.functionCall.name ?? ''), ...parseArgs(p.functionCall.args ?? {}) }));
  const u = body.usageMetadata ?? {};
  const usage = { in: Number(u.promptTokenCount ?? 0), out: Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0) };
  const why = String(cand?.finishReason ?? body.promptFeedback?.blockReason ?? '');
  if (!text && !calls.length && /SAFETY|PROHIBITED|BLOCK|RECITATION|SPII/i.test(why)) return { text: '(The AI service blocked this answer.)', calls: [], usage, ms };
  if (!text && !calls.length && /MALFORMED/i.test(why)) throw new BrainError('busy', 'Google returned a broken tool call.', 800);
  return { text, calls, usage, ms, raw: parts.length ? { role: 'model', parts } : undefined };
}

// ---------- OpenAI ----------

function openai(c: BrainConfig): Brain {
  return {
    kind: 'real',
    label: 'OpenAI ' + c.model,
    model: c.model,
    async reply(ask: Ask): Promise<Reply> {
      const input: unknown[] = [];
      for (const m of ask.messages) {
        if (m.role === 'user') input.push({ role: 'user', content: m.text });
        else if (m.role === 'tools') for (const r of m.results) input.push({ type: 'function_call_output', call_id: r.id, output: r.text });
        else if (Array.isArray(m.raw)) input.push(...m.raw);
        else {
          if (m.text) input.push({ role: 'assistant', content: m.text });
          for (const x of m.calls) input.push({ type: 'function_call', call_id: x.id, name: x.name, arguments: JSON.stringify(x.args) });
        }
      }
      const thinks = /^(o\d|gpt-([5-9]|\d\d))/i.test(c.model);
      const body = {
        model: c.model,
        instructions: ask.system || undefined,
        input,
        store: false,
        max_output_tokens: Math.max(ask.max ?? 4096, thinks ? 6000 : 0),
        ...(thinks ? { include: ['reasoning.encrypted_content'], reasoning: { effort: 'low' } } : {}),
        ...(ask.tools.length ? { tools: ask.tools.map((t) => ({ type: 'function', name: t.name, description: t.description || t.name, parameters: plain(t.inputSchema), strict: false })) } : {}),
      };
      const t0 = clock();
      const r = await send(providerOf('openai').base + '/responses', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + c.key }, body: JSON.stringify(body), signal: ask.signal }, 'OpenAI');
      if (r.status !== 200) throw refuse('OpenAI', r.status, r.body, r.headers);
      const items: any[] = r.body.output ?? [];
      const text = items.filter((x) => x.type === 'message').flatMap((x) => x.content ?? []).map((x: any) => x.text ?? x.refusal ?? '').join('').trim();
      const calls: ToolCall[] = items.filter((x) => x.type === 'function_call').map((x) => ({ id: String(x.call_id), name: String(x.name), ...parseArgs(x.arguments) }));
      // Only the parts that may be sent back: reasoning, messages and calls.
      const raw = items.filter((x) => ['reasoning', 'message', 'function_call'].includes(x.type));
      return { text, calls, usage: { in: Number(r.body.usage?.input_tokens ?? 0), out: Number(r.body.usage?.output_tokens ?? 0) }, ms: clock() - t0, raw };
    },
  };
}

// ---------- everything that speaks the older OpenAI format ----------

/** Groq takes the longest possible answer off the free amount, so nothing longer than this is asked for there. */
const GROQ_LONGEST = 2000;
const longest = (c: BrainConfig, ask: Ask): number => (c.provider === 'groq' ? Math.min(ask.max ?? GROQ_LONGEST, GROQ_LONGEST) : ask.max ?? 4096);

function compat(c: BrainConfig): Brain {
  const info = providerOf(c.provider);
  const base = (c.base || info.base).replace(/\/+$/, '');
  const who = c.provider === 'custom' ? 'Your server' : info.name;
  return {
    kind: 'real',
    label: (c.provider === 'custom' ? '' : info.name + ' ') + c.model,
    model: c.model,
    async reply(ask: Ask): Promise<Reply> {
      const messages: unknown[] = ask.system ? [{ role: 'system', content: ask.system }] : [];
      for (const m of ask.messages) {
        if (m.role === 'user') messages.push({ role: 'user', content: m.text });
        else if (m.role === 'tools') for (const r of m.results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.text });
        else if (m.raw) messages.push(m.raw);
        else messages.push({ role: 'assistant', content: m.text || null, ...(m.calls.length ? { tool_calls: m.calls.map((x) => ({ id: x.id, type: 'function', function: { name: x.name, arguments: JSON.stringify(x.args) } })) } : {}) });
      }
      const body = { model: c.model, messages, max_tokens: longest(c, ask), ...(ask.tools.length ? { tools: ask.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description || t.name, parameters: plain(t.inputSchema) } })) } : {}) };
      const t0 = clock();
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (c.key) headers.authorization = 'Bearer ' + c.key;
      if (c.provider === 'openrouter') headers['x-title'] = 'Crash Test';
      if (c.provider === 'house') headers['x-ct'] = '1';
      const r = await send(base + '/chat/completions', { method: 'POST', headers, body: JSON.stringify(body), signal: ask.signal }, who);
      if (r.status !== 200) throw refuse(who, r.status, r.body, r.headers);
      const m = r.body.choices?.[0]?.message;
      if (!m) throw new BrainError('busy', who + ' sent an empty answer.', 1500);
      const calls: ToolCall[] = (m.tool_calls ?? []).map((x: any) => ({ id: String(x.id || newId()), name: String(x.function?.name ?? ''), ...parseArgs(x.function?.arguments) }));
      const text = String(m.content ?? m.refusal ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      return { text, calls, usage: { in: Number(r.body.usage?.prompt_tokens ?? 0), out: Number(r.body.usage?.completion_tokens ?? 0) }, ms: clock() - t0, raw: { role: 'assistant', content: m.content ?? null, ...(calls.length ? { tool_calls: calls.map((x) => ({ id: x.id, type: 'function', function: { name: x.name, arguments: x.bad ?? JSON.stringify(x.args) } })) } : {}) } };
    },
  };
}

// ---------- Anthropic ----------

const claudeHeaders = (key: string) => ({ 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' });

function anthropic(c: BrainConfig): Brain {
  return {
    kind: 'real',
    label: 'Anthropic ' + c.model,
    model: c.model,
    async reply(ask: Ask): Promise<Reply> {
      const messages = ask.messages.map((m) => {
        if (m.role === 'user') return { role: 'user', content: m.text };
        if (m.role === 'tools') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.text, ...(r.error ? { is_error: true } : {}) })) };
        return { role: 'assistant', content: m.raw ?? [...(m.text ? [{ type: 'text', text: m.text }] : []), ...m.calls.map((x) => ({ type: 'tool_use', id: x.id, name: x.name, input: x.args }))] };
      });
      const body = { model: c.model, max_tokens: ask.max ?? 4096, system: ask.system || undefined, messages, ...(ask.tools.length ? { tools: ask.tools.map((t) => ({ name: t.name, description: t.description || t.name, input_schema: plain(t.inputSchema) })) } : {}) };
      const t0 = clock();
      const r = await send(providerOf('anthropic').base + '/messages', { method: 'POST', headers: claudeHeaders(c.key), body: JSON.stringify(body), signal: ask.signal }, 'Anthropic');
      if (r.status !== 200) throw refuse('Anthropic', r.status, r.body, r.headers);
      const blocks: any[] = r.body.content ?? [];
      const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
      const calls: ToolCall[] = blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: String(b.id), name: String(b.name), ...parseArgs(b.input ?? {}) }));
      const u = r.body.usage ?? {};
      return { text: text || (r.body.stop_reason === 'refusal' ? '(The model declined to answer.)' : ''), calls, usage: { in: Number(u.input_tokens ?? 0) + Number(u.cache_read_input_tokens ?? 0) + Number(u.cache_creation_input_tokens ?? 0), out: Number(u.output_tokens ?? 0) }, ms: clock() - t0, raw: blocks.length ? blocks : undefined };
    },
  };
}

export function makeBrain(c: BrainConfig): Brain {
  if (c.provider === 'gemini') return gemini(c);
  if (c.provider === 'openai') return openai(c);
  if (c.provider === 'anthropic') return anthropic(c);
  return compat(c);
}

// ---------- model lists ----------

export interface ModelChoice {
  id: string;
  label: string;
  note?: string;
}

/** Asks the service which models this key can use. Doubles as the check that the key works. */
export async function listModels(c: Pick<BrainConfig, 'provider' | 'key' | 'base'>, signal?: AbortSignal): Promise<{ models: ModelChoice[]; best: string }> {
  const info = providerOf(c.provider);
  if (c.provider === 'gemini') {
    const r = await send((c.base || info.base) + '/models?pageSize=1000', { headers: { 'x-goog-api-key': c.key }, signal }, 'Google');
    if (r.status !== 200) throw refuse('Google', r.status, r.body, r.headers);
    const all: any[] = r.body.models ?? [];
    const ids = all.filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, '')).filter((id) => /^(gemini|gemma-[4-9])/.test(id) && !/(image|tts|audio|live|embedding|vision|robotics|computer|exp-\d|-latest|banana|veo|lyria|native)/i.test(id));
    // Flash-Lite first: its free amount fits agents with many tools. Gemma allows more questions a day, but few tokens a minute.
    const rank = (id: string) => (/flash-lite/.test(id) ? (/preview|exp/.test(id) ? 1 : 0) : /^gemma-4-31b/.test(id) ? 2 : /^gemma/.test(id) ? 3 : /flash/.test(id) ? 4 : 5);
    ids.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a, 'en', { numeric: true }));
    if (!ids.length) throw new BrainError('bad', 'This key works, but it offers no model that can use tools.');
    return { models: ids.map((id) => ({ id, label: id, note: geminiNote(id) })), best: ids[0] };
  }
  if (c.provider === 'anthropic') {
    const r = await send(info.base + '/models?limit=100', { headers: claudeHeaders(c.key), signal }, 'Anthropic');
    if (r.status !== 200) throw refuse('Anthropic', r.status, r.body, r.headers);
    const models = (r.body.data ?? []).map((m: any) => ({ id: String(m.id), label: String(m.display_name ?? m.id) }));
    return { models, best: models.find((m: ModelChoice) => /haiku/i.test(m.id))?.id ?? models[0]?.id ?? '' };
  }
  const base = (c.base || info.base).replace(/\/+$/, '');
  const who = c.provider === 'custom' ? 'Your server' : info.name;
  const r = await send(base + '/models', { headers: c.key ? { authorization: 'Bearer ' + c.key } : {}, signal }, who);
  if (r.status !== 200) throw refuse(who, r.status, r.body, r.headers);
  const all: any[] = r.body.data ?? [];
  if (c.provider === 'openrouter') {
    // The list is public there, so ask about the key as well.
    const k = await send(base + '/key', { headers: { authorization: 'Bearer ' + c.key }, signal }, who);
    if (k.status !== 200) throw refuse(who, k.status, k.body, k.headers);
    const can = all.filter((m) => (m.supported_parameters ?? []).includes('tools'));
    const free = can.filter((m) => String(m.id).endsWith(':free'));
    const list = [...free, ...can.filter((m) => !String(m.id).endsWith(':free'))];
    return { models: list.map((m) => ({ id: String(m.id), label: String(m.name ?? m.id), note: String(m.id).endsWith(':free') ? 'Free' : undefined })), best: String(list[0]?.id ?? '') };
  }
  let ids = all.map((m) => ({ id: String(m.id), at: Number(m.created ?? 0) }));
  if (c.provider === 'openai') ids = ids.filter((m) => /^(gpt-|o\d|chatgpt)/.test(m.id) && !/(audio|realtime|image|tts|transcribe|search|instruct|embedding|moderation|codex|chat-latest|deep-research|\d{4}-\d{2}-\d{2}$)/.test(m.id));
  if (c.provider === 'groq') ids = ids.filter((m) => !/(whisper|tts|guard|playai|orpheus|embed|compound)/i.test(m.id));
  ids.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id, 'en', { numeric: true }));
  const models = ids.map((m) => ({ id: m.id, label: m.id }));
  const best = c.provider === 'openai' ? models.find((m) => /mini/.test(m.id))?.id : c.provider === 'groq' ? models.find((m) => /gpt-oss-120b|llama-3\.3-70b|qwen/i.test(m.id))?.id : undefined;
  if (!models.length) throw new BrainError('bad', who + ' answered, but it has no models loaded.');
  return { models, best: best ?? models[0].id };
}

function geminiNote(id: string): string | undefined {
  if (/flash-lite/.test(id)) return 'Free and quick';
  if (/^gemma/.test(id)) return 'Free, slow with big agents';
  if (/flash/.test(id)) return 'Free, about 20 questions a day';
  return undefined;
}

/**
 * A pace that stays inside the usual free limits. People can change the number of questions. Services rarely publish these
 * numbers, so they are what free accounts reported in December 2026, mostly a little lower. When a service names another
 * number in a refusal, the run follows that one.
 */
export function safePace(c: Pick<BrainConfig, 'provider' | 'model'>): Pace {
  if (c.provider === 'gemini') return /^gemma/.test(c.model) ? { perMinute: 28, together: 12, tokens: 15000, hedge: true } : /flash-lite/.test(c.model) ? { perMinute: 15, together: 8, tokens: 235000 } : { perMinute: 5, together: 3, tokens: 235000 };
  if (c.provider === 'groq') return { perMinute: 10, together: 8, tokens: 7600, whole: GROQ_LONGEST };
  if (c.provider === 'openrouter') return { perMinute: 18, together: 6 };
  if (c.provider === 'custom') return { perMinute: 600, together: 2 };
  if (c.provider === 'house') return { perMinute: 240, together: 12 };
  return { perMinute: 120, together: 12 };
}

/** The usual pace, or the one a person set. Whoever raises it has a paid key, so the free amount of tokens is out as well. */
export function paceOf(c: Pick<BrainConfig, 'provider' | 'model'>, perMinute?: number | null): Pace {
  const p = safePace(c);
  if (!perMinute) return p;
  return perMinute > p.perMinute ? { ...p, perMinute, tokens: undefined } : { ...p, perMinute };
}
