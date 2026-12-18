import { describe, expect, it } from 'vitest';
import { parseAndValidate, parsePartialJson, toJsonSchema, validate, type Schema } from '../src/lib/schema';
import { RECIPE_SCHEMA } from '../src/lib/prompts';

const schema: Schema = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    servings: { type: 'INTEGER' },
    kind: { type: 'STRING', enum: ['a', 'b'] },
    lines: { type: 'ARRAY', items: { type: 'OBJECT', properties: { text: { type: 'STRING' } }, required: ['text'] } },
  },
  required: ['name', 'lines'],
};

describe('validate', () => {
  it('accepts a valid value, and ignores keys the schema does not name', () => {
    expect(validate({ name: 'Dal', lines: [{ text: 'x' }], extra: 1 }, schema)).toEqual([]);
  });

  it('names the path of every problem', () => {
    expect(validate({ servings: 2.5, kind: 'c', lines: [{ text: 1 }, {}] }, schema)).toEqual([
      '$.name: required property is missing',
      '$.servings: expected an integer, got number',
      '$.kind: "c" is not one of a, b',
      '$.lines[0].text: expected a string, got number',
      '$.lines[1].text: required property is missing',
    ]);
  });

  it('reports a wrong top-level type and stops at 10 errors', () => {
    expect(validate([], schema)).toEqual(['$: expected an object, got array']);
    const many = { name: 'x', lines: Array.from({ length: 20 }, () => ({ text: 0 })) };
    expect(validate(many, schema)).toHaveLength(10);
  });
});

describe('parseAndValidate', () => {
  it('says when the answer is not JSON', () => {
    const { value, errors } = parseAndValidate('Sure! {"name"', schema);
    expect(value).toBeUndefined();
    expect(errors[0]).toMatch(/^the answer is not valid JSON/);
  });

  it('returns the value with its errors', () => {
    expect(parseAndValidate('{"name":"Dal","lines":[]}', schema)).toEqual({ value: { name: 'Dal', lines: [] }, errors: [] });
  });
});

describe('toJsonSchema', () => {
  it('lowercases types and closes objects', () => {
    expect(toJsonSchema(schema)).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string' },
        servings: { type: 'integer' },
        kind: { type: 'string', enum: ['a', 'b'] },
        lines: {
          type: 'array',
          items: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'], additionalProperties: false },
        },
      },
      required: ['name', 'lines'],
      additionalProperties: false,
    });
  });

  it('converts the recipe schema with every object closed', () => {
    const json = JSON.stringify(toJsonSchema(RECIPE_SCHEMA));
    expect(json).not.toMatch(/"[A-Z]{4,}"/);
    expect(json.match(/"additionalProperties":false/g)).toHaveLength(3);
  });
});

describe('parsePartialJson', () => {
  it('reads an answer cut in the middle of a string', () => {
    expect(parsePartialJson('{"name":"Weeknight D')).toEqual({ name: 'Weeknight D' });
  });

  it('reads an answer cut inside an array of objects', () => {
    expect(parsePartialJson('{"name":"Dal","lines":[{"text":"1 cup dal"},{"text":"3 cu')).toEqual({
      name: 'Dal',
      lines: [{ text: '1 cup dal' }, { text: '3 cu' }],
    });
  });

  it('drops a key whose value has not started', () => {
    expect(parsePartialJson('{"name":"Dal","servings":')).toEqual({ name: 'Dal' });
    expect(parsePartialJson('{"name":"Dal","serv')).toEqual({ name: 'Dal' });
  });

  it('keeps escaped quotes, and gives undefined for nothing', () => {
    expect(parsePartialJson('{"name":"say \\"hi')).toEqual({ name: 'say "hi' });
    expect(parsePartialJson('')).toBeUndefined();
  });
});
