// Validates a model's JSON answer against the response schema it was asked to follow.
// The schemas in prompts.ts use Gemini's OpenAPI subset (type names in capitals);
// toJsonSchema() turns the same schema into standard JSON Schema for other providers.

export interface Schema {
  type: 'OBJECT' | 'ARRAY' | 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN';
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: string[];
}

function typeName(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function walk(value: unknown, schema: Schema, path: string, errors: string[]): void {
  switch (schema.type) {
    case 'OBJECT': {
      if (typeName(value) !== 'object') {
        errors.push(`${path}: expected an object, got ${typeName(value)}`);
        return;
      }
      const obj = value as Record<string, unknown>;
      const props = schema.properties ?? {};
      for (const key of schema.required ?? []) {
        if (!(key in obj) || obj[key] === undefined) errors.push(`${path}.${key}: required property is missing`);
      }
      // Keys the schema does not name are ignored: nothing reads them, so they cannot break anything.
      for (const [key, v] of Object.entries(obj)) {
        const sub = props[key];
        if (sub) walk(v, sub, `${path}.${key}`, errors);
      }
      return;
    }
    case 'ARRAY': {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected an array, got ${typeName(value)}`);
        return;
      }
      if (schema.items) value.forEach((v, i) => walk(v, schema.items!, `${path}[${i}]`, errors));
      return;
    }
    case 'STRING':
      if (typeof value !== 'string') errors.push(`${path}: expected a string, got ${typeName(value)}`);
      else if (schema.enum && !schema.enum.includes(value)) errors.push(`${path}: "${value}" is not one of ${schema.enum.join(', ')}`);
      return;
    case 'NUMBER':
      if (typeof value !== 'number' || !Number.isFinite(value)) errors.push(`${path}: expected a number, got ${typeName(value)}`);
      return;
    case 'INTEGER':
      if (typeof value !== 'number' || !Number.isInteger(value)) errors.push(`${path}: expected an integer, got ${typeName(value)}`);
      return;
    case 'BOOLEAN':
      if (typeof value !== 'boolean') errors.push(`${path}: expected true or false, got ${typeName(value)}`);
      return;
  }
}

const MAX_ERRORS = 10;

/** Every way `value` breaks `schema`, as "$.path: problem" lines (at most 10); empty when it is valid. */
export function validate(value: unknown, schema: Schema): string[] {
  const errors: string[] = [];
  walk(value, schema, '$', errors);
  return errors.slice(0, MAX_ERRORS);
}

/** Parses the answer text and validates it. `errors` is empty only when the answer is valid. */
export function parseAndValidate(text: string, schema: Schema): { value?: unknown; errors: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { errors: [`the answer is not valid JSON (${(e as Error).message})`] };
  }
  return { value, errors: validate(value, schema) };
}

/** The same schema as standard JSON Schema, closed to extra properties (what Claude's structured output expects). */
export function toJsonSchema(schema: Schema): Record<string, unknown> {
  switch (schema.type) {
    case 'OBJECT':
      return {
        type: 'object',
        properties: Object.fromEntries(Object.entries(schema.properties ?? {}).map(([k, v]) => [k, toJsonSchema(v)])),
        required: schema.required ?? [],
        additionalProperties: false,
      };
    case 'ARRAY':
      return schema.items ? { type: 'array', items: toJsonSchema(schema.items) } : { type: 'array' };
    case 'STRING':
      return schema.enum ? { type: 'string', enum: schema.enum } : { type: 'string' };
    case 'NUMBER':
      return { type: 'number' };
    case 'INTEGER':
      return { type: 'integer' };
    case 'BOOLEAN':
      return { type: 'boolean' };
  }
}

/**
 * Best-effort read of a JSON answer that is still arriving: closes the open string,
 * arrays and objects and parses what is there. Undefined when nothing parses yet.
 * Used only for the live preview; the finished answer is always parsed and validated in full.
 */
export function parsePartialJson(text: string): unknown {
  let inString = false;
  let escaped = false;
  let lastSafe = -1; // the last structural character outside a string: the text can be cut there
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === ',' || ch === '{' || ch === '[' || ch === '}' || ch === ']') lastSafe = i;
  }
  const attempts: string[] = [];
  if (inString && !escaped) attempts.push(text + '"' + closers(text + '"'));
  attempts.push(text + closers(text));
  if (lastSafe >= 0) {
    const cut = text.slice(0, lastSafe + 1).replace(/,\s*$/, '');
    attempts.push(cut + closers(cut));
  }
  for (const a of attempts) {
    try {
      return JSON.parse(a.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      /* try the next way of closing it */
    }
  }
  return undefined;
}

function closers(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') stack.pop();
  }
  return stack.reverse().join('');
}
