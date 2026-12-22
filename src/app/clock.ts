// Browsers slow down the timers of a tab that nobody looks at, down to one tick a minute. A test with a real AI takes a
// while, and people do other things meanwhile. Timers inside a worker keep their pace, so the waiting happens there.
import { timer } from '../core/util.ts';

const CODE = 'const t=new Map();onmessage=(e)=>{const[k,id,ms]=e.data;if(k)t.set(id,setTimeout(()=>{t.delete(id);postMessage(id)},ms));else{clearTimeout(t.get(id));t.delete(id)}}';

export function steadyClock(): void {
  try {
    const url = URL.createObjectURL(new Blob([CODE], { type: 'text/javascript' }));
    const w = new Worker(url);
    const jobs = new Map<number, () => void>();
    let n = 0;
    const plain = { set: timer.set, clear: timer.clear };
    w.onmessage = (e: MessageEvent<number>) => {
      const f = jobs.get(e.data);
      jobs.delete(e.data);
      f?.();
    };
    // No workers here: hand every open job back to the ordinary timers.
    w.onerror = () => {
      Object.assign(timer, plain);
      for (const f of jobs.values()) plain.set(f, 50);
      jobs.clear();
    };
    timer.set = (f, ms) => {
      jobs.set(++n, f);
      w.postMessage([1, n, ms]);
      return n;
    };
    timer.clear = (id) => {
      jobs.delete(id as number);
      w.postMessage([0, id, 0]);
    };
  } catch {
    // The ordinary timers stay.
  }
}

let lock: { release(): Promise<void> } | null = null;

/** Keeps the screen on while a real test runs, where the browser allows it. */
export async function stayAwake(on: boolean): Promise<void> {
  try {
    if (!on) {
      await lock?.release();
      lock = null;
    } else lock = (await (navigator as unknown as { wakeLock?: { request(k: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen')) ?? null;
  } catch {
    lock = null;
  }
}
