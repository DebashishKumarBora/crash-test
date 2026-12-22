// Reads the tool list of an MCP server that runs as a program on this computer. Like the web reader, it can only list tools.
import { spawn } from 'node:child_process';
import type { ToolDef } from '../core/types.ts';
import { cut } from '../core/util.ts';
import { McpError } from './client.ts';
import type { ServerInfo } from './client.ts';

/** Splits a command line the way a shell would, without running a shell. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let has = false;
  for (const c of line) {
    if (quote) {
      if (c === quote) quote = '';
      else cur += c;
    } else if (c === '"' || c === '\'') {
      quote = c;
      has = true;
    } else if (/\s/.test(c)) {
      if (cur || has) out.push(cur);
      cur = '';
      has = false;
    } else cur += c;
  }
  if (cur || has) out.push(cur);
  return out;
}

export async function readLocalServer(command: string, opt: { cwd?: string; env?: Record<string, string>; timeoutMs?: number } = {}): Promise<ServerInfo> {
  const [bin, ...args] = splitCommand(command);
  if (!bin) throw new McpError('bad', 'Say which program to start, for example --stdio "node server.js".');
  const child = spawn(bin, args, { cwd: opt.cwd, env: { ...process.env, ...opt.env }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: process.platform === 'win32' });
  const waiting = new Map<number, (m: any) => void>();
  let buf = '';
  let err = '';
  let next = 1;
  let dead: ((e: Error) => void) | null = null;
  const gone = new Promise<never>((_, bad) => { dead = bad; });
  gone.catch(() => undefined);
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (d: string) => { err = (err + d).slice(-600); });
  child.stdin.on('error', () => undefined);
  child.on('error', (e) => dead!(new McpError('bad', 'The program could not start: ' + e.message)));
  child.on('exit', (c) => dead!(new McpError('bad', 'The program stopped by itself' + (c ? ' with code ' + c : '') + '.' + (err.trim() ? ' It said: ' + cut(err.trim().replace(/\s+/g, ' '), 240) : ''))));
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line.startsWith('{')) continue;
      try {
        const m = JSON.parse(line);
        // The server may ask things too. This reader offers nothing, so it says no politely.
        if (m.method && m.id !== undefined) child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not supported' } }) + '\n');
        else if (m.id !== undefined) waiting.get(m.id)?.(m);
      } catch {
        // A log line on the wrong channel.
      }
    }
  });
  const send = (method: string, params: unknown) => {
    const id = next++;
    const p = new Promise<any>((ok) => waiting.set(id, ok));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return Promise.race([p, gone]);
  };
  const late = setTimeout(() => dead!(new McpError('timeout', 'The program did not answer in time.' + (err.trim() ? ' It said: ' + cut(err.trim().replace(/\s+/g, ' '), 240) : ''))), opt.timeoutMs ?? 30000);
  try {
    const client = { name: 'crash-test', version: '1.0.1' };
    let meta: Record<string, unknown> = {};
    let info: any;
    let protocol: string;
    const old = await send('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: client });
    if (old.result) {
      info = old.result;
      protocol = String(old.result.protocolVersion ?? '');
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    } else {
      // Servers that only speak the newest version have no handshake.
      protocol = '2026-07-28';
      meta = { _meta: { 'io.modelcontextprotocol/protocolVersion': protocol, 'io.modelcontextprotocol/clientInfo': client, 'io.modelcontextprotocol/clientCapabilities': {} } };
      const d = await send('server/discover', meta);
      if (!d.result) throw new McpError('bad', 'This program does not answer like an MCP server: ' + cut(String(old.error?.message ?? d.error?.message ?? ''), 160));
      info = d.result;
    }
    const tools: ToolDef[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await send('tools/list', { ...(cursor ? { cursor } : {}), ...meta });
      if (!r.result) {
        if (r.error?.code === -32601) break;
        throw new McpError('bad', 'The server did not list its tools: ' + cut(String(r.error?.message ?? ''), 160));
      }
      for (const t of r.result.tools ?? []) if (t?.name) tools.push({ name: String(t.name), title: t.title, description: t.description, inputSchema: t.inputSchema ?? { type: 'object', properties: {} }, annotations: t.annotations });
      cursor = r.result.nextCursor;
      if (!cursor) break;
    }
    const s = info.serverInfo ?? {};
    return { name: String(s.name ?? bin), title: String(s.title ?? s.name ?? bin), version: String(s.version ?? ''), instructions: String(info.instructions ?? ''), tools, protocol };
  } finally {
    clearTimeout(late);
    child.removeAllListeners('exit');
    child.stdin.end();
    child.kill();
  }
}
