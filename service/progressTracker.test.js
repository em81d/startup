// Tests for progressTracker.js. Everything here is pure, so no database is needed:
// applyUpdate() below plays the role of MongoDB and applies the $set paths.

const { units, getUnit, getAllVocab, CURRICULUM_VERSION } = require('./curriculum');
const {
  VOCAB_MASTERY,
  GRAMMAR_MASTERY,
  UNIT_VOCAB_MASTERED_SHARE,
  createInitialProgress,
  isCurrentProgress,
  applyAssessment,
  markIntroduced,
  assessmentCandidates,
  toVocabLists,
} = require('./progressTracker');

const NOW = new Date('2026-12-01T10:00:00Z');

// Applies a { $set } update the way MongoDB would, including dotted paths like 'vocab.hola'.
function applyUpdate(doc, update) {
  const next = structuredClone(doc);
  for (const [path, value] of Object.entries(update.$set ?? {})) {
    const keys = path.split('.');
    let target = next;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    target[keys.at(-1)] = structuredClone(value);
  }
  return next;
}

// Runs one turn and returns the new progress
function turn(progress, lesson, assessment) {
  return applyUpdate(progress, applyAssessment(progress, lesson, assessment, NOW));
}

const lesson1 = { id: 'lesson-1', turnCount: 0 };
const lesson2 = { id: 'lesson-2', turnCount: 0 };

function freshProgress() {
  return { ...createInitialProgress('a@test.com', NOW), currentLesson: { ...lesson1 } };
}

describe('createInitialProgress', () => {
  test('starts a new learner at the first unit with nothing learned', () => {
    const progress = createInitialProgress('a@test.com', NOW);
    expect(progress).toMatchObject({
      email: 'a@test.com',
      curriculumVersion: CURRICULUM_VERSION,
      level: 'pre-A1',
      currentUnit: 'u01',
      completedUnits: [],
      vocab: {},
      grammar: {},
      currentLesson: null,
      recentTurns: [],
    });
  });

  test('isCurrentProgress rejects missing, stub, and outdated progress', () => {
    expect(isCurrentProgress(createInitialProgress('a@test.com'))).toBe(true);
    expect(isCurrentProgress(null)).toBe(false);
    expect(isCurrentProgress({ known: [], learning: [], future: [] })).toBe(false);
    expect(isCurrentProgress({ curriculumVersion: CURRICULUM_VERSION - 1 })).toBe(false);
  });
});

describe('applyAssessment: vocab', () => {
  test('words the AI used become "introduced" without counting as a use', () => {
    const progress = turn(freshProgress(), lesson1, { aiIntroduced: ['hola', 'adios'] });
    expect(progress.vocab.hola).toMatchObject({ status: 'introduced', correct: 0, incorrect: 0 });
    expect(progress.vocab.adios.status).toBe('introduced');
  });

  test('using a word once makes it "practicing", right or wrong', () => {
    let progress = turn(freshProgress(), lesson1, { vocabCorrect: ['hola'] });
    expect(progress.vocab.hola).toMatchObject({ status: 'practicing', correct: 1, streak: 1, lessons: 1 });

    progress = turn(progress, lesson1, { vocabIncorrect: [{ id: 'adios', note: 'misspelled' }] });
    expect(progress.vocab.adios).toMatchObject({ status: 'practicing', incorrect: 1, streak: 0, missStreak: 1 });
  });

  test('needs enough correct uses across enough lessons to be mastered', () => {
    let progress = freshProgress();
    // Many correct uses in ONE lesson are not enough
    for (let i = 0; i < VOCAB_MASTERY.correct + 2; i++) {
      progress = turn(progress, lesson1, { vocabCorrect: ['hola'] });
    }
    expect(progress.vocab.hola).toMatchObject({ status: 'practicing', lessons: 1 });

    // One more correct use in a second lesson tips it over
    progress = turn(progress, lesson2, { vocabCorrect: ['hola'] });
    expect(progress.vocab.hola).toMatchObject({ status: 'mastered', lessons: 2 });
  });

  test('a mistake resets the streak, which delays mastery', () => {
    let progress = freshProgress();
    progress = turn(progress, lesson1, { vocabCorrect: ['hola'] });
    progress = turn(progress, lesson1, { vocabCorrect: ['hola'] });
    progress = turn(progress, lesson2, { vocabIncorrect: [{ id: 'hola' }] });
    progress = turn(progress, lesson2, { vocabCorrect: ['hola'] });
    // 3 correct and 2 lessons, but the streak is only 1
    expect(progress.vocab.hola).toMatchObject({ status: 'practicing', correct: 3, streak: 1 });

    progress = turn(progress, lesson2, { vocabCorrect: ['hola'] });
    expect(progress.vocab.hola.status).toBe('mastered');
  });

  test('a mastered word drops back to practicing after 2 mistakes in a row', () => {
    let progress = freshProgress();
    progress.vocab.hola = { status: 'mastered', correct: 5, incorrect: 0, streak: 5, missStreak: 0, lessons: 3, lastLessonId: 'old' };

    progress = turn(progress, lesson1, { vocabIncorrect: [{ id: 'hola' }] });
    expect(progress.vocab.hola.status).toBe('mastered');
    progress = turn(progress, lesson1, { vocabIncorrect: [{ id: 'hola' }] });
    expect(progress.vocab.hola.status).toBe('practicing');
  });

  test('an ID reported as both correct and incorrect counts once, as incorrect', () => {
    const progress = turn(freshProgress(), lesson1, { vocabCorrect: ['hola'], vocabIncorrect: [{ id: 'hola' }] });
    expect(progress.vocab.hola).toMatchObject({ correct: 0, incorrect: 1 });
  });

  test('unknown and duplicate IDs from the grader are ignored', () => {
    const update = applyAssessment(freshProgress(), lesson1, {
      aiIntroduced: ['not-a-word'],
      vocabCorrect: ['hola', 'hola', 'g-me-llamo', 42],
      grammarCorrect: ['hola'],
    }, NOW);
    const paths = Object.keys(update.$set).filter((p) => p.startsWith('vocab.') || p.startsWith('grammar.'));
    expect(paths).toEqual(['vocab.hola']);
    const progress = applyUpdate(freshProgress(), update);
    expect(progress.vocab.hola.correct).toBe(1);
  });

  test('the AI introducing a word the learner already knows only updates lastSeen', () => {
    let progress = freshProgress();
    progress = turn(progress, lesson1, { vocabCorrect: ['hola'] });
    const later = new Date('2026-12-05T10:00:00Z');
    const update = applyAssessment(progress, lesson1, { aiIntroduced: ['hola'] }, later);
    expect(update.$set['vocab.hola']).toMatchObject({ status: 'practicing', correct: 1, lastSeen: later });
  });
});

describe('applyAssessment: grammar', () => {
  test('grammar needs more correct uses than vocab to be mastered', () => {
    let progress = freshProgress();
    for (let i = 0; i < GRAMMAR_MASTERY.correct - 1; i++) {
      progress = turn(progress, i < 2 ? lesson1 : lesson2, { grammarCorrect: ['g-me-llamo'] });
    }
    expect(progress.grammar['g-me-llamo'].status).toBe('practicing');

    progress = turn(progress, lesson2, { grammarCorrect: ['g-me-llamo'] });
    expect(progress.grammar['g-me-llamo']).toMatchObject({ status: 'mastered', correct: GRAMMAR_MASTERY.correct });
  });

  test('grammar mistakes are tracked', () => {
    const progress = turn(freshProgress(), lesson1, { grammarIncorrect: [{ id: 'g-ser-soy-eres', note: 'yo es' }] });
    expect(progress.grammar['g-ser-soy-eres']).toMatchObject({ status: 'practicing', incorrect: 1 });
  });
});

describe('applyAssessment: turns and lessons', () => {
  test('records the turn, keeping only the last 10', () => {
    let progress = freshProgress();
    for (let i = 0; i < 12; i++) {
      progress = turn(progress, lesson1, { userSpanishPct: i, comprehension: 'understood' });
    }
    expect(progress.recentTurns).toHaveLength(10);
    expect(progress.recentTurns.at(-1)).toEqual({ spanishPct: 11, comprehension: 'understood' });
  });

  test('clamps the Spanish % and defaults missing values', () => {
    let progress = turn(freshProgress(), lesson1, { userSpanishPct: 140 });
    expect(progress.recentTurns.at(-1)).toEqual({ spanishPct: 100, comprehension: 'understood' });
    progress = turn(progress, lesson1, { userSpanishPct: 'lots', comprehension: 'lost' });
    expect(progress.recentTurns.at(-1)).toEqual({ spanishPct: 0, comprehension: 'lost' });
  });

  test('counts turns on the current lesson', () => {
    let progress = freshProgress();
    progress = turn(progress, lesson1, {});
    progress = turn(progress, lesson1, {});
    expect(progress.currentLesson).toMatchObject({ id: 'lesson-1', turnCount: 2, lastTurnAt: NOW });
  });

  test('with no assessment (grading failed), only the lesson turn count changes', () => {
    const progress = freshProgress();
    const update = applyAssessment(progress, lesson1, null, NOW);
    expect(Object.keys(update.$set).sort()).toEqual(['currentLesson.lastTurnAt', 'currentLesson.turnCount', 'updatedAt']);
    expect(applyUpdate(progress, update).currentLesson.turnCount).toBe(1);
  });

  test('does not touch currentLesson if the turn belongs to a different lesson', () => {
    const update = applyAssessment(freshProgress(), lesson2, {}, NOW);
    expect(update.$set).not.toHaveProperty(['currentLesson.turnCount']);
  });
});

describe('applyAssessment: unit completion and level', () => {
  // Marks the given unit's grammar and a share of its vocab as mastered
  function withUnitMastered(progress, unitId, vocabShare) {
    const unit = getUnit(unitId);
    const mastered = { status: 'mastered', correct: 9, incorrect: 0, streak: 9, missStreak: 0, lessons: 3, lastLessonId: 'old' };
    const count = Math.ceil(unit.vocab.length * vocabShare);
    for (const item of unit.vocab.slice(0, count)) progress.vocab[item.id] = { ...mastered };
    for (const point of unit.grammar) progress.grammar[point.id] = { ...mastered };
    return progress;
  }

  test('moves to the next unit once enough vocab and all grammar are mastered', () => {
    const progress = withUnitMastered(freshProgress(), 'u01', UNIT_VOCAB_MASTERED_SHARE);
    const next = turn(progress, lesson1, {});
    expect(next).toMatchObject({ currentUnit: 'u02', completedUnits: ['u01'], level: 'pre-A1' });
  });

  test('stays on the unit when vocab is below the threshold', () => {
    const progress = withUnitMastered(freshProgress(), 'u01', UNIT_VOCAB_MASTERED_SHARE - 0.1);
    expect(turn(progress, lesson1, {})).toMatchObject({ currentUnit: 'u01', completedUnits: [] });
  });

  test('stays on the unit when one grammar point is not mastered', () => {
    const progress = withUnitMastered(freshProgress(), 'u01', 1);
    progress.grammar['g-me-llamo'].status = 'practicing';
    expect(turn(progress, lesson1, {}).currentUnit).toBe('u01');
  });

  test('the learner reaches A1 after finishing the last Pre-A1 unit', () => {
    let progress = freshProgress();
    progress.currentUnit = 'u03';
    progress.completedUnits = ['u01', 'u02'];
    progress = withUnitMastered(progress, 'u03', 1);
    expect(turn(progress, lesson1, {})).toMatchObject({ currentUnit: 'u04', level: 'A1' });
  });

  test('finishing the last unit gives A1-complete and is only counted once', () => {
    let progress = freshProgress();
    const last = units.at(-1).id;
    progress.currentUnit = last;
    progress.completedUnits = units.slice(0, -1).map((u) => u.id);
    progress = withUnitMastered(progress, last, 1);

    progress = turn(progress, lesson1, {});
    expect(progress).toMatchObject({ currentUnit: last, level: 'A1-complete' });
    expect(progress.completedUnits).toHaveLength(units.length);

    progress = turn(progress, lesson1, {});
    expect(progress.completedUnits).toHaveLength(units.length);
  });
});

describe('markIntroduced', () => {
  test('adds unseen words as introduced and leaves known words alone', () => {
    let progress = turn(freshProgress(), lesson1, { vocabCorrect: ['hola'] });
    const update = markIntroduced(progress, ['hola', 'adios', 'nope'], NOW);
    expect(Object.keys(update.$set)).toEqual(['vocab.adios']);
    progress = applyUpdate(progress, update);
    expect(progress.vocab.adios.status).toBe('introduced');
    expect(progress.vocab.hola.status).toBe('practicing');
  });
});

describe('assessmentCandidates', () => {
  test('includes the lesson\'s words, the current unit, and unmastered words from anywhere', () => {
    const progress = freshProgress();
    progress.vocab['el-agua'] = { status: 'practicing' };  // later unit, still practicing
    progress.vocab.hola = { status: 'mastered' };           // current unit, so still included
    progress.grammar['g-querer-present'] = { status: 'introduced' };
    const lesson = { newVocab: ['me-llamo'], reviewVocab: ['el-agua'], grammarFocus: 'g-me-llamo' };

    const { vocab, grammar } = assessmentCandidates(progress, lesson);
    const vocabIds = vocab.map((v) => v.id);
    expect(vocabIds).toEqual(expect.arrayContaining(['me-llamo', 'el-agua', 'hola', ...getUnit('u01').vocab.map((v) => v.id)]));
    expect(new Set(vocabIds).size).toBe(vocabIds.length); // no duplicates
    expect(vocab.find((v) => v.id === 'ser')).toEqual({ id: 'ser', spanish: 'ser', forms: ['soy', 'eres', 'es', 'somos', 'son'] });
    expect(grammar.map((g) => g.id)).toEqual(expect.arrayContaining(['g-me-llamo', 'g-querer-present']));
  });

  test('leaves out mastered words from earlier units', () => {
    const progress = freshProgress();
    progress.currentUnit = 'u02';
    progress.vocab.hola = { status: 'mastered' };
    const { vocab } = assessmentCandidates(progress, { newVocab: [], reviewVocab: [], grammarFocus: null });
    expect(vocab.map((v) => v.id)).not.toContain('hola');
  });
});

describe('toVocabLists', () => {
  test('a new learner has only future words, from the first two units', () => {
    const lists = toVocabLists(createInitialProgress('a@test.com'));
    expect(lists.known).toEqual([]);
    expect(lists.learning).toEqual([]);
    expect(lists.future).toHaveLength(getUnit('u01').vocab.length + getUnit('u02').vocab.length);
    expect(lists.future[0]).toEqual({ spanish: 'hola', english: 'hello' });
  });

  test('sorts words into known, learning and future in curriculum order', () => {
    let progress = freshProgress();
    progress.vocab.adios = { status: 'mastered' };
    progress.vocab.hola = { status: 'practicing' };
    progress.vocab.gracias = { status: 'introduced' };
    progress.vocab['el-agua'] = { status: 'practicing' }; // from a later unit, still shown

    const lists = toVocabLists(progress);
    expect(lists.known).toEqual([{ spanish: 'adiós', english: 'goodbye' }]);
    expect(lists.learning.map((w) => w.spanish)).toEqual(['hola', 'gracias', 'el agua']);
    expect(lists.future.map((w) => w.spanish)).not.toContain('hola');
    expect(lists.future.map((w) => w.spanish)).not.toContain('el agua');
  });

  test('Spanish words are unique, since the Progress page uses them as React keys', () => {
    const spanish = getAllVocab().map((item) => item.spanish);
    const duplicates = spanish.filter((word, i) => spanish.indexOf(word) !== i);
    expect(duplicates).toEqual([]);
  });
});
