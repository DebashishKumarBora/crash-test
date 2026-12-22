import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error the worker is plain JavaScript
import relay, { isPublic } from '../relay/worker.js';

const env = { ALLOW_ORIGIN: 'https://me.example.com' };
const ask = (to: string, body: unknown, origin = 'https://me.example.com', method = 'POST') => relay.fetch(new Request('https://relay.example.com/?to=' + encodeURIComponent(to), { method, headers: { origin, 'content-type': 'application/json', authorization: 'Bearer t', cookie: 'a=b' }, body: method === 'POST' ? JSON.stringify(body) : undefined }), env) as Promise<Response>;
const real = globalThis.fetch;

test('the relay passes on tool lists and nothing else', async () => {
  const seen: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => { seen.push({ url, init }); return new Response('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}', { headers: { 'content-type': 'application/json', 'mcp-session-id': 'S', 'set-cookie': 'x=1' } }); }) as typeof fetch;
  try {
    const r = await ask('https://mcp.example.org/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('mcp-session-id'), 'S');
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(r.headers.get('access-control-allow-origin'), 'https://me.example.com');
    const h = seen[0].init.headers as Headers;
    assert.equal(h.get('authorization'), 'Bearer t');
    assert.equal(h.get('cookie'), null);
    assert.equal(seen[0].init.redirect, 'manual');
    assert.equal((await ask('https://mcp.example.org/mcp', { id: 1, method: 'tools/call', params: { name: 'x' } })).status, 403);
    assert.equal((await ask('https://mcp.example.org/mcp', [{ id: 1, method: 'tools/list' }, { id: 2, method: 'tools/call' }])).status, 403);
    assert.equal((await ask('https://mcp.example.org/mcp', { id: 1, method: 'tools/list' }, 'https://evil.example.com')).status, 403);
    assert.equal(seen.length, 1, 'refused questions never leave');
    globalThis.fetch = (async () => new Response(null, { status: 302, headers: { location: 'http://10.0.0.1' } })) as typeof fetch;
    assert.equal((await ask('https://mcp.example.org/mcp', { id: 1, method: 'tools/list' })).status, 502);
  } finally {
    globalThis.fetch = real;
  }
});

test('the relay never reaches into a network', () => {
  for (const u of ['http://a.example.com', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://10.0.0.8', 'https://2130706433', 'https://printer.local', 'https://metadata.google.internal', 'https://a.example.com:8443', 'https://u:p@a.example.com', 'https://intranet']) assert.equal(isPublic(new URL(u)), false, u);
  for (const u of ['https://a.example.com/mcp', 'https://mcp.example.org']) assert.equal(isPublic(new URL(u)), true, u);
});
