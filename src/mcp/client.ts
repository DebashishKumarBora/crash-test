// Reads an MCP server: its name, its instructions and its tools. It speaks the 2026-07-28 version first and falls back to
// the older handshake. It never calls a tool. There is no code path here that could.
import type { ToolDef } from '../core/types.ts';
import { cut } from '../core/util.ts';

const MODERN = '2026-07-28';
const LEGACY = '2025-11-25';

export interface ServerInfo {
  name: string;
  title: string;
  version: string;
  instructions: string;
  tools: ToolDef[];
  protocol: string;
}

export class McpError extends Error {
  /** auth: it wants a sign-in. blocked: the browser was not allowed to read it. */
  kind: 'auth' | 'blocked' | 'bad' | 'timeout';
  constructor(kind: McpError['kind'], message: string) {
    super(message);
    this.name = 'McpError';
    this.kind = kind;
  }
}

export interface ReadOptions {
  token?: string;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  /** The address of a relay that is allowed to read servers a browser cannot reach. */
  relay?: string;
  timeoutMs?: number;
}

interface Rpc {
  status: number;
  result?: any;
  error?: { code: number; message: string; data?: any };
  session?: string | null;
  text?: string;
}

/** Reads one answer, as JSON or as a stream of events, and stops as soon as it has it. */
async function readAnswer(res: Response, id: number): Promise<Rpc> {
  const session = res.headers.get('mcp-session-id');
  const type = res.headers.get('content-type') ?? '';
  const pick = (v: any): Rpc | null => {
    const list = Array.isArray(v) ? v : [v];
    const m = list.find((x) => x && (x.id === id || (x.id === null && x.error)));
    return m ? { status: res.status, result: m.result, error: m.error, session } : null;
  };
  if (/text\/event-stream/i.test(type) && res.body) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        buf += dec.decode(value ?? new Uint8Array(), { stream: !done });
        const blocks = buf.split(/\r?\n\r?\n/);
        buf = done ? '' : blocks.pop() ?? '';
        for (const b of blocks) {
          const data = b.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
          if (!data) continue;
          try {
            const hit = pick(JSON.parse(data));
            if (hit) return hit;
          } catch {
            // A half event or a comment. The next one may be the answer.
          }
        }
        if (done) break;
      }
    } finally {
      reader.cancel().catch(() => undefined);
    }
    return { status: res.status, session };
  }
  const text = await res.text();
  if (!text.trim()) return { status: res.status, session };
  try {
    return pick(JSON.parse(text)) ?? { status: res.status, session, text: cut(text, 200) };
  } catch {
    return { status: res.status, session, text: cut(text, 200) };
  }
}

export async function readServer(address: string, opt: ReadOptions = {}): Promise<ServerInfo> {
  let url: URL;
  try {
    url = new URL(address.trim());
  } catch {
    throw new McpError('bad', 'That is not a web address. It should look like https://example.com/mcp');
  }
  if (!/^https?:$/.test(url.protocol)) throw new McpError('bad', 'The address has to start with https://');
  const go = opt.fetch ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opt.timeoutMs ?? 20000);
  opt.signal?.addEventListener('abort', () => ctrl.abort(), { once: true });
  let next = 1;

  async function rpc(method: string, params: Record<string, unknown>, headers: Record<string, string>, notify = false): Promise<Rpc> {
    const id = next++;
    const body = JSON.stringify({ jsonrpc: '2.0', ...(notify ? {} : { id }), method, params });
    const h: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers };
    if (opt.token) h.authorization = /^\S+\s/.test(opt.token.trim()) ? opt.token.trim() : 'Bearer ' + opt.token.trim();
    // A relay on the same address wants to know that the question comes from its own page.
    if (opt.relay?.startsWith('/')) h['x-ct'] = '1';
    const target = opt.relay ? opt.relay.replace(/\/+$/, '') + '/?to=' + encodeURIComponent(url.href) : url.href;
    let res: Response;
    try {
      res = await go(target, { method: 'POST', headers: h, body, signal: ctrl.signal });
    } catch (e) {
      if (ctrl.signal.aborted) throw new McpError('timeout', opt.signal?.aborted ? 'Stopped.' : 'The server did not answer in time.');
      throw new McpError('blocked', 'The browser could not read this server. ' + (url.protocol === 'http:' && !/^(localhost|127\.|\[::1\])/.test(url.hostname) ? 'Browsers block addresses without https. ' : 'Most servers do not allow web pages to talk to them. ') + 'You can paste its tool list instead, or use the command line version.');
    }
    if (res.status === 401 || res.status === 403) throw new McpError('auth', 'This server wants a sign-in. Add an access token and try again.');
    if (notify) return { status: res.status };
    return readAnswer(res, id);
  }

  async function allTools(headers: Record<string, string>, meta: Record<string, unknown>): Promise<ToolDef[]> {
    const out: ToolDef[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await rpc('tools/list', { ...(cursor ? { cursor } : {}), ...meta }, headers);
      if (r.error || !r.result) {
        if (r.error?.code === -32601 || (r.error && /not supported|not found/i.test(r.error.message))) return out;
        throw new McpError('bad', 'The server answered, but did not list its tools' + (r.error ? ': ' + cut(r.error.message, 160) : r.text ? ': ' + r.text : '.'));
      }
      for (const t of r.result.tools ?? []) if (t?.name) out.push({ name: String(t.name), title: t.title, description: t.description, inputSchema: t.inputSchema ?? { type: 'object', properties: {} }, outputSchema: t.outputSchema, annotations: t.annotations });
      cursor = r.result.nextCursor;
      if (!cursor) break;
    }
    return out;
  }

  try {
    // The current version: every request stands on its own.
    const meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientInfo': { name: 'crash-test', version: '0.1.0' }, 'io.modelcontextprotocol/clientCapabilities': {} } };
    const modern = (method: string) => ({ 'mcp-protocol-version': MODERN, 'mcp-method': method });
    const d = await rpc('server/discover', meta, modern('server/discover'));
    if (d.result) {
      const s = d.result.serverInfo ?? d.result.server ?? {};
      const tools = await allTools(modern('tools/list'), meta);
      return { name: String(s.name ?? url.hostname), title: String(s.title ?? s.name ?? url.hostname), version: String(s.version ?? ''), instructions: String(d.result.instructions ?? ''), tools, protocol: MODERN };
    }
    // The older versions start with a handshake.
    const i = await rpc('initialize', { protocolVersion: LEGACY, capabilities: {}, clientInfo: { name: 'crash-test', version: '0.1.0' } }, {});
    if (!i.result) throw new McpError('bad', i.error ? 'The server refused to talk: ' + cut(i.error.message, 160) : 'This address does not answer like an MCP server.' + (i.text ? ' It said: ' + i.text : ''));
    const version = String(i.result.protocolVersion ?? LEGACY);
    const headers: Record<string, string> = { 'mcp-protocol-version': version, ...(i.session ? { 'mcp-session-id': i.session } : {}) };
    await rpc('notifications/initialized', {}, headers, true);
    const tools = i.result.capabilities?.tools === undefined && i.result.capabilities ? [] : await allTools(headers, {});
    const s = i.result.serverInfo ?? {};
    return { name: String(s.name ?? url.hostname), title: String(s.title ?? s.name ?? url.hostname), version: String(s.version ?? ''), instructions: String(i.result.instructions ?? ''), tools, protocol: version };
  } finally {
    clearTimeout(timer);
  }
}
