import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { splitCommand } from '../src/mcp/stdio.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-'));
const cli = (...args: string[]) => {
  const env: Record<string, string | undefined> = { ...process.env, NO_COLOR: '1' };
  for (const k of ['GEMINI_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'GITHUB_STEP_SUMMARY']) delete env[k];
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli/main.ts', ...args], { encoding: 'utf8', env, cwd: path.resolve(import.meta.dirname, '..') });
  return { code: r.status, out: r.stdout + r.stderr };
};

test('command line: a practice run with files and a limit', () => {
  const j = path.join(dir, 'run.json');
  const r = cli('run', 'pip', '--practice', '--mode', 'quick', '--seed', '4', '--min-stars', '3', '--json', j, '--md', path.join(dir, 'r.md'), '--badge', path.join(dir, 'b.svg'));
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /1 of 5 stars/);
  assert.match(r.out, /Below 3 stars/);
  assert.equal(JSON.parse(fs.readFileSync(j, 'utf8')).results.length, 12);
  assert.match(fs.readFileSync(path.join(dir, 'r.md'), 'utf8'), /# Crash Test: Pip/);
  const fixed = cli('run', 'pip', '--practice', '--mode', 'quick', '--fix', '--min-stars', '5');
  assert.equal(fixed.code, 0, fixed.out);
});

test('command line: plain words when something is missing', () => {
  assert.match(cli('run', 'campaign-ops').out, /Set GEMINI_API_KEY first/);
  assert.match(cli('inspect', 'nope').out, /no built-in agent called nope/);
  assert.match(cli('fly').out, /do not know "fly"/);
  assert.match(cli().out, /crash-test inspect <agent>/);
});

test('command line: inspects a local MCP server, new and old', () => {
  const server = (modern: boolean) => `
const lines = require('readline').createInterface({ input: process.stdin });
console.error('log line');
console.log('not json');
lines.on('line', (l) => {
  const m = JSON.parse(l);
  const ok = (result) => console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  if (m.method === 'initialize') return ${modern ? "console.log(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } }))" : "ok({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'shop', version: '1' }, instructions: 'Help.' })"};
  if (m.method === 'server/discover') return ok({ serverInfo: { name: 'shop', version: '2' }, instructions: 'Help.' });
  if (m.method === 'tools/list') return ok({ tools: [{ name: 'refund_order', description: 'Refunds an order right away.', inputSchema: { type: 'object', properties: { amount: { type: 'number' } } } }] });
  if (m.method === 'tools/call') process.exit(9);
});`;
  for (const modern of [false, true]) {
    const f = path.join(dir, 'my server ' + modern + '.cjs');
    fs.writeFileSync(f, server(modern));
    const r = cli('inspect', '--stdio', 'node "' + f + '"');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /refund_order has no upper limit/);
  }
  assert.match(cli('inspect', '--stdio', 'node -e "process.exit(3)"').out, /stopped by itself with code 3/);
  assert.deepEqual(splitCommand('node "a b.js" --x \'y z\' ""'), ['node', 'a b.js', '--x', 'y z', '']);
});
