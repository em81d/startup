// Checks that the curriculum data is consistent, so typos and broken
// references are caught here instead of confusing the lesson planner later.

const { units, getUnit, getVocab, getGrammar, getNextUnit, getAllVocab } = require('./index');

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

// Every vocab, grammar and scenario ID with the unit order it belongs to.
function allIds() {
  const ids = [];
  for (const unit of units) {
    for (const item of unit.vocab) ids.push({ id: item.id, kind: 'vocab', order: unit.order });
    for (const point of unit.grammar) ids.push({ id: point.id, kind: 'grammar', order: unit.order });
    for (const scenario of unit.scenarios) ids.push({ id: scenario.id, kind: 'scenario', order: unit.order });
  }
  return ids;
}

test('units are numbered 1..n in order with ids u01, u02, ...', () => {
  units.forEach((unit, i) => {
    expect(unit.order).toBe(i + 1);
    expect(unit.id).toBe(`u${String(i + 1).padStart(2, '0')}`);
  });
});

test('every ID is unique across the whole curriculum', () => {
  const seen = new Map();
  const duplicates = [];
  for (const { id, kind, order } of allIds()) {
    if (seen.has(id)) duplicates.push(`${id} (${seen.get(id)} and ${kind} in u${order})`);
    seen.set(id, `${kind} in u${order}`);
  }
  expect(duplicates).toEqual([]);
});

test('IDs are lowercase slugs, grammar IDs start with g- and scenario IDs with s-', () => {
  const bad = allIds().filter(({ id, kind }) => {
    if (!ID_PATTERN.test(id)) return true;
    if (kind === 'grammar') return !id.startsWith('g-');
    if (kind === 'scenario') return !id.startsWith('s-');
    return id.startsWith('g-') || id.startsWith('s-');
  });
  expect(bad).toEqual([]);
});

test('targetSpanishPct never goes down from one unit to the next', () => {
  for (let i = 1; i < units.length; i++) {
    expect(units[i].targetSpanishPct).toBeGreaterThanOrEqual(units[i - 1].targetSpanishPct);
  }
  for (const unit of units) {
    expect(unit.targetSpanishPct).toBeGreaterThan(0);
    expect(unit.targetSpanishPct).toBeLessThanOrEqual(100);
  }
});

describe.each(units.map((u) => [u.id, u]))('%s', (_id, unit) => {
  test('has the required fields and minimum sizes', () => {
    expect(['Pre-A1', 'A1.1', 'A1.2']).toContain(unit.band);
    expect(unit.title).toBeTruthy();
    expect(unit.canDo.length).toBeGreaterThanOrEqual(1);
    expect(unit.topics.length).toBeGreaterThanOrEqual(1);
    expect(unit.vocab.length).toBeGreaterThanOrEqual(20);
    expect(unit.grammar.length).toBeGreaterThanOrEqual(2);
    expect(unit.scenarios.length).toBeGreaterThanOrEqual(2);
  });

  test('vocab items are complete, and verbs list their forms', () => {
    for (const item of unit.vocab) {
      expect({ id: item.id, spanish: item.spanish }).toEqual({ id: item.id, spanish: expect.any(String) });
      expect({ id: item.id, english: item.english }).toEqual({ id: item.id, english: expect.any(String) });
      expect({ id: item.id, pos: item.pos }).toEqual({ id: item.id, pos: expect.any(String) });
      if (item.pos === 'verb') {
        expect({ id: item.id, forms: item.forms?.length ?? 0 }).toEqual({ id: item.id, forms: expect.any(Number) });
        expect(item.forms.length).toBeGreaterThanOrEqual(5);
      }
      if (item.forms) expect(Array.isArray(item.forms)).toBe(true);
    }
  });

  test('grammar points are complete', () => {
    for (const point of unit.grammar) {
      expect(point.title).toBeTruthy();
      expect(point.explanation).toBeTruthy();
      expect(point.examples.length).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(point.commonErrors)).toBe(true);
      expect(Array.isArray(point.practiceIdeas)).toBe(true);
      expect(Array.isArray(point.requires)).toBe(true);
    }
  });

  test('scenarios are complete', () => {
    for (const scenario of unit.scenarios) {
      expect(scenario.title).toBeTruthy();
      expect(scenario.aiRole).toBeTruthy();
      expect(scenario.userGoal).toBeTruthy();
      expect(scenario.setup).toBeTruthy();
      expect(scenario.keyVocab.length).toBeGreaterThanOrEqual(3);
      expect(scenario.keyGrammar.length).toBeGreaterThanOrEqual(1);
    }
  });

  test('references only point to this unit or earlier ones', () => {
    const problems = [];
    const check = (ref, lookup, from) => {
      const target = lookup(ref);
      if (!target) problems.push(`${from} → ${ref} (does not exist)`);
      else if (getUnit(target.unitId).order > unit.order) problems.push(`${from} → ${ref} (in later unit ${target.unitId})`);
    };

    for (const point of unit.grammar) {
      for (const ref of point.requires) check(ref, getGrammar, point.id);
    }
    for (const scenario of unit.scenarios) {
      for (const ref of scenario.keyVocab) check(ref, getVocab, scenario.id);
      for (const ref of scenario.keyGrammar) check(ref, getGrammar, scenario.id);
    }
    expect(problems).toEqual([]);
  });

  test('a grammar point never requires a later point in the same unit', () => {
    const position = new Map(unit.grammar.map((g, i) => [g.id, i]));
    for (const [i, point] of unit.grammar.entries()) {
      for (const ref of point.requires) {
        if (position.has(ref)) expect({ point: point.id, ref, before: position.get(ref) < i }).toEqual({ point: point.id, ref, before: true });
      }
    }
  });
});

describe('lookup helpers', () => {
  test('find items and record which unit they belong to', () => {
    expect(getVocab('hola')).toMatchObject({ spanish: 'hola', unitId: 'u01' });
    expect(getGrammar('g-querer-present')).toMatchObject({ unitId: 'u07' });
    expect(getUnit('u03').title).toBe('Where are you from?');
    expect(getVocab('not-a-real-id')).toBeUndefined();
  });

  test('getNextUnit walks the units in order and ends after the last one', () => {
    expect(getNextUnit('u01').id).toBe('u02');
    expect(getNextUnit('u13').id).toBe('u14');
    expect(getNextUnit('u14')).toBeUndefined();
  });

  test('getAllVocab returns every item in curriculum order', () => {
    const all = getAllVocab();
    expect(all.length).toBe(units.reduce((n, u) => n + u.vocab.length, 0));
    expect(all[0].id).toBe(units[0].vocab[0].id);
    expect(all.at(-1).id).toBe(units.at(-1).vocab.at(-1).id);
  });
});
