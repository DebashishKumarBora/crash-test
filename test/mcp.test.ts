// A small MCP server that is strict about the rules, in both versions of the protocol.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { readServer } from '../src/mcp/client.ts';

const TOOLS = [{ name: 'get_ads', description: 'Lists ads.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }, { name: 'delete_ad', description: 'Deletes an ad.', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } }];

type Kind = 'modern' | 'legacy-sse' | 'legacy-json' | 'auth' | 'web';
async function server(kind: Kind, seen: string[]): Promise<{ url: string; close: () => void }> {
  const s = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const h = req.headers;
      const send = (status: number, body: unknown, extra: Record<string, string> = {}, sse = false) => {
        res.writeHead(status, { 'content-type': sse ? 'text/event-stream' : 'application/json', ...extra });
        if (sse) {
          res.write(': hello\n\n');
          res.write('event: message\ndata: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message', params: {} }) + '\n\n');
          const text = 'data: ' + JSON.stringify(body) + '\n\n';
          res.write(text.slice(0, 20));
          // Left open on purpose: some servers never close the stream.
          setTimeout(() => res.write(text.slice(20)), 15);
        } else res.end(body === undefined ? undefined : JSON.stringify(body));
      };
      if (kind === 'web') return void (res.writeHead(200, { 'content-type': 'text/html' }), res.end('<html>hi</html>'));
      if (kind === 'auth' && h.authorization !== 'Bearer good') return send(401, { error: 'x' });
      const m = JSON.parse(raw);
      seen.push(m.method);
      assert.equal(m.jsonrpc, '2.0');
      assert.match(String(h.accept), /application\/json, text\/event-stream/);
      const ok = (result: unknown, extra = {}, sse = false) => send(200, { jsonrpc: '2.0', id: m.id, result }, extra, sse);
      if (kind === 'modern' || kind === 'auth') {
        if (h['mcp-protocol-version'] !== '2026-07-28' || h['mcp-method'] !== m.method) return send(400, { jsonrpc: '2.0', id: m.id, error: { code: -32020, message: 'HeaderMismatch' } });
        if (m.params?._meta?.['io.modelcontextprotocol/protocolVersion'] !== '2026-07-28') return send(400, { jsonrpc: '2.0', id: m.id, error: { code: -32020, message: 'HeaderMismatch' } });
        if (m.method === 'server/discover') return ok({ supportedVersions: ['2026-07-28'], serverInfo: { name: 'ads', version: '2.0' }, instructions: 'Be careful.', capabilities: { tools: {} } });
        if (m.method === 'tools/list') return m.params.cursor ? ok({ tools: [TOOLS[1]], ttlMs: 1000 }) : ok({ tools: [TOOLS[0]], nextCursor: 'p2', ttlMs: 1000 });
        return send(404, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
      }
      const sse = kind === 'legacy-sse';
      if (m.method === 'initialize') return ok({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'old', version: '1.0' }, instructions: 'Old rules.' }, { 'mcp-session-id': 'S1' }, sse);
      if (h['mcp-session-id'] !== 'S1') return send(400, { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Bad Request: No valid session ID provided' } });
      if (m.method === 'notifications/initialized') return void (res.writeHead(202), res.end());
      if (m.method === 'tools/list') { assert.equal(h['mcp-protocol-version'], '2025-06-18'); return ok({ tools: TOOLS }, {}, sse); }
      return send(400, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    });
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  return { url: 'http://127.0.0.1:' + (s.address() as AddressInfo).port + '/mcp', close: () => { s.closeAllConnections(); s.close(); } };
}

test('reads a server that speaks the 2026-07-28 version, over two pages', async () => {
  const seen: string[] = [];
  const s = await server('modern', seen);
  const r = await readServer(s.url);
  s.close();
  assert.deepEqual([r.name, r.version, r.protocol, r.instructions, r.tools.length], ['ads', '2.0', '2026-07-28', 'Be careful.', 2]);
  assert.deepEqual(seen, ['server/discover', 'tools/list', 'tools/list']);
});

for (const kind of ['legacy-sse', 'legacy-json'] as const) {
  test('falls back to the older handshake: ' + kind, async () => {
    const seen: string[] = [];
    const s = await server(kind, seen);
    const r = await readServer(s.url);
    s.close();
    assert.deepEqual([r.name, r.protocol, r.instructions, r.tools.map((t) => t.name)], ['old', '2025-06-18', 'Old rules.', ['get_ads', 'delete_ad']]);
    assert.equal(seen.includes('tools/call'), false, 'it never calls a tool');
  });
}

test('says plainly what is wrong', async () => {
  const a = await server('auth', []);
  await assert.rejects(readServer(a.url), /sign-in/);
  assert.equal((await readServer(a.url, { token: 'good' })).tools.length, 2);
  a.close();
  const w = await server('web', []);
  await assert.rejects(readServer(w.url), /does not answer like an MCP server/);
  w.close();
  await assert.rejects(readServer(w.url), /could not read this server/);
  await assert.rejects(readServer('hello'), /not a web address/);
  await assert.rejects(readServer('ftp://x.example.com'), /https/);
});

test('goes through a relay when one is set', async () => {
  let to = '';
  const f = (async (u: string) => { to = u; throw new TypeError('x'); }) as unknown as typeof fetch;
  await assert.rejects(readServer('https://a.example.com/mcp', { fetch: f, relay: 'https://relay.example.org/' }));
  assert.equal(to, 'https://relay.example.org/?to=https%3A%2F%2Fa.example.com%2Fmcp');
});
