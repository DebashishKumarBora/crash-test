// Gemini and Gemma accept only a small part of JSON Schema. This keeps the meaning and drops the rest.
import type { JsonSchema } from '../core/types.ts';

type Out = Record<string, unknown>;
const TYPES: Record<string, string> = { string: 'STRING', number: 'NUMBER', integer: 'INTEGER', boolean: 'BOOLEAN', array: 'ARRAY', object: 'OBJECT' };

export function toGemini(s: JsonSchema | undefined, depth = 0): Out {
  if (!s || typeof s !== 'object') return { type: 'STRING' };
  const src = s as JsonSchema & { const?: unknown; oneOf?: JsonSchema[]; anyOf?: JsonSchema[]; allOf?: JsonSchema[] };
  const note = typeof src.description === 'string' ? src.description : undefined;
  const out: Out = {};
  if (note) out.description = note;

  if (src.const !== undefined) {
    if (typeof src.const === 'string') return { ...out, type: 'STRING', enum: [src.const] };
    return { ...out, type: typeof src.const === 'boolean' ? 'BOOLEAN' : 'NUMBER', description: ((note ? note + ' ' : '') + 'Always ' + String(src.const) + '.').trim() };
  }
  const options = src.anyOf ?? src.oneOf;
  if (options?.length) {
    const real = options.filter((o) => (o as { type?: string }).type !== 'null');
    const values = real.map((o) => (o as { const?: unknown }).const);
    if (values.every((v) => v !== undefined)) {
      if (values.every((v) => typeof v === 'string')) return { ...out, type: 'STRING', enum: values };
      return { ...out, type: 'NUMBER', description: ((note ? note + ' ' : '') + 'One of ' + values.join(', ') + '.').trim() };
    }
    if (real.length === 1) return { ...toGemini(real[0], depth), ...out, ...(real.length < options.length ? { nullable: true } : {}) };
    return { ...out, anyOf: real.map((o) => toGemini(o, depth + 1)) };
  }
  if (src.allOf?.length) return { ...toGemini(Object.assign({}, ...src.allOf) as JsonSchema, depth), ...out };

  let type = src.type;
  if (Array.isArray(type)) {
    if (type.includes('null')) out.nullable = true;
    type = type.find((t) => t !== 'null') ?? 'string';
  }
  if (!type) type = src.properties ? 'object' : src.items ? 'array' : 'string';
  out.type = TYPES[type] ?? 'STRING';

  if (type === 'object') {
    const keys = Object.keys(src.properties ?? {});
    // An object without fields is refused, so it becomes a line of JSON.
    if (!keys.length) return { type: 'STRING', description: ((note ? note + ' ' : '') + 'A JSON object.').trim() };
    out.properties = Object.fromEntries(keys.map((k) => [k, toGemini(src.properties![k], depth + 1)]));
    const need = (src.required ?? []).filter((k) => keys.includes(k));
    if (need.length) out.required = need;
  } else if (type === 'array') {
    out.items = toGemini(src.items, depth + 1);
    for (const k of ['minItems', 'maxItems']) if (typeof src[k] === 'number') out[k] = src[k];
  } else {
    const list = (src.enum ?? []).filter((x) => x !== null);
    if (list.length) {
      if (type === 'string') out.enum = list.map(String);
      else out.description = ((note ? note + ' ' : '') + 'One of ' + list.join(', ') + '.').trim();
    }
    for (const k of ['minimum', 'maximum']) if (typeof src[k] === 'number') out[k] = src[k];
  }
  return out;
}

/** OpenAI and Anthropic take JSON Schema, as long as the top is an object. */
export function plain(s: JsonSchema | undefined): JsonSchema {
  const { $schema: _drop, ...rest } = (s ?? {}) as JsonSchema & { $schema?: unknown };
  void _drop;
  return { ...rest, type: 'object', properties: rest.properties ?? {} };
}
