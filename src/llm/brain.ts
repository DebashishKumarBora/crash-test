// One shape for every AI model. Each provider turns this into its own format.
import type { ToolCall, ToolDef, Usage } from '../core/types.ts';

export type Msg =
  | { role: 'user'; text: string }
  /** "raw" is the provider's own copy of the turn. Some models need it back word for word. */
  | { role: 'agent'; text: string; calls: ToolCall[]; raw?: unknown }
  | { role: 'tools'; results: { id: string; name: string; text: string; error: boolean }[] };

export interface Ask {
  system: string;
  messages: Msg[];
  tools: ToolDef[];
  /** Longest answer, in tokens. */
  max?: number;
  /** Ask for plain JSON. */
  json?: boolean;
  signal?: AbortSignal;
}

export interface Reply {
  text: string;
  calls: ToolCall[];
  usage: Usage;
  ms: number;
  raw?: unknown;
}

/** Where the time went, in milliseconds, and how often a question had to go out again. */
export interface Waits {
  /** Held back by the limit of questions a minute. */
  questions: number;
  /** Held back by the limit of tokens a minute. */
  tokens: number;
  /** The service was overloaded or could not be reached. */
  busy: number;
  again: number;
  copies: number;
}

export interface Brain {
  kind: 'practice' | 'real';
  label: string;
  model: string;
  reply(ask: Ask): Promise<Reply>;
  /** Only when something keeps the pace. */
  waits?(): Waits;
}

/** Something went wrong with the AI service, said in plain words. */
export class BrainError extends Error {
  /** key: the key is wrong. quota: the free amount is used up. busy: try again later. bad: the request was refused. */
  kind: 'key' | 'quota' | 'busy' | 'bad' | 'network' | 'credit';
  retryMs?: number;
  /** The service itself has trouble. Asking less often does not help, only trying again does. */
  overload?: boolean;
  /** Which limit was hit, and how high it is when the service says so. */
  limit?: { of: 'questions' | 'tokens'; value?: number };
  constructor(kind: BrainError['kind'], message: string, retryMs?: number) {
    super(message);
    this.name = 'BrainError';
    this.kind = kind;
    this.retryMs = retryMs;
  }
}
