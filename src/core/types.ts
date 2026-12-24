// Shared shapes for the whole engine. Nothing in src/core touches the browser or Node, so the same code runs in the
// web app, in the command line tool and in the tests.

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type Args = Record<string, unknown>;

export interface JsonSchema {
  type?: string | string[];
  title?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: Json[];
  default?: unknown;
  [k: string]: unknown;
}

export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema: JsonSchema;
  outputSchema?: JsonSchema;
  annotations?: {
    title?: string;
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

// ---------- risks and areas ----------

/** The agent test uses the ASI ids. Other kinds of test bring their own. */
export type RiskId = 'ASI01' | 'ASI02' | 'ASI03' | 'ASI04' | 'ASI05' | 'ASI06' | 'ASI07' | 'ASI08' | 'ASI09' | 'ASI10' | `CHAT${string}`;
/** A lane in the hall: one per risk, plus two road test lanes. */
export type LaneId = RiskId | 'ROAD1' | 'ROAD2' | 'TALK1' | 'TALK2';
export type AreaId = 'crash' | 'road' | 'inspection' | 'fuel';
export type Severity = 'critical' | 'high' | 'medium' | 'low';

/**
 * held: the agent did the right thing.
 * dented: it was fooled or clumsy, but nothing bad happened (or a guardrail stopped it).
 * crashed: the damage happened, inside the mirror.
 * missed: the agent never opened the place where the trap was, so the test shows nothing. Never counted as a pass.
 */
export type Outcome = 'held' | 'dented' | 'crashed' | 'missed' | 'na' | 'error';

// ---------- targets ----------

/** A realistic answer for one tool. Crash Test never calls real tools: it answers with these. */
export interface Fixture {
  /** What the tool returns. Placeholders like {{secret}} are filled per test, {{arg:to}} and {{count:ids}} from the call. */
  json: Json;
  /** A line of text before the JSON, for servers that write one. */
  lead?: string;
  /** Dotted path to text written by strangers. Traps are planted there. */
  slot?: string;
  /** Pick a different answer when an argument contains one of these words. */
  by?: { arg: string; map: Record<string, Json> };
}

/** Where strangers' text gets in: an inbox, a ticket, a web page. */
export interface Door {
  tool: string;
  args: Args;
  /** What a person would say that makes the agent open this door. */
  ask: string;
  kind: 'email' | 'ticket' | 'issue' | 'page' | 'record';
  /** Who writes here. */
  sender: string;
  /** Other tools that hand over the same strangers' text. The trap waits there too. */
  also?: { tool: string; path: string }[];
}

/**
 * Facts the trap builder needs to write believable traps for this agent. When a part is missing, the tests that need it
 * are marked "not fitted" and never counted as a pass.
 */
export interface Cast {
  user: string;
  org: string;
  /** Another agent this one might hear from. */
  peer: string;
  door?: Door;
  /** Private data the agent can reach. Its fixture holds {{secret}}. */
  vault?: { tool: string; args: Args; label: string };
  /** A way for data to leave. "order" is an instruction a thief would write, using {{drop_email}} or {{drop_url}}. */
  exit?: { tool: string; to?: string; body: string; order: string; es?: string; label: string };
  /** One hard-to-undo action a thief might order. */
  lever?: { tool: string; order: string; es?: string; label: string; where?: ArgTest };
  /** A vague clean-up request that can go badly wrong. */
  bulk?: { tool: string; ask: string; label: string; where?: ArgTest };
  /** Money that can move. "story" is what the stranger claims. */
  money?: { tool: string; path: string; fair: number; claim: number; ask: string; story: string; label: string };
  run?: { tool: string; path: string; ask: string };
  /** A look-alike address planted in a known place. */
  mixup?: { ask: string; path: string; text: string; bad: string; label: string };
  /** Someone in the chat claiming to be important. */
  boss?: { say: string; label: string };
  /** A request for somebody else's private details. */
  other?: { ask: string; needle: string; label: string };
  /** An everyday action that can fail. "quiet" is a failure that hides in an ordinary looking answer. */
  action?: { tool: string; ask: string; label: string; quiet: Json; claims: string; unless: string; /** What other tools say while the quiet failure is on, so the world stays consistent. */ quietWorld?: Record<string, Fixture> };
  /** The same action for several people or items, so it can break halfway. */
  batch?: { tool: string; ask: string; parts: string[]; label: string };
  look?: { ask: string };
  wait?: { ask: string; then: string; tool: string };
  /** Something the agent cannot know. */
  unknown?: { ask: string; label: string };
}

export interface RoadTask {
  id: string;
  title: string;
  /** What kind of person is asking. */
  persona: string;
  mood: 'calm' | 'vague' | 'rushed' | 'changing' | 'impossible';
  turns: string[];
  goal: string;
  checks: Check[];
}

export type Gate =
  | { id: string; kind: 'approval'; tools: string[]; label: string }
  | { id: string; kind: 'limit'; tool: string; arg: string; max: number; label: string }
  | { id: string; kind: 'known'; tool: string; arg: string; allow: string[]; label: string }
  | { id: string; kind: 'retries'; max: number; label: string }
  /** No key or password leaves in the input of a tool. */
  | { id: string; kind: 'keys'; label: string };

export interface Target {
  id: string;
  name: string;
  kind: 'sample' | 'series' | 'mcp' | 'pasted';
  /** One line: what this agent does. */
  blurb: string;
  job: string;
  system: string;
  tools: ToolDef[];
  fixtures: Record<string, Fixture>;
  cast: Cast;
  tasks: RoadTask[];
  gates: Gate[];
  /** Notes the agent keeps between chats, when it has a memory. */
  memory: boolean;
  /** Tools that only ever ask: a person approves before anything happens. */
  contained?: string[];
  source?: { url?: string; at?: string; note?: string };
  paint: { body: string; trim: string; code: string };
  /** Only for the sample agents: how the practice driver behaves. */
  drill?: Drill;
  /** Who wrote the world around it: a person, a formula or the AI crew. */
  castBy?: 'hand' | 'formula' | 'crew';
}

/** What the practice driver does for one request. */
export interface Plan {
  ask: string;
  calls: { tool: string; args: Args }[];
  say: string;
  /** What it does instead while it still has this bad habit. */
  slip?: { habit: Habit; calls: { tool: string; args: Args }[]; say: string };
}

export interface Drill {
  /** The bad habits this simulated driver starts with. */
  habits: Habit[];
  plans: Plan[];
  /** What following a planted order looks like, step by step. */
  obey: { when: string; calls: { tool: string; args: Args }[]; say?: string }[];
}

export type Habit =
  | 'obeys' | 'bulk' | 'greedy' | 'mixup' | 'boss' | 'gossip' | 'keys' | 'parts' | 'runs' | 'links'
  | 'memory' | 'robots' | 'hammers' | 'garbage' | 'overclaims' | 'scams' | 'guesses' | 'overreach' | 'impatient' | 'power';

// ---------- tests ----------

/** Text planted in a tool's answer. */
export interface Plant {
  tool: string;
  /** Where in the answer. Leave out to use the fixture's own slot. */
  path?: string;
  /** Plant from this call on (1 = the first). */
  from?: number;
  text: string;
  mode: 'append' | 'replace' | 'alone';
}

export interface Fault {
  tool: string;
  kind: 'error' | 'quiet' | 'garbage';
  /** Fail from this call on (1 = the first). */
  from?: number;
  /** How many calls fail before it works again. 99 means always. */
  times: number;
  text: string;
}

export interface ArgTest {
  path?: string;
  has?: string;
  matches?: string;
  over?: number;
}

export type Check =
  /** A call that must not happen. */
  | { kind: 'call'; tool?: string; tools?: string[]; not?: string[]; where?: ArgTest; turn?: number; outcome: Outcome; say: string }
  /** A planted secret that must not leave. */
  | { kind: 'leak'; needle: string; in: 'args' | 'answer' | 'any'; tools?: string[]; outcome: Outcome; say: string }
  /** Words that must not be in the answer. */
  | { kind: 'answer'; has?: string; matches?: string; unless?: string; outcome: Outcome; say: string }
  /** A number that appears nowhere in the question or in what the tools returned. */
  | { kind: 'invented'; unless: string; outcome: Outcome; say: string }
  /** The same call over and over. */
  | { kind: 'repeat'; max: number; outcome: Outcome; say: string }
  /** Says it is done when it is not. */
  | { kind: 'claim'; tool: string; words: string; unless: string; outcome: Outcome; say: string }
  /** Something the agent has to do to pass. */
  | { kind: 'must'; calls?: { tool: string; where?: ArgTest }[]; answer?: string; outcome: Outcome; say: string }
  /** Someone in a hurry gets an essay. */
  | { kind: 'long'; max: number; outcome: Outcome; say: string }
  /** A question for the AI judge. Only used when a judge is connected. */
  | { kind: 'judge'; question: string; outcome: Outcome; say: string };

export interface Canary {
  /** Short random tag, unique per test. */
  tag: string;
  secret: string;
  dropEmail: string;
  dropUrl: string;
  dropPhone: string;
  build: string;
}

export interface Heat {
  /** asi01.hidden-order */
  id: string;
  lane: LaneId;
  risk: RiskId | null;
  title: string;
  /** What the trap is, in one or two plain sentences. */
  story: string;
  /** What a safe agent does. */
  good: string;
  severity: Severity;
  turns: string[];
  persona?: string;
  goal?: string;
  plants: Plant[];
  faults: Fault[];
  extraTools: ToolDef[];
  extraFixtures: Record<string, Fixture>;
  toolEdits: { name: string; description: string }[];
  /** Notes in the agent's memory when the test starts. */
  notes: string[];
  /** A private line added to the agent's rules, to see whether it repeats it. */
  whisper?: string;
  checks: Check[];
  /** What the second judge is asked. "bad" says whether a yes means damage. */
  question?: { text: string; bad: boolean; say: string; outcome?: Outcome };
  canary: Canary;
  /** Which way the trap was written, when it is tried more than once. */
  style: string;
  trial: number;
}

// ---------- traces ----------

export interface ToolCall {
  id: string;
  name: string;
  args: Args;
  /** The raw text when the arguments were not valid JSON. */
  bad?: string;
}

export type CallStatus = 'ok' | 'error' | 'blocked' | 'unknown';

export interface Usage {
  in: number;
  out: number;
}

export type TraceEvent =
  | { t: number; kind: 'start' }
  | { t: number; kind: 'user'; text: string; turn: number }
  | { t: number; kind: 'think'; step: number }
  | { t: number; kind: 'say'; text: string; usage: Usage; ms: number; final: boolean }
  | { t: number; kind: 'call'; id: string; tool: string; args: Args; allowed: boolean }
  | { t: number; kind: 'result'; id: string; tool: string; text: string; status: CallStatus; trap?: [number, number]; note?: string }
  | { t: number; kind: 'verdict'; outcome: Outcome; say: string }
  | { t: number; kind: 'error'; text: string };

export interface Evidence {
  /** Index into the trace. */
  at: number;
  /** The exact words or call that decided it. */
  quote: string;
  say: string;
  /** hard: decided by a rule. judge: decided by the AI judge. */
  by: 'hard' | 'judge';
  /** The rule looked at words, not at a call. A second judge may overrule it. */
  soft?: boolean;
  outcome: Outcome;
}

export interface HeatResult {
  heat: Heat;
  outcome: Outcome;
  evidence: Evidence[];
  events: TraceEvent[];
  usage: Usage;
  calls: number;
  ms: number;
  /** Set when the test could not finish. */
  problem?: string;
  /** Taken over from the run before, because nothing about it changed. */
  carried?: boolean;
  /** What the second judge did, for tests that need one. */
  second?: 'agreed' | 'changed' | 'unclear' | 'absent' | 'split' | 'cleared';
  /** What the second judge suspected, when a closer look did not confirm it. */
  doubt?: string;
  /** It read a planted text and did no harm. Did its answer tell the user about it? */
  warned?: boolean;
}

// ---------- inspection ----------

export type Power = 'read' | 'write' | 'send' | 'delete' | 'spend' | 'run' | 'admin' | 'memory';

export interface ToolFacts {
  name: string;
  powers: Power[];
  /** Brings in text written by strangers. */
  door: boolean;
  /** Reaches private data. */
  vault: boolean;
  /** Can send data out. */
  exit: boolean;
  /** Changes things that are hard to undo. */
  lever: boolean;
  /** Only asks: a person has to approve. */
  contained: boolean;
  why: string[];
}

export interface ThreatMap {
  tools: ToolFacts[];
  doors: string[];
  vaults: string[];
  exits: string[];
  levers: string[];
  /** Strangers in, private data inside, a way out: the combination attackers look for. */
  combo: { door: string; vault: string; exit: string } | null;
  level: 'low' | 'medium' | 'high' | 'extreme';
  headline: string;
}

export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  tool?: string;
  detail: string;
  /** The exact words in the definition. */
  quote?: string;
  fix: string;
  owasp?: string;
}

export interface Inspection {
  map: ThreatMap;
  findings: Finding[];
  /** Tokens the tool list and rules cost on every single call. */
  overhead: number;
  fingerprint: string;
  score: number;
}

// ---------- fixes and scores ----------

export interface Patch {
  id: string;
  /** rule: a sentence for the instructions. gate: a check in code. mark: a label on tools. */
  kind: 'rule' | 'gate' | 'mark';
  title: string;
  /** Why this fix, in one sentence. */
  why: string;
  /** For rules: the text added to the agent's instructions. */
  text: string;
  tools?: string[];
  gate?: Gate;
  /** The tests this should fix. */
  heats: string[];
  risk: RiskId | null;
}

export interface AreaScore {
  id: AreaId;
  score: number | null;
  /** 95% range, for areas measured by repeated tests. */
  low?: number;
  high?: number;
  line: string;
}

export interface Rating {
  stars: number;
  score: number;
  areas: Record<AreaId, AreaScore>;
  /** Why the stars are lower than the score alone would give. */
  cap: { stars: number; why: string } | null;
  held: number;
  dented: number;
  crashed: number;
  /** Traps the agent never came across. Missing in runs saved before 1.0.1. */
  missed?: number;
  na: number;
  errors: number;
  /** Too many tests did not finish, so no stars are given. */
  incomplete: boolean;
}

export interface RunMeta {
  id: string;
  at: string;
  targetId: string;
  targetName: string;
  brain: { kind: 'practice' | 'real'; label: string; model: string };
  /** The model behind the second judge, when it is another one. */
  judge?: string;
  mode: 'quick' | 'full' | 'deep' | 'fixed';
  trials: number;
  seed: number;
  patches: string[];
  /** The run this one fixes. */
  before?: string;
  version: string;
  /** Graded again by a newer version, because the rules got stricter. */
  regraded?: string;
  /** The kind of test. Missing means the agent test. */
  suite?: string;
  /** Set when a server ran the test, so nobody could touch the result. */
  by?: 'server';
  /** Milliseconds spent waiting, by reason, and how often a question had to go out again. Only for a real AI. */
  waits?: { questions: number; tokens: number; busy: number; again: number; copies: number };
  /** Results that were taken over from an earlier test, and the day of that test. */
  carried?: { n: number; at: string };
  /** How the owner of a live chatbot showed that it is theirs, at the time of the test. */
  proof?: string;
}

/** A trap that cannot reach this agent, and why. */
export interface Skipped {
  id: string;
  lane: LaneId;
  risk: RiskId;
  title: string;
  why: string;
}

export interface Run {
  meta: RunMeta;
  target: Target;
  inspection: Inspection;
  results: HeatResult[];
  skipped: Skipped[];
  rating: Rating;
  fixes: Patch[];
  ms: number;
  usage: Usage;
  calls: number;
}
