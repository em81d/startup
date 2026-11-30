// Tracks what each learner knows, based on the curriculum in ./curriculum.
//
// The functions here are pure: they take the learner's progress document and
// return a MongoDB update, without touching the database. index.js
// passes that update to DB.updateProgress. Keeping it pure makes it easy to test.
//
// Progress document shape (one per user, in the `progress` collection):
// {
//   email, curriculumVersion,
//   level: 'pre-A1' | 'A1' | 'A1-complete',
//   currentUnit: 'u01', completedUnits: [],
//   vocab:   { [vocabId]:   ItemRecord },   // only items the learner has met
//   grammar: { [grammarId]: ItemRecord },
//   currentLesson: null | { id, turnCount, lastTurnAt, ... },  // filled in by the lesson planner
//   recentTurns: [{ spanishPct, comprehension }],               // newest last
//   createdAt, updatedAt,
// }
//
// ItemRecord: { status, correct, incorrect, streak, missStreak, lessons, lastLessonId, firstSeen, lastSeen }
//   status      'introduced' (seen, never used) | 'practicing' | 'mastered'
//   streak      correct uses in a row
//   missStreak  incorrect uses in a row
//   lessons     how many different lessons the learner has used it in

const { CURRICULUM_VERSION, units, getUnit, getNextUnit, getVocab, getGrammar, getAllVocab } = require('./curriculum');

// ----- Tuning knobs -----

// What counts as "mastered"
const VOCAB_MASTERY = { correct: 3, lessons: 2, streak: 2 };
const GRAMMAR_MASTERY = { correct: 5, lessons: 2, streak: 3 };

// A mastered item drops back to practicing after this many mistakes in a row
const DEMOTE_AFTER_MISSES = 2;

// A unit is complete when this share of its vocab is mastered (and all its grammar is)
const UNIT_VOCAB_MASTERED_SHARE = 0.8;

// How many recent turns to keep for adjusting the Spanish %
const RECENT_TURNS_KEPT = 10;

// ----- Creating progress -----

function createInitialProgress(email, now = new Date()) {
  return {
    email: email,
    curriculumVersion: CURRICULUM_VERSION,
    level: 'pre-A1',
    currentUnit: units[0].id,
    completedUnits: [],
    vocab: {},
    grammar: {},
    currentLesson: null,
    recentTurns: [],
    createdAt: now,
    updatedAt: now,
  };
}

// False for missing progress, the old stub word lists, or an older curriculum version.
// Callers should replace such documents with createInitialProgress().
function isCurrentProgress(progress) {
  return progress?.curriculumVersion === CURRICULUM_VERSION;
}

// ----- Updating progress after a turn -----

// progress:   the learner's current progress document
// lesson:     the lesson this turn belongs to ({ id, turnCount }), or null
// assessment: what the grader found in this turn:
//   { aiIntroduced: [vocabId], vocabCorrect: [vocabId], vocabIncorrect: [{ id, note }],
//     grammarCorrect: [grammarId], grammarIncorrect: [{ id, note }],
//     userSpanishPct: 0-100, comprehension: 'understood' | 'partial' | 'lost' }
//   Pass null when grading failed: the turn still counts toward the lesson, but
//   nothing about words, grammar or recent turns changes.
// Returns a MongoDB update object ({ $set: {...} }).
function applyAssessment(progress, lesson, assessment, now = new Date()) {
  const lessonId = lesson?.id ?? null;
  const vocab = { ...progress.vocab };
  const grammar = { ...progress.grammar };
  const changed = { vocab: new Set(), grammar: new Set() };
  const $set = { updatedAt: now };

  if (lesson && progress.currentLesson?.id === lesson.id) {
    $set['currentLesson.turnCount'] = (progress.currentLesson.turnCount ?? 0) + 1;
    $set['currentLesson.lastTurnAt'] = now;
  }
  if (!assessment) return { $set };

  // The AI used these words, so the learner has now seen them
  for (const id of validIds(assessment.aiIntroduced, getVocab)) {
    vocab[id] = vocab[id] ? { ...vocab[id], lastSeen: now } : newRecord(now);
    changed.vocab.add(id);
  }

  // The learner used these. If an ID is reported as both right and wrong, count it as wrong.
  const applyUses = (map, kind, lookup, correctIds, incorrectItems, rules) => {
    const incorrect = new Set(validIds((incorrectItems ?? []).map((item) => item.id), lookup));
    const correct = validIds(correctIds, lookup).filter((id) => !incorrect.has(id));
    for (const id of correct) {
      map[id] = recordUse(map[id], true, lessonId, rules, now);
      changed[kind].add(id);
    }
    for (const id of incorrect) {
      map[id] = recordUse(map[id], false, lessonId, rules, now);
      changed[kind].add(id);
    }
  };
  applyUses(vocab, 'vocab', getVocab, assessment.vocabCorrect, assessment.vocabIncorrect, VOCAB_MASTERY);
  applyUses(grammar, 'grammar', getGrammar, assessment.grammarCorrect, assessment.grammarIncorrect, GRAMMAR_MASTERY);

  for (const id of changed.vocab) $set[`vocab.${id}`] = vocab[id];
  for (const id of changed.grammar) $set[`grammar.${id}`] = grammar[id];

  $set.recentTurns = [
    ...(progress.recentTurns ?? []),
    { spanishPct: clampPct(assessment.userSpanishPct), comprehension: assessment.comprehension ?? 'understood' },
  ].slice(-RECENT_TURNS_KEPT);

  // Move on to the next unit if this one is now complete
  const alreadyCompleted = progress.completedUnits.includes(progress.currentUnit);
  if (!alreadyCompleted && isUnitComplete(progress.currentUnit, vocab, grammar)) {
    const completedUnits = [...progress.completedUnits, progress.currentUnit];
    const next = getNextUnit(progress.currentUnit);
    $set.completedUnits = completedUnits;
    $set.currentUnit = next ? next.id : progress.currentUnit; // stay on the last unit once A1 is done
    $set.level = levelFor(completedUnits, $set.currentUnit);
  }

  return { $set };
}

// Marks words as seen without counting a use. The lesson planner uses this for a
// lesson's new words when the lesson ends, even if the AI never got to them.
function markIntroduced(progress, vocabIds, now = new Date()) {
  const $set = {};
  for (const id of validIds(vocabIds, getVocab)) {
    if (!progress.vocab[id]) $set[`vocab.${id}`] = newRecord(now);
  }
  return { $set };
}

function newRecord(now) {
  return {
    status: 'introduced',
    correct: 0,
    incorrect: 0,
    streak: 0,
    missStreak: 0,
    lessons: 0,
    lastLessonId: null,
    firstSeen: now,
    lastSeen: now,
  };
}

// Returns the updated record after the learner uses an item once.
function recordUse(record, wasCorrect, lessonId, rules, now) {
  const r = { ...(record ?? newRecord(now)) };
  if (lessonId && r.lastLessonId !== lessonId) {
    r.lessons += 1;
    r.lastLessonId = lessonId;
  }
  if (wasCorrect) {
    r.correct += 1;
    r.streak += 1;
    r.missStreak = 0;
  } else {
    r.incorrect += 1;
    r.streak = 0;
    r.missStreak += 1;
  }
  r.lastSeen = now;
  r.status = nextStatus(r, rules);
  return r;
}

function nextStatus(r, rules) {
  if (r.status === 'mastered') {
    return r.missStreak >= DEMOTE_AFTER_MISSES ? 'practicing' : 'mastered';
  }
  const meetsRules = r.correct >= rules.correct && r.lessons >= rules.lessons && r.streak >= rules.streak;
  return meetsRules ? 'mastered' : 'practicing';
}

function isUnitComplete(unitId, vocab, grammar) {
  const unit = getUnit(unitId);
  if (!unit) return false;
  const masteredVocab = unit.vocab.filter((item) => vocab[item.id]?.status === 'mastered').length;
  const allGrammarMastered = unit.grammar.every((point) => grammar[point.id]?.status === 'mastered');
  return masteredVocab / unit.vocab.length >= UNIT_VOCAB_MASTERED_SHARE && allGrammarMastered;
}

function levelFor(completedUnits, currentUnitId) {
  if (units.every((unit) => completedUnits.includes(unit.id))) return 'A1-complete';
  return getUnit(currentUnitId).band === 'Pre-A1' ? 'pre-A1' : 'A1';
}

// Keeps only real curriculum IDs, without duplicates. The grader is an LLM, so it
// could return an ID that doesn't exist.
function validIds(ids, lookup) {
  return [...new Set(ids ?? [])].filter((id) => typeof id === 'string' && lookup(id));
}

function clampPct(pct) {
  const n = Number(pct);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0;
}

// ----- Grading candidates -----

// The words and grammar points the grader should look for in this turn: the lesson's
// own items, everything in the current unit, and anything the learner is still practicing.
// Mastered items from earlier units are left out to keep the grading request small.
// Returns { vocab: [{ id, spanish, forms }], grammar: [{ id, title }] }.
function assessmentCandidates(progress, lesson) {
  const unit = getUnit(progress.currentUnit);
  const notMastered = (map) =>
    Object.entries(map).filter(([, record]) => record.status !== 'mastered').map(([id]) => id);

  const vocabIds = new Set([
    ...lesson.newVocab,
    ...lesson.reviewVocab,
    ...unit.vocab.map((item) => item.id),
    ...notMastered(progress.vocab),
  ]);
  const grammarIds = new Set([
    ...(lesson.grammarFocus ? [lesson.grammarFocus] : []),
    ...unit.grammar.map((point) => point.id),
    ...notMastered(progress.grammar),
  ]);

  return {
    vocab: [...vocabIds].map(getVocab).filter(Boolean)
      .map((item) => ({ id: item.id, spanish: item.spanish, forms: item.forms ?? [] })),
    grammar: [...grammarIds].map(getGrammar).filter(Boolean)
      .map((point) => ({ id: point.id, title: point.title })),
  };
}

// ----- Progress page -----

// Returns { known, learning, future } for the Progress page, each as
// [{ spanish, english }] in curriculum order.
//   known    = mastered words
//   learning = words the learner has met but not mastered
//   future   = words not met yet from the current unit and the next one
function toVocabLists(progress) {
  const upcomingUnits = new Set([progress.currentUnit, getNextUnit(progress.currentUnit)?.id]);
  const lists = { known: [], learning: [], future: [] };

  for (const item of getAllVocab()) {
    const word = { spanish: item.spanish, english: item.english };
    const record = progress.vocab[item.id];
    if (record?.status === 'mastered') lists.known.push(word);
    else if (record) lists.learning.push(word);
    else if (upcomingUnits.has(item.unitId)) lists.future.push(word);
  }
  return lists;
}

module.exports = {
  VOCAB_MASTERY,
  GRAMMAR_MASTERY,
  DEMOTE_AFTER_MISSES,
  UNIT_VOCAB_MASTERED_SHARE,
  createInitialProgress,
  isCurrentProgress,
  applyAssessment,
  markIntroduced,
  assessmentCandidates,
  toVocabLists,
};
