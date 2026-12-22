// Addresses inside the app: #/report/abc
export type Page = (root: HTMLElement, args: string[]) => (() => void) | void | Promise<(() => void) | void>;

const pages = new Map<string, Page>();
let leave: (() => void) | null = null;
let token = 0;

export function page(name: string, p: Page): void {
  pages.set(name, p);
}

export function go(to: string): void {
  const next = '#/' + to;
  if (location.hash === next) void show();
  else location.hash = next;
}

export function here(): string[] {
  return location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
}

let onShow: ((name: string) => void) | null = null;

export async function show(): Promise<void> {
  const mine = ++token;
  const [name = '', ...args] = here();
  const p = pages.get(name) ?? pages.get('')!;
  leave?.();
  leave = null;
  document.querySelectorAll('dialog').forEach((d) => d.close());
  // Every visit gets its own box, so a page that is still loading cannot write into the next one.
  const root = document.createElement('div');
  document.getElementById('page')!.replaceChildren(root);
  onShow?.(name);
  window.scrollTo(0, 0);
  const off = await p(root, args);
  if (mine !== token) {
    if (typeof off === 'function') off();
    return;
  }
  leave = typeof off === 'function' ? off : null;
}

export function routes(f: (name: string) => void): void {
  onShow = f;
  addEventListener('hashchange', () => void show());
  void show();
}
