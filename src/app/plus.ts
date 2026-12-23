// Places where a hosted edition can add something. In the free version all of them are empty.
import type { Patch, Run, Target } from '../core/types.ts';
import type { Page } from './router.ts';

type Bit = Node | string | null | false | undefined;

/** Something else that can be tested from the first page, for example a live chatbot. */
export interface Extra {
  id: string;
  name: string;
  /** One line under the name. */
  sub: string;
  /** Where it is reached, for the third field of the bar. */
  place: string;
  /** false: something has to be done first, and "open" leads there. */
  ready: boolean;
  tests: (mode: 'quick' | 'full' | 'deep') => number;
  note: (mode: 'quick' | 'full' | 'deep') => string;
  start: (mode: 'quick' | 'full' | 'deep') => void;
  open: () => void;
}

export interface Plus {
  /** Extra links in the header: address, word, and "end" for the last place. */
  nav: () => [string, string, 'end'?][];
  /** A button at the right end of the header. */
  corner: (() => HTMLElement) | null;
  /** More buttons above a report. */
  actions: ((run: Run) => Bit)[];
  /** More notes above a report. */
  notes: ((run: Run) => Bit)[];
  /** Called when a run was saved on this device. */
  saved: ((run: Run) => void)[];
  /** Called when an own agent was saved or deleted on this device. */
  agents: ((t: Target | null, id: string) => void)[];
  /** Looks elsewhere for a run that is not on this device. */
  find: ((id: string) => Promise<Run | undefined>) | null;
  /** The part "Under the bonnet" for other kinds of test. */
  bonnet: Record<string, (run: Run) => HTMLElement>;
  /** What the repair page shows for other kinds of test. */
  repairs: Record<string, (run: Run) => HTMLElement>;
  /** Lines under the bar on the first page. */
  setup: ((t: Target) => Bit)[];
  /** More things to test, above the agents, and what adds one more. */
  targets: () => Extra[];
  add: [string, string] | null;
  /** The first lines people read. */
  hero: [string, string] | null;
  /** The body of the page "How it works", after the usual one. */
  method: (() => Bit)[];
  /** A relay for MCP servers that do not talk to browsers. */
  relay: string;
  /** More pages, or other versions of the usual ones. */
  pages: Record<string, Page>;
  /** Awaited before the first page is shown. */
  ready: (() => Promise<void>)[];
  /** Draws the header again. Set by the app. */
  repaint: () => void;
  /** Draws the page again, for example after signing in. Set by the app. */
  reload: () => void;
  /** May run a test somewhere else. True means: it is taken care of. */
  start: ((t: Target) => boolean) | null;
  repair: ((before: Run, fixes: Patch[], all: boolean) => boolean) | null;
  /** What the key window says about a service that needs no key. */
  keyless: (() => Bit) | null;
}

export const plus: Plus = { nav: () => [], corner: null, actions: [], notes: [], saved: [], agents: [], find: null, bonnet: {}, repairs: {}, setup: [], targets: () => [], add: null, hero: null, method: [], relay: '', pages: {}, ready: [], repaint: () => {}, reload: () => {}, start: null, repair: null, keyless: null };
