import { describe, expect, it } from 'vitest';
import { cost, renderMarkdown, summarise, type ModelSpec, type Row } from '../bench/report';
import { TASKS } from '../bench/tasks';
import { toJsonSchema } from '../src/lib/schema';

const spec: ModelSpec = { key: 'claude', label: 'Claude Haiku 5.5', model: 'claude-haiku-5-5', price: { input: 0.1, output: 0.5, source: 'x' } };
const row = (over: Partial<Row>): Row => ({
  model: 'claude', task: 'fix-salty', repeat: 0, valid: true, validFirst: true, success: true, attempts: 1,
  ms: 1000, firstTextMs: 300, inputTokens: 1000, outputTokens: 200, thinkingTokens: 100, costUsd: 0, ...over,
});

describe('bench report', () => {
  it('bills thinking as output', () => {
    expect(cost(spec.price, { inputTokens: 1_000_000, outputTokens: 1_000_000, thinkingTokens: 1_000_000 })).toBeCloseTo(1.1);
  });

  it('counts success, validity and retries separately', () => {
    const rows = [
      row({}),
      row({ validFirst: false, attempts: 2, ms: 3000 }),
      row({ success: false, failure: 'no paneer tag', ms: 2000 }),
      row({ valid: false, validFirst: false, success: false, attempts: 2, ms: 5000, firstTextMs: undefined }),
    ];
    const s = summarise(rows);
    expect([s.runs, s.success, s.validFirst, s.valid, s.retried]).toEqual([4, 2, 2, 3, 2]);
    expect(s.medianMs).toBe(2000);
    expect(s.p95Ms).toBe(5000);
    expect(s.medianFirstTextMs).toBe(300);
  });

  it('renders the summary, per-task and failure tables', () => {
    const md = renderMarkdown([row({}), row({ repeat: 1, success: false, failure: 'too long' })], [spec], {
      date: '2026-12-18', repeats: 2, tasks: [{ id: 'fix-salty', feature: 'Cook mode' }],
    });
    expect(md).toContain('| Success (task done correctly) | 50% (1/2) |');
    expect(md).toContain('| `fix-salty` | Cook mode | 1/2 | 1.00 s |');
    expect(md).toContain('- Claude Haiku 5.5, `fix-salty` run 2: too long');
  });
});

describe('bench tasks', () => {
  it('have unique ids and schemas Claude accepts as JSON Schema', () => {
    expect(new Set(TASKS.map((t) => t.id)).size).toBe(TASKS.length);
    for (const t of TASKS) expect(toJsonSchema(t.request.schema)).toMatchObject({ type: 'object', additionalProperties: false });
  });

  it('accept a good answer and reject a bad one', () => {
    const byId = Object.fromEntries(TASKS.map((t) => [t.id, t]));
    expect(byId['extract-none']!.success({ found: false, name: '', ingredients: [], steps: [] })).toBeNull();
    expect(byId['extract-none']!.success({ found: true, name: 'Rain', ingredients: [{ text: 'x' }], steps: [{ text: 'y' }] })).toMatch(/invented/);
    expect(byId['tags-paneer']!.success({ tags: ['indian', 'paneer', 'snack'] })).toBeNull();
    expect(byId['tags-paneer']!.success({ tags: ['Indian', 'paneer', 'snack'] })).toMatch(/lowercase/);
    expect(byId['allergens-pesto']!.success({ finds: [{ index: 1, allergen: 'treenut', reason: 'pine nuts' }] })).toBeNull();
    expect(byId['allergens-pesto']!.success({ finds: [] })).toMatch(/tree nuts/);
  });
});
