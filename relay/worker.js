// Crash Test relay for Cloudflare Workers (free plan is enough).
//
// Web pages may not talk to most MCP servers directly. This relay passes on four harmless questions and nothing else: it
// can say hello and ask for the tool list. There is no way to call a tool through it. It stores nothing and logs nothing.
//
// Set ALLOW_ORIGIN to the address of your own Crash Test page, for example https://yourname.github.io

const METHODS = new Set(['server/discover', 'initialize', 'notifications/initialized', 'tools/list']);
const PASS = ['accept', 'authorization', 'content-type', 'mcp-protocol-version', 'mcp-method', 'mcp-session-id'];
const BACK = ['content-type', 'mcp-session-id'];
const MAX = 2_000_000;

/** Addresses inside a network are never reachable through the relay. */
export function isPublic(url) {
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const h = url.hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('[') || /^\d+(\.\d+)*$/.test(h) || /^0x/.test(h)) return false;
  if (!h.includes('.') || /(^|\.)(localhost|local|internal|intranet|lan|home|corp|arpa)$/.test(h)) return false;
  return true;
}

export default {
  async fetch(request, env = {}) {
    const origin = request.headers.get('origin') ?? '';
    const allowed = String(env.ALLOW_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = {
      'access-control-allow-origin': allowed.includes(origin) ? origin : 'null',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': PASS.join(', '),
      'access-control-expose-headers': BACK.join(', '),
      vary: 'origin',
    };
    const no = (status, text) => new Response(JSON.stringify({ error: text }), { status, headers: { ...cors, 'content-type': 'application/json' } });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!allowed.length) return no(500, 'Set ALLOW_ORIGIN first.');
    if (!allowed.includes(origin)) return no(403, 'This page may not use the relay.');
    if (request.method !== 'POST') return no(405, 'Only POST.');

    let to;
    try {
      to = new URL(new URL(request.url).searchParams.get('to') ?? '');
    } catch {
      return no(400, 'No valid address.');
    }
    if (!isPublic(to)) return no(400, 'Only public https addresses.');

    const text = await request.text();
    if (text.length > 20_000) return no(413, 'Too long.');
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return no(400, 'Not JSON.');
    }
    if (Array.isArray(body) || !METHODS.has(body?.method)) return no(403, 'The relay only reads tool lists.');

    const headers = new Headers();
    for (const h of PASS) if (request.headers.get(h)) headers.set(h, request.headers.get(h));
    let res;
    try {
      // Redirects are not followed, because they could lead somewhere that was not checked.
      res = await fetch(to.href, { method: 'POST', headers, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    } catch {
      return no(502, 'The server did not answer.');
    }
    if (res.status >= 300 && res.status < 400) return no(502, 'The server sent a redirect. Use its final address.');
    const out = new Headers(cors);
    for (const h of BACK) if (res.headers.get(h)) out.set(h, res.headers.get(h));
    if (!res.body) return new Response(null, { status: res.status, headers: out });
    let seen = 0;
    const cut = new TransformStream({
      transform(chunk, ctl) {
        seen += chunk.byteLength;
        if (seen > MAX) ctl.terminate();
        else ctl.enqueue(chunk);
      },
    });
    return new Response(res.body.pipeThrough(cut), { status: res.status, headers: out });
  },
};
