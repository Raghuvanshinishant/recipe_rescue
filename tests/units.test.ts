import { describe, expect, it } from 'vitest';
import { matchUnit, transformLine } from '../src/lib/units';

describe('matchUnit', () => {
  it('does not mistake words for units', () => {
    expect(matchUnit(' garlic cloves')).toBeNull();
    expect(matchUnit(' large eggs')).toBeNull();
    expect(matchUnit(' cupcake liners')).toBeNull();
  });

  it('prefers fl oz over oz', () => {
    expect(matchUnit(' fl oz milk')?.unit.id).toBe('floz');
    expect(matchUnit(' oz cheese')?.unit.id).toBe('oz');
  });
});

describe('transformLine', () => {
  it('returns the line untouched with no scaling and original units', () => {
    expect(transformLine('1½ cups rice', 1, 'original')).toBe('1½ cups rice');
  });

  it('scales and keeps the unit in original mode', () => {
    expect(transformLine('1 cup toor dal', 2, 'original')).toBe('2 cups toor dal');
    expect(transformLine('½ tsp turmeric', 3, 'original')).toBe('1½ tsp turmeric');
  });

  it('scales lines without a unit', () => {
    expect(transformLine('2 large eggs', 1.5, 'original')).toBe('3 large eggs');
    expect(transformLine('2-3 green chillies', 2, 'original')).toBe('4–6 green chillies');
  });

  it('leaves lines without a quantity alone', () => {
    expect(transformLine('Salt to taste', 2, 'metric')).toBe('Salt to taste');
  });

  it('converts US to metric', () => {
    expect(transformLine('1 cup milk', 1, 'metric')).toBe('235 ml milk');
    expect(transformLine('8 oz butter', 1, 'metric')).toBe('225 g butter');
    expect(transformLine('2 lb chicken', 1, 'metric')).toBe('905 g chicken');
    expect(transformLine('3 lb chicken', 1, 'metric')).toBe('1.4 kg chicken');
  });

  it('converts metric to US, snapped to the nearest ⅛', () => {
    expect(transformLine('250 ml stock', 1, 'us')).toBe('1 cup stock');
    expect(transformLine('30 ml oil', 1, 'us')).toBe('2 tbsp oil');
    expect(transformLine('500g paneer', 1, 'us')).toBe('1⅛ lb paneer');
    expect(transformLine('100 g sugar', 1, 'us')).toBe('3½ oz sugar');
  });

  it('scales before converting', () => {
    expect(transformLine('125 ml cream', 2, 'us')).toBe('1 cup cream');
  });

  it('never converts teaspoons and tablespoons', () => {
    expect(transformLine('2 tbsp ghee', 1, 'metric')).toBe('2 tbsp ghee');
    expect(transformLine('1 tsp salt', 1, 'us')).toBe('1 tsp salt');
  });
});
