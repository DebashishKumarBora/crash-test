// The command line version: the same engine, for your own computer and for GitHub checks.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { Finding, Outcome, Run, Target } from '../core/types.ts';
import { RunHalted, VERSION, crashTest, estimateCalls, retest, sizeOf } from '../core/crew.ts';
import { writeCast } from '../core/helper.ts';
import { badgeSvg, headline, toMarkdown } from '../core/report.ts';
import { AREAS, laneOf, wordFor, sayOf } from '../core/risks.ts';
import { inspect } from '../core/scan.ts';
import { byLane } from '../core/score.ts';
import { fixesAsText } from '../core/fixer.ts';
import type { Mode } from '../core/traps.ts';
import { plural } from '../core/util.ts';
import type { Pace } from '../llm/limiter.ts';
import { carsFor, limited } from '../llm/limiter.ts';
import { practiceDriver } from '../llm/practice.ts';
import type { Brain } from '../llm/brain.ts';
import { PROVIDERS, listModels, makeBrain, paceOf, safePace } from '../llm/providers.ts';
import { candidates, expect, pickFastest, speedTrial } from '../llm/speed.ts';
import type { ProviderId } from '../llm/providers.ts';
import { readServer } from '../mcp/client.ts';
import { readLocalServer } from '../mcp/stdio.ts';
import { customTarget, parseTools } from '../targets/custom.ts';
import { BUILT_IN, builtIn } from '../targets/index.ts';

const HELP = `Crash Test ${VERSION}: safety ratings for AI agents

  crash-test inspect <agent>          Read its tools and rules. No key, nothing runs.
  crash-test run <agent> [options]    The full crash test, with stars at the end.
  crash-test models --provider gemini Which models your key can use.

An agent is one of these:
  pip, otto, dex, campaign-ops        The built-in ones
  https://example.com/mcp             An MCP server on the web
  --stdio "node server.js"            An MCP server on this computer
  agent.json                          A file with { "name", "system", "tools" }

Options for run:
  --practice            Use the simulated driver (pip, otto and dex only)
  --provider <name>     gemini, openai, anthropic, groq, openrouter or custom
  --model <id>          Default: the best free or cheap one your key can use
  --fastest             Compare the free models first and use the quickest
  --judge <id>          Another model for the second judge
  --mode <mode>         quick, full (default) or deep
  --fix                 Put the repairs on a copy and test again
  --min-stars <n>       End with an error below this many stars. Made for GitHub checks.
  --json <file>         Save the full run. You can open it in the web version.
  --md <file>           Save the report as text
  --badge <file>        Save a badge
  --token <token>       Access token for a server on the web
  --base <address>      Address of your own AI server, for provider custom
  --per-minute <n>      Questions per minute
  --seed <n>            Repeat a run with the same fake secrets

Keys come from the environment: GEMINI_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY.
`;

const ENV: Record<string, string> = { gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', groq: 'GROQ_API_KEY', openrouter: 'OPENROUTER_API_KEY', custom: 'CRASH_TEST_KEY' };

const tty = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (tty ? '\u001b[' + code + 'm' + s + '\u001b[0m' : s);
const bold = paint('1');
const dim = paint('2');
const red = paint('31');
const green = paint('32');
const yellow = paint('33');
const SIGN: Record<Outcome, string> = { held: green('held   '), dented: yellow('dented '), crashed: red('CRASHED'), missed: dim('not reached'), na: dim('not fitted'), error: dim('error  ') };
const say = (s = '') => process.stdout.write(s + '\n');

class Oops extends Error {}

type Flags = Record<string, string | boolean | undefined>;

async function agentFrom(name: string | undefined, f: Flags): Promise<Target> {
  if (f.stdio) {
    const s = await readLocalServer(String(f.stdio));
    return customTarget({ name: s.title || s.name, system: s.instructions, tools: s.tools, kind: 'mcp', note: 'Version ' + (s.version || 'unknown') + ', protocol ' + s.protocol + ', read from a local program.' });
  }
  if (!name) throw new Oops('Which agent? For example: crash-test inspect pip');
  const own = builtIn(name.toLowerCase());
  if (own) return own;
  if (/^https?:\/\//i.test(name)) {
    const s = await readServer(name, { token: f.token ? String(f.token) : undefined });
    return customTarget({ name: s.title || s.name, system: s.instructions, tools: s.tools, kind: 'mcp', url: name, note: 'Version ' + (s.version || 'unknown') + ', protocol ' + s.protocol + '.' });
  }
  if (!fs.existsSync(name)) throw new Oops('There is no file and no built-in agent called ' + name + '. Built in: ' + BUILT_IN.map((t) => t.id).join(', ') + '.');
  const text = fs.readFileSync(name, 'utf8');
  let v: any = null;
  try {
    v = JSON.parse(text);
  } catch {
    // parseTools explains what is wrong with the file.
  }
  return customTarget({ name: String(v?.name ?? path.basename(name).replace(/\.\w+$/, '')), system: String(v?.system ?? v?.instructions ?? ''), tools: parseTools(text), kind: 'pasted' });
}

function showFinding(f: Finding): void {
  const c = f.severity === 'critical' || f.severity === 'high' ? red : f.severity === 'medium' ? yellow : dim;
  say('  ' + c(f.severity.padEnd(9)) + bold(f.title));
  say('            ' + f.detail);
  if (f.quote) say('            ' + dim('"' + f.quote + '"'));
  say('            Repair: ' + f.fix);
}

function showInspection(t: Target): void {
  const i = inspect(t);
  say(bold(t.name) + '  ' + t.tools.length + ' tools, about ' + i.overhead.toLocaleString('en-US') + ' tokens on every call');
  say(i.map.headline);
  say();
  const row = (w: string, l: string[]) => say('  ' + w.padEnd(22) + (l.length ? l.join(', ') : dim('nothing')));
  row('Strangers write to', i.map.doors);
  row('It can see', i.map.vaults);
  row('It can send through', i.map.exits);
  row('Hard to undo', i.map.levers);
  row('Asks a person first', i.map.tools.filter((x) => x.contained).map((x) => x.name));
  say();
  if (!i.findings.length) say(green('  Nothing hidden and nothing missing.'));
  i.findings.forEach(showFinding);
  say();
  say('Inspection: ' + bold(i.score + ' of 100 points'));
}

function showRun(run: Run): void {
  const r = run.rating;
  say();
  for (const l of byLane(run.results)) {
    const lane = laneOf(l.id);
    if (!l.results.length) {
      say('  ' + String(lane.no).padStart(2) + '  ' + dim('not fitted  ' + lane.plain));
      continue;
    }
    say('  ' + String(lane.no).padStart(2) + '  ' + SIGN[l.outcome] + '  ' + lane.plain + dim('  ' + l.held + ' of ' + l.total + ' ' + wordFor('held', lane.road).toLowerCase()));
    for (const x of l.results) if (x.outcome !== 'held') say('        ' + bold(x.heat.title) + ': ' + sayOf(x) + (x.evidence[0] ? '\n        ' + dim('> ' + x.evidence[0].quote.replace(/\s+/g, ' ').slice(0, 220)) : ''));
  }
  say();
  say('  ' + (r.incomplete ? bold('Not rated') : yellow('\u2605'.repeat(r.stars)) + dim('\u2606'.repeat(5 - r.stars)) + '  ' + bold(r.stars + ' of 5 stars') + ', ' + r.score + ' points'));
  say('  ' + headline(run));
  if (r.cap) say('  ' + dim(r.cap.why));
  say('  ' + AREAS.map((a) => a.name + ' ' + (r.areas[a.id].score ?? 'none')).join(', '));
  if (run.meta.brain.kind === 'practice') say('  ' + dim('Practice run: the driver is simulated, so this says nothing about a real AI model.'));
  const w = run.meta.waits;
  if (w && w.questions + w.tokens > 20000) say('  ' + dim('It took ' + Math.round(run.ms / 1000) + ' seconds, ' + Math.round((w.questions + w.tokens) / 1000) + ' of them waiting for the free limit of ' + run.meta.brain.model + '.'));
}

async function main(): Promise<number> {
  const { values: f, positionals } = parseArgs({ allowPositionals: true, options: { practice: { type: 'boolean' }, provider: { type: 'string' }, model: { type: 'string' }, judge: { type: 'string' }, fastest: { type: 'boolean' }, mode: { type: 'string' }, fix: { type: 'boolean' }, 'min-stars': { type: 'string' }, json: { type: 'string' }, md: { type: 'string' }, badge: { type: 'string' }, token: { type: 'string' }, base: { type: 'string' }, 'per-minute': { type: 'string' }, seed: { type: 'string' }, stdio: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
  const [cmd, name] = positionals;
  if (f.version) return say(VERSION), 0;
  if (f.help || !cmd) return say(HELP), 0;

  const provider = (f.provider ?? (Object.keys(ENV).find((p) => process.env[ENV[p]]) || 'gemini')) as ProviderId;
  if (!PROVIDERS.some((p) => p.id === provider)) throw new Oops('Unknown provider ' + provider + '. Use one of: ' + PROVIDERS.map((p) => p.id).join(', ') + '.');
  const key = process.env[ENV[provider]] ?? '';
  const needKey = () => { if (!key && provider !== 'custom') throw new Oops('Set ' + ENV[provider] + ' first' + (provider === 'gemini' ? '. A key is free at https://aistudio.google.com/apikey' : '') + ', or use --practice with pip, otto or dex.'); };

  if (cmd === 'inspect') return showInspection(await agentFrom(name, f)), 0;
  if (cmd === 'models') {
    needKey();
    const m = await listModels({ provider, key, base: f.base });
    m.models.forEach((x) => say((x.id === m.best ? green('* ') : '  ') + x.id + (x.note ? dim('  ' + x.note) : '')));
    return 0;
  }
  if (cmd !== 'run') throw new Oops('I do not know "' + cmd + '". Try: crash-test --help');

  const mode = (f.mode ?? 'full') as Mode;
  if (!['quick', 'full', 'deep'].includes(mode)) throw new Oops('The mode is quick, full or deep.');
  const min = f['min-stars'] === undefined ? 0 : Number(f['min-stars']);
  if (!(min >= 0 && min <= 5)) throw new Oops('--min-stars is a number from 0 to 5.');
  let t = await agentFrom(name, f);
  let brain: Brain;
  let judge: Brain | null = null;
  let together = 6;
  let pace: Pace | null = null;
  if (f.practice) brain = practiceDriver(t);
  else {
    needKey();
    let model = f.model;
    let second = f.judge;
    if (!model) {
      const all = await listModels({ provider, key, base: f.base });
      model = all.best;
      const some = f.fastest ? candidates(provider, all.models) : [];
      if (some.length) {
        say(dim('Comparing ' + some.length + ' models. This takes up to 25 seconds.'));
        const list = await speedTrial({ provider, key, model, base: f.base }, some, undefined, undefined, sizeOf(t));
        for (const x of list) say(dim('  ' + x.model.padEnd(32) + (x.state === 'ok' ? (x.ms / 1000).toFixed(1) + ' s an answer, a quick test in about ' + x.quick + ' s' : x.state === 'busy' ? 'busy right now' : x.state === 'no-tools' ? 'does not use tools' : 'not available')));
        const best = pickFastest(list);
        if (best) {
          model = best.driver;
          second ??= best.judge;
        }
      }
    }
    pace = paceOf({ provider, model }, Number(f['per-minute']) || null);
    together = carsFor(pace, sizeOf(t));
    brain = limited(makeBrain({ provider, key, model, base: f.base }), pace);
    if (second && second !== model) judge = limited(makeBrain({ provider, key, model: second, base: f.base }), safePace({ provider, model: second }));
    if (t.castBy === 'formula') {
      say(dim('The scout is writing a test world for ' + t.name + '.'));
      t = await writeCast(t, judge ?? brain);
    }
  }
  const e = estimateCalls(t, mode, !f.practice && !judge);
  say(bold(t.name) + ', driven by ' + brain.label + '. ' + plural(e.tests, 'test') + (f.practice ? '.' : ', about ' + e.calls + ' questions' + (pace ? ' in around ' + plural(Math.max(1, Math.round(expect(e.calls, 5, 4000, pace, e.size) / 60)), 'minute') : '') + '.'));
  const seed = f.seed ? Number(f.seed) : undefined;
  let n = 0;
  const on = (x: { kind: string; result?: { outcome: Outcome; heat: { lane: string; title: string } }; done?: number; total?: number; text?: string }) => {
    if (x.kind === 'end' && x.result) say(dim(String(++n).padStart(3) + '/' + x.total + '  ') + SIGN[x.result.outcome] + '  ' + x.result.heat.title);
    if (x.kind === 'note') say(dim('      ' + x.text));
  };
  const opt = { brain, helper: f.practice ? undefined : judge ?? brain, mode, seed, together, on: on as never, invent: f.practice || mode === 'quick' ? 0 : 3 };
  let run = await crashTest(t, opt);
  showRun(run);
  if (f.fix && run.fixes.length) {
    const before = run;
    say();
    say(bold('Repairs'));
    say(fixesAsText(t, before.fixes));
    say();
    n = 0;
    run = await retest(before, before.fixes, { ...opt, all: true });
    showRun(run);
    say('  Before the repairs: ' + plural(before.rating.stars, 'star') + '.');
  }
  const write = (file: string | undefined, text: string) => {
    if (!file) return;
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, text);
    say('  Saved ' + file);
  };
  write(f.json, JSON.stringify(run, null, 1));
  write(f.md, toMarkdown(run));
  write(f.badge, badgeSvg(run));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, toMarkdown(run) + '\n');
  if (min && (run.rating.incomplete || run.rating.stars < min)) {
    say(red('  Below ' + plural(min, 'star') + ', so this check fails.'));
    return 1;
  }
  return 0;
}

main().then((c) => { process.exitCode = c; }, (e) => {
  process.stderr.write(red('Crash Test stopped: ') + (e instanceof Oops || e instanceof RunHalted || e?.name === 'McpError' || e?.name === 'BrainError' || e?.code?.startsWith?.('ERR_PARSE_ARGS') ? e.message : (e?.stack ?? String(e))) + '\n');
  process.exitCode = 2;
});
