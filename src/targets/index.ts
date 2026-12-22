import type { Target } from '../core/types.ts';
import { pip } from './pip.ts';
import { otto } from './otto.ts';
import { dex } from './dex.ts';
import { campaignOps } from './campaign-ops.ts';

export const SAMPLES: Target[] = [pip, otto, dex];
export const BUILT_IN: Target[] = [pip, otto, dex, campaignOps];
export const builtIn = (id: string): Target | undefined => BUILT_IN.find((t) => t.id === id);
export { pip, otto, dex, campaignOps };
