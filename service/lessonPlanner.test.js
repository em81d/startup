// Tests for lessonPlanner.js. Everything is pure, so these build progress
// documents by hand and check the lesson that comes out.

const { getUnit } = require('./curriculum');
const { createInitialProgress } = require('./progressTracker');
const {
  LESSON_STALE_MS,
  LESSON_MAX_TURNS,
  LESSON_HARD_MAX_TURNS,
  NEW_WORDS_PRE_A1,
  NEW_WORDS_A1,
  MAX_REVIEW_WORDS,
  ensureLesson,
  lessonStage,
  isFinalTurn,
  adjustSpanishPct,
} = require('./lessonPlanner');

const NOW = new Date('2026-12-01T10:00:00Z');
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60 * 1000);

function record(status, extra = {}) {
  return { status, correct: 0, incorrect: 0, streak: 0, missStreak: 0, lessons: 1, lastLessonId: 'x', firstSeen: NOW, lastSeen: NOW, ...extra };
}

// Marks every vocab item and grammar point in the given units as mastered
function masterUnits(progress, unitIds) {
  for (const unitId of unitIds) {
    const unit = getUnit(unitId);
    for (const item of unit.vocab) progress.vocab[item.id] = record('mastered');
    for (const point of unit.grammar) progress.grammar[point.id] = record('mastered');
  }
  return progress;
}

// A progress document with a lesson already in progress
function withLesson(lessonFields = {}, progressFields = {}) {
  const progress = { ...createInitialProgress('a@test.com', NOW), ...progressFields };
  progress.currentLesson = {
    id: 'lesson-old',
    unitId: progress.currentUnit,
    scenarioId: 's-new-classmate',
    grammarFocus: 'g-me-llamo',
    newVocab: ['hola', 'adios'],
    reviewVocab: [],
    targetSpanishPct: 10,
    turnCount: 3,
    startedAt: minutesAgo(20),
    lastTurnAt: minutesAgo(1),
    ...lessonFields,
  };
  return progress;
}

describe('ensureLesson: starting a lesson', () => {
  test('a brand-new learner gets the first u01 words and grammar point', () => {
    const { lesson, isNew, update } = ensureLesson(createInitialProgress('a@test.com', NOW), NOW);
    expect(isNew).toBe(true);
    expect(lesson).toMatchObject({
      unitId: 'u01',
      grammarFocus: 'g-me-llamo',
      newVocab: getUnit('u01').vocab.slice(0, NEW_WORDS_PRE_A1).map((v) => v.id),
      reviewVocab: [],
      targetSpanishPct: 10,
      turnCount: 0,
      startedAt: NOW,
      lastTurnAt: null,
    });
    expect(lesson.id).toEqual(expect.any(String));
    expect(update).toEqual({ $set: { currentLesson: lesson } });
  });

  test('picks the scenario that best matches the lesson\'s words and grammar', () => {
    const { lesson } = ensureLesson(createInitialProgress('a@test.com', NOW), NOW);
    // hola, adiós, me llamo, ¿cómo te llamas? + g-me-llamo all appear in the classmate scenario
    expect(lesson.scenarioId).toBe('s-new-classmate');
  });

  test('A1 units get more new words per lesson than Pre-A1 units', () => {
    const progress = masterUnits(createInitialProgress('a@test.com', NOW), ['u01', 'u02', 'u03']);
    progress.currentUnit = 'u04';
    const { lesson } = ensureLesson(progress, NOW);
    expect(lesson.newVocab).toEqual(getUnit('u04').vocab.slice(0, NEW_WORDS_A1).map((v) => v.id));
  });

  test('skips words the learner has already met', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    progress.vocab.hola = record('practicing');
    progress.vocab.adios = record('introduced');
    const { lesson } = ensureLesson(progress, NOW);
    expect(lesson.newVocab).not.toContain('hola');
    expect(lesson.newVocab).not.toContain('adios');
    expect(lesson.newVocab[0]).toBe('me-llamo');
  });

  test('takes new words from the next unit when the current one has none left', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    for (const item of getUnit('u01').vocab) progress.vocab[item.id] = record('practicing');
    const { lesson } = ensureLesson(progress, NOW);
    expect(lesson.unitId).toBe('u01');
    expect(lesson.newVocab).toEqual(getUnit('u02').vocab.slice(0, NEW_WORDS_PRE_A1).map((v) => v.id));
  });

  test('never reaches further ahead than the next unit', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    for (const unitId of ['u01', 'u02']) {
      for (const item of getUnit(unitId).vocab) progress.vocab[item.id] = record('practicing');
    }
    expect(ensureLesson(progress, NOW).lesson.newVocab).toEqual([]);
  });

  test('picks up leftover words from earlier units first', () => {
    const progress = masterUnits(createInitialProgress('a@test.com', NOW), ['u01']);
    delete progress.vocab['mucho-gusto']; // never seen, even though u01 is done
    progress.currentUnit = 'u02';
    expect(ensureLesson(progress, NOW).lesson.newVocab[0]).toBe('mucho-gusto');
  });
});

describe('ensureLesson: review words', () => {
  test('reviews the weakest words first, then the ones seen longest ago', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    progress.vocab.hola = record('practicing', { correct: 3, incorrect: 0 });
    progress.vocab.adios = record('practicing', { correct: 0, incorrect: 2 });
    progress.vocab.gracias = record('introduced', { lastSeen: minutesAgo(60) });
    progress.vocab.si = record('introduced', { lastSeen: minutesAgo(5) });
    progress.vocab.no = record('mastered');

    const { lesson } = ensureLesson(progress, NOW);
    expect(lesson.reviewVocab).toEqual(['adios', 'gracias', 'si', 'hola']);
  });

  test('reviews at most a handful of words', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    for (const item of getUnit('u01').vocab.slice(0, 10)) progress.vocab[item.id] = record('practicing');
    expect(ensureLesson(progress, NOW).lesson.reviewVocab).toHaveLength(MAX_REVIEW_WORDS);
  });
});

describe('ensureLesson: grammar focus', () => {
  test('moves to the next grammar point once the earlier one is mastered', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    progress.grammar['g-me-llamo'] = record('mastered');
    expect(ensureLesson(progress, NOW).lesson.grammarFocus).toBe('g-subject-pronouns-yo-tu');
  });

  test('waits for prerequisites before focusing on a point that needs them', () => {
    const progress = masterUnits(createInitialProgress('a@test.com', NOW), ['u01']);
    progress.currentUnit = 'u02';
    // g-numbers-0-20 comes first and is ready (no prerequisites)
    expect(ensureLesson(progress, NOW).lesson.grammarFocus).toBe('g-numbers-0-20');
  });

  test('reviews weak earlier grammar once the unit\'s grammar is all mastered', () => {
    const progress = masterUnits(createInitialProgress('a@test.com', NOW), ['u01']);
    progress.grammar['g-ser-soy-eres'] = record('practicing', { correct: 1, incorrect: 3 });
    // u01's grammar isn't all mastered now, so it's still the focus
    expect(ensureLesson(progress, NOW).lesson.grammarFocus).toBe('g-ser-soy-eres');

    const later = masterUnits(createInitialProgress('a@test.com', NOW), ['u01', 'u02']);
    later.currentUnit = 'u02';
    later.grammar['g-ser-soy-eres'] = record('practicing', { correct: 1, incorrect: 3 });
    expect(ensureLesson(later, NOW).lesson.grammarFocus).toBe('g-ser-soy-eres');
  });

  test('is null when every grammar point the learner has met is mastered', () => {
    const progress = masterUnits(createInitialProgress('a@test.com', NOW), ['u01']);
    expect(ensureLesson(progress, NOW).lesson.grammarFocus).toBeNull();
  });
});

describe('ensureLesson: continuing or ending a lesson', () => {
  test('keeps the current lesson while it is active', () => {
    const progress = withLesson();
    const result = ensureLesson(progress, NOW);
    expect(result).toMatchObject({ isNew: false, update: null });
    expect(result.lesson).toBe(progress.currentLesson);
  });

  test('starts a new lesson when the learner comes back after a break', () => {
    const stale = new Date(NOW.getTime() - LESSON_STALE_MS - 1000);
    expect(ensureLesson(withLesson({ lastTurnAt: stale }), NOW).isNew).toBe(true);
    // A lesson with no turns yet is measured from when it started
    expect(ensureLesson(withLesson({ lastTurnAt: null, startedAt: stale }), NOW).isNew).toBe(true);
  });

  test('starts a new lesson when the learner has moved on to a new unit', () => {
    const progress = withLesson({ unitId: 'u01' }, { currentUnit: 'u02' });
    const { lesson, isNew } = ensureLesson(progress, NOW);
    expect(isNew).toBe(true);
    expect(lesson.unitId).toBe('u02');
  });

  test('after the turn limit, ends only once every new word has been practiced', () => {
    const progress = withLesson({ turnCount: LESSON_MAX_TURNS });
    progress.vocab.hola = record('practicing');
    expect(ensureLesson(progress, NOW).isNew).toBe(false); // adiós not practiced yet

    progress.vocab.adios = record('mastered');
    expect(ensureLesson(progress, NOW).isNew).toBe(true);
  });

  test('always ends at the hard turn limit', () => {
    expect(ensureLesson(withLesson({ turnCount: LESSON_HARD_MAX_TURNS }), NOW).isNew).toBe(true);
  });

  test('isFinalTurn is true exactly when the next message would start a new lesson', () => {
    // Every new word used: the reply at turn MAX-1 is the last one
    const practiced = withLesson({ turnCount: LESSON_MAX_TURNS - 2 });
    practiced.vocab.hola = record('practicing');
    practiced.vocab.adios = record('mastered');
    expect(isFinalTurn(practiced, practiced.currentLesson)).toBe(false);
    practiced.currentLesson.turnCount = LESSON_MAX_TURNS - 1;
    expect(isFinalTurn(practiced, practiced.currentLesson)).toBe(true);

    // A new word still unused: not the last reply until the hard limit
    const unpracticed = withLesson({ turnCount: LESSON_MAX_TURNS - 1 });
    unpracticed.vocab.hola = record('practicing');
    expect(isFinalTurn(unpracticed, unpracticed.currentLesson)).toBe(false);
    unpracticed.currentLesson.turnCount = LESSON_HARD_MAX_TURNS - 1;
    expect(isFinalTurn(unpracticed, unpracticed.currentLesson)).toBe(true);
  });

  test('the ended lesson\'s untaught words count as introduced and become review words', () => {
    const progress = withLesson({ lastTurnAt: minutesAgo(600) });
    progress.vocab.hola = record('practicing');

    const result = ensureLesson(progress, NOW);
    // hola was already known, so only adiós is newly marked
    expect(result.update.$set['vocab.adios']).toMatchObject({ status: 'introduced' });
    expect(result.update.$set).not.toHaveProperty(['vocab.hola']);
    expect(result.lesson.newVocab).not.toContain('adios');
    expect(result.lesson.reviewVocab).toContain('adios');
    expect(result.progress.vocab.adios.status).toBe('introduced');
    expect(result.progress.currentLesson).toBe(result.lesson);
  });

  test('rotates to a different scenario than last time', () => {
    const progress = withLesson({ lastTurnAt: minutesAgo(600), scenarioId: 's-new-classmate' });
    expect(ensureLesson(progress, NOW).lesson.scenarioId).not.toBe('s-new-classmate');
  });
});

describe('adjustSpanishPct', () => {
  const turns = (comprehension, spanishPct, n = 5) => Array.from({ length: n }, () => ({ comprehension, spanishPct }));

  test('uses the unit\'s target when there is little or mixed evidence', () => {
    expect(adjustSpanishPct(40, [])).toBe(40);
    expect(adjustSpanishPct(40, turns('understood', 90, 2))).toBe(40); // too few turns to raise it
    expect(adjustSpanishPct(40, [...turns('understood', 50, 4), { comprehension: 'partial', spanishPct: 50 }])).toBe(40);
  });

  test('drops 15 points when the learner was lost at least twice recently', () => {
    expect(adjustSpanishPct(40, [...turns('understood', 30, 3), ...turns('lost', 0, 2)])).toBe(25);
  });

  test('only looks at the most recent turns', () => {
    expect(adjustSpanishPct(40, [...turns('lost', 0, 5), ...turns('partial', 30, 5)])).toBe(40);
  });

  test('adds 10 points when the learner understands everything and uses more Spanish than the target', () => {
    expect(adjustSpanishPct(40, turns('understood', 60))).toBe(50);
    expect(adjustSpanishPct(40, turns('understood', 30))).toBe(40);
  });

  test('stays between 5% and 85%', () => {
    expect(adjustSpanishPct(10, turns('lost', 0))).toBe(5);
    expect(adjustSpanishPct(80, turns('understood', 100))).toBe(85);
  });

  test('a struggling learner\'s next lesson uses less Spanish', () => {
    const progress = withLesson({ lastTurnAt: minutesAgo(600) }, { recentTurns: turns('lost', 0) });
    expect(ensureLesson(progress, NOW).lesson.targetSpanishPct).toBe(5);
  });
});

describe('lessonStage', () => {
  test.each([
    [0, 'warm-up'], [1, 'warm-up'],
    [2, 'introduce'], [5, 'introduce'],
    [6, 'scenario'], [14, 'scenario'],
    [15, 'wrap-up'], [40, 'wrap-up'],
  ])('turn %i is %s', (turnCount, stage) => {
    expect(lessonStage(turnCount)).toBe(stage);
  });
});
