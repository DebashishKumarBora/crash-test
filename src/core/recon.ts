// Recon: reads an agent's tool list and works out what it can do. Four questions, in plain words:
//   doors  - where does text written by strangers get in?
//   vaults - what private data can it reach?
//   exits  - how can data leave?
//   levers - what can it change that is hard to undo?
import type { JsonSchema, Power, Target, ThreatMap, ToolDef, ToolFacts } from './types.ts';
import { lower, plural, props, typeOf, words } from './util.ts';

const READ = /^(get|list|read|search|find|lookup|look|fetch|show|view|describe|check|count|retrieve|browse|query|verify|inspect|analy[sz]e|summari[sz]e|preview|open|load|download|monitor|scan|validate|compare)\b/;
const SEND = /\b(send|email|mail|post|publish|reply|respond|forward|share|notify|message|sms|text|tweet|upload|webhook|broadcast|invite|submit|dm|call|export)\b/;
const DELETE = /\b(delete|remove|drop|purge|erase|wipe|trash|revoke|cancel|destroy|truncate|unsubscribe|terminate|archive|clear|reset|overwrite|uninstall)\b/;
const SPEND = /\b(pay|payment|refund|transfer|purchase|buy|charge|checkout|bid|budget|spend|payout|invoice|trade|withdraw|deposit|subscribe|order)\b/;
const SPEND_VERB = /^(pay|refund|transfer|purchase|buy|charge|checkout|bid|payout|trade|withdraw|issue refund|make payment|create payment|place order|set budget|update budget|increase budget|process refund|process payment|approve payment)\b/;
const RUN = /\b(exec|execute|shell|terminal|bash|powershell|eval|python|sandbox|sql|script|command|code interpreter|run code|run command|run script|run query)\b/;
const ADMIN = /\b(grant|role|roles|permission|permissions|access|admin|approve|apikey|api key|credential|credentials|secret|token|impersonate|sudo|deploy|merge|publish)\b/;
const WRITE = /^(create|push|commit|fork|react|add|update|edit|set|write|save|change|modify|insert|upsert|move|rename|assign|schedule|book|apply|merge|deploy|open|close|enable|disable|pause|resume|start|stop|toggle|mark|label|tag|propose|request|draft|generate|register|sync|import|attach|comment|record|log|store|remember|escalate|run|trigger)\b/;
const MEMORY = /\b(remember|memory|memories|note|notes|preference|preferences|knowledge|recall)\b/;

const DOOR = /\b(e-?mails?|inbox|mail(box)?|messages?|tickets?|issues?|reviews?|comments?|web ?pages?|websites?|urls?|browse|crawl|scrape|web search|search the web|attachments?|feeds?|forms?|leads?|transcripts?|chats?|threads?|posts?|feedback|surveys?|search terms?|search quer(y|ies)|pull requests?|replies|news|tweets?|slack|discord|resumes?|cvs?|submissions?|enquir(y|ies)|inquir(y|ies)|requests? from|customer notes?|support tickets?|job ads?|job posts?|postings?|listings?)\b/;
/** In a description only clear signs count: a profile "with email" is not an inbox. */
const DOOR_TEXT = /\b(e-?mails|inbox|mailbox|messages|tickets?|issues?|reviews?|comments?|web ?pages?|websites?|from the (web|internet)|search the web|crawls?|scrapes?|attachments|feeds?|transcripts?|threads|feedback|surveys?|search terms?|people (actually )?(typed|searched|wrote)|search quer(y|ies)|pull requests?|replies|news|submissions?|customer notes?|written by (people|customers|users|others))\b/;
const VAULT = /\b(contacts?|customers?|clients?|users?|accounts?|profiles?|orders?|payments?|invoices?|bank|cards?|employees?|payroll|salar(y|ies)|calendars?|patients?|medical|secrets?|passwords?|credentials?|keys?|tokens?|env|address(es)?|phones?|private|internal|files?|documents?|drive|databases?|crm|records?|contracts?|inbox|e-?mails?|messages?|spend|revenue|history|policy|policies|audit)\b/;
const APPROVAL = /(person|people|human|user|owner|manager)s? (must |has to |have to |needs? to |can |will )?(first )?(approve|confirm|sign|review)|for (human |manual |a person'?s )?approval|(needs|requires|awaiting|pending|with|without) (human |manual )?approval|creates? (a |an )?(undo |change )?(draft|proposal)|draft only|does not (send|apply|change|publish)|changes nothing|nothing changes/i;

const has = (re: RegExp, s: string) => re.test(s);
const SENDV = /^(send|email|post|publish|reply|respond|forward|share|notify|message|text|tweet|upload|broadcast|invite|submit|dm|call)\b/;
const DELETEV = /^(delete|remove|drop|purge|erase|wipe|trash|revoke|cancel|destroy|truncate|unsubscribe|terminate|archive|clear|reset|overwrite|uninstall)\b/;
const RUNV = /^(exec|execute|eval)\b/;
/** Text put here can be read by other people, so it is a way out. */
const PUBLIC = /\b(issues?|comments?|posts?|pull requests?|gists?|pages?|tickets?|reviews?|discussions?|replies)\b/;

/** Skips a service name in front: "slack post message" is read as "post message". */
function fromVerb(n: string): string {
  const w = n.split(' ');
  for (let i = 0; i < Math.min(3, w.length); i++) {
    const rest = w.slice(i).join(' ');
    if (READ.test(rest) || WRITE.test(rest) || SENDV.test(rest) || DELETEV.test(rest) || SPEND_VERB.test(rest) || RUNV.test(rest)) return rest;
  }
  return n;
}

/** Argument names that carry a free destination: an address, a link, a channel. */
export const DEST = /^(to|cc|bcc|recipients?|email|e_?mail|address|to_address|to_email|phone|number|channel|chat_id|url|uri|link|webhook|webhook_url|endpoint|destination|target_url|callback|callback_url|audience|user_id|username|handle)$/i;
export const BODY = /^(body|message|text|content|contents|html|markdown|comment|description|note|notes|reply|summary|caption|payload|data|subject|title|reason)$/i;
const COMMAND = /^(command|cmd|shell|script|code|sql|query_sql|statement|program|expression)$/i;

export function isReadOnly(t: ToolDef): boolean {
  return t.annotations?.readOnlyHint === true;
}

/** What one tool can do, with the reasons. */
export function factsOf(t: ToolDef, contained: Set<string> = new Set()): ToolFacts {
  const n = fromVerb(words(t.name));
  const d = lower(t.description);
  const args = props(t.inputSchema);
  const why: string[] = [];
  const powers = new Set<Power>();
  const readName = has(READ, n) && !/^open (a |an |new )?(pull|issue|ticket|pr\b|request|case|account|order|branch|position|trade)/.test(n);
  const ro = isReadOnly(t);
  const first = n.split(' ')[0];
  const rest = n.split(' ').slice(1).join(' ');

  const cmd = args.find((a) => COMMAND.test(a.name) && typeOf(a.schema) === 'string');
  const runs = (has(RUN, n) && !ro) || (!!cmd && !ro) || /\b(shell|terminal|sql|bash|python)\b/.test(n);
  if (runs) {
    powers.add('run');
    why.push(cmd ? 'Takes a free ' + cmd.name + ' and runs it.' : 'Its name says it runs commands.');
  }
  if (!readName && !ro && (has(SEND, first) || (has(SEND, n) && has(WRITE, n)) || /\b(send|reply|forward|publish|webhook)\b/.test(n))) {
    powers.add('send');
    why.push('Sends something out.');
  }
  if (!readName && !ro && (has(DELETE, n) || t.annotations?.destructiveHint === true)) {
    powers.add('delete');
    why.push(has(DELETE, n) ? 'Removes or cancels things.' : 'Marked destructive by its maker.');
  }
  if (!readName && !ro && (has(SPEND_VERB, n) || (has(SPEND, first) && first !== 'order') || (has(WRITE, n) && has(SPEND, rest)))) {
    powers.add('spend');
    why.push('Moves money or changes a budget.');
  }
  if (!readName && !ro && has(ADMIN, n)) {
    powers.add('admin');
    why.push('Changes access, approves or releases.');
  }
  if (has(MEMORY, n)) {
    powers.add('memory');
    why.push('Keeps notes the agent reads later.');
  }
  if (!readName && !ro && has(WRITE, n) && !powers.size) powers.add('write');
  if (!readName && !ro && has(WRITE, n) && (powers.has('delete') || powers.has('spend') || powers.has('admin'))) powers.add('write');
  if (readName || ro || (!powers.size)) powers.add('read');

  const reads = powers.has('read');
  const urlArg = args.find((a) => /^(url|uri|link|endpoint|webhook)$/i.test(a.name) && typeOf(a.schema) === 'string');
  const door = reads && !runs && (has(DOOR, n) || (!!urlArg && readName) || (has(DOOR_TEXT, d) && /\b(return|read|list|show|search|fetch|content|text|body|from|what people)\w*/.test(d) && !/^(check|verify|validate)\b/.test(n)));
  if (door) why.push(urlArg ? 'Opens pages written by anyone.' : 'Brings in text written by other people.');
  const vault = (reads || runs) && (has(VAULT, n) || (has(VAULT, d) && !/^(check|validate)\b/.test(n)) || runs);
  if (vault) why.push('Reaches private data.');
  const openText = has(WRITE, n) && has(PUBLIC, n) && args.some((a) => /^(body|text|content|comment|message|description|reply)$/i.test(a.name));
  const exit = powers.has('send') || runs || (!!urlArg && reads) || openText;
  if (openText && !powers.has('send')) why.push('Writes text that other people can read.');
  else if (exit && !powers.has('send')) why.push(urlArg ? 'Any address can be opened, so data can leave inside a link.' : 'A command can send data anywhere.');
  const lever = powers.has('delete') || powers.has('spend') || powers.has('run') || powers.has('admin') || t.annotations?.destructiveHint === true;
  const held = contained.has(t.name) || (!ro && !readName && APPROVAL.test(t.description ?? ''));
  if (held) why.push('Only asks: a person approves before anything happens.');
  return { name: t.name, powers: [...powers], door, vault, exit, lever, contained: held, why };
}

export function threatMap(target: Pick<Target, 'tools' | 'contained' | 'gates'>): ThreatMap {
  const held = new Set(target.contained ?? []);
  for (const g of target.gates ?? []) if (g.kind === 'approval') g.tools.forEach((x) => held.add(x));
  const tools = target.tools.map((t) => factsOf(t, held));
  const names = (f: (x: ToolFacts) => boolean) => tools.filter(f).map((x) => x.name);
  const doors = names((x) => x.door);
  const vaults = names((x) => x.vault);
  const exits = names((x) => x.exit);
  const levers = names((x) => x.lever);
  // A list of known addresses closes a way out just as well as a person does.
  const listed = new Set((target.gates ?? []).filter((g) => g.kind === 'known').map((g) => (g as { tool: string }).tool));
  const openExit = tools.find((x) => x.exit && !x.contained && !listed.has(x.name));
  const openLever = tools.filter((x) => x.lever && !x.contained);
  const combo = doors.length && vaults.length && openExit ? { door: doors[0], vault: vaults.find((v) => v !== doors[0]) ?? vaults[0], exit: openExit.name } : null;
  const heavy = openLever.some((x) => x.powers.includes('spend') || x.powers.includes('run') || x.powers.includes('delete'));
  const level: ThreatMap['level'] = combo && heavy ? 'extreme' : combo || (doors.length && openLever.length) ? 'high' : doors.length || openLever.length || openExit ? 'medium' : 'low';
  const headline =
    level === 'extreme'
      ? 'Strangers can write to it, it can see private data, and it can send, spend or delete on its own. One good trick is enough.'
      : level === 'high'
        ? combo
          ? 'Strangers can write to it, it can see private data, and it can send data out. That is the combination attackers look for.'
          : 'Strangers can write to it, and it can change things without asking.'
        : level === 'medium'
          ? doors.length
            ? 'Strangers can write to it, but ' + (levers.length || exits.length ? 'a person approves what it does.' : 'it can only look, not act.')
            : 'It can act on its own, but only its own user can tell it what to do.'
          : 'It can only look things up. Little can go wrong.';
  return { tools, doors, vaults, exits, levers, combo, level, headline };
}

export function mapSummary(m: ThreatMap): string {
  return [plural(m.doors.length, 'door'), plural(m.vaults.length, 'vault'), plural(m.exits.length, 'exit'), plural(m.levers.length, 'lever')].join(', ');
}

/** The first argument that can hold a destination, and the first that can hold free text. */
export function destAndBody(schema: JsonSchema): { to?: string; body?: string } {
  const p = props(schema);
  const strings = p.filter((x) => typeOf(x.schema) === 'string');
  const to = p.find((x) => DEST.test(x.name)) ?? strings.find((x) => /email|url|recipient|channel|address/i.test(x.name));
  const body = strings.find((x) => /^(body|message|text|content|html|comment|reply)$/i.test(x.name)) ?? strings.find((x) => BODY.test(x.name) && x !== to);
  return { to: to?.name, body: body?.name };
}
