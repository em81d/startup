// Decides WHAT each lesson teaches: new words, review words, a grammar focus,
// a role-play scenario and how much Spanish to use. The chat model then decides
// HOW to say it (see chatPrompt.js).
//
// Like progressTracker.js, everything here is pure: it reads the progress document
// and returns the lesson plus a MongoDB update, without touching the database.

const crypto = require('crypto');
const { getUnit, getNextUnit, getAllVocab } = require('./curriculum');
const { markIntroduced } = require('./progressTracker');

// ----- Tuning knobs -----

// Start a new lesson when the learner comes back after this long
const LESSON_STALE_MS = 2 * 60 * 60 * 1000;

// After this many turns, end the lesson once every new word has been practiced...
const LESSON_MAX_TURNS = 18;
// ...and end it after this many turns no matter what, so a lesson can't run forever
const LESSON_HARD_MAX_TURNS = 30;

// New words per lesson
const NEW_WORDS_PRE_A1 = 4;
const NEW_WORDS_A1 = 6;

// Words from earlier lessons to recycle
const MAX_REVIEW_WORDS = 5;

// Adjusting the unit's Spanish % to how the learner is doing (see adjustSpanishPct)
const RECENT_TURNS_CONSIDERED = 5;
const MIN_SPANISH_PCT = 5;
const MAX_SPANISH_PCT = 85;

// ----- Main entry point -----

// Returns { lesson, isNew, update, progress }:
//   lesson    the lesson to use for this turn
//   isNew     true if a new lesson was just started
//   update    a MongoDB update to save (null if nothing changed)
//   progress  the progress document with that update applied, for the rest of the request
function ensureLesson(progress, now = new Date()) {
  const current = progress.currentLesson;
  if (current && !shouldEndLesson(progress, current, now)) {
    return { lesson: current, isNew: false, update: null, progress: progress };
  }

  // When a lesson ends, its new words count as introduced even if the AI never got to them
  const $set = current ? { ...markIntroduced(progress, current.newVocab, now).$set } : {};
  const vocab = { ...progress.vocab };
  for (const [path, record] of Object.entries($set)) vocab[path.slice('vocab.'.length)] = record;

  const lesson = buildLesson({ ...progress, vocab }, now);
  $set.currentLesson = lesson;

  return {
    lesson: lesson,
    isNew: true,
    update: { $set },
    progress: { ...progress, vocab, currentLesson: lesson },
  };
}

function shouldEndLesson(progress, lesson, now) {
  const lastActivity = new Date(lesson.lastTurnAt ?? lesson.startedAt);
  if (now - lastActivity > LESSON_STALE_MS) return true;

  // The learner just finished the unit, so move on to the new unit's material
  if (lesson.unitId !== progress.currentUnit) return true;

  return lessonHasRunItsCourse(progress, lesson, lesson.turnCount ?? 0);
}

// The turn-based part of shouldEndLesson: has a lesson with this many turns done its job?
function lessonHasRunItsCourse(progress, lesson, turns) {
  if (turns >= LESSON_HARD_MAX_TURNS) return true;
  if (turns >= LESSON_MAX_TURNS) return unpracticedNewVocab(progress, lesson).length === 0;
  return false;
}

// This lesson's new words the learner hasn't used yet
function unpracticedNewVocab(progress, lesson) {
  return lesson.newVocab.filter((id) => !['practicing', 'mastered'].includes(progress.vocab[id]?.status));
}

// True if the reply being written now is the lesson's last one, because the learner's next
// message will start a new lesson. chatPrompt uses it to have the tutor say the lesson is done.
// (A word's status never drops below 'practicing' once used, so this can't be undone by
// grading the current turn. It can miss a lesson that ends because this turn finished the
// unit, or because the learner leaves for 2 hours; then the next lesson's greeting says so.)
function isFinalTurn(progress, lesson) {
  return lessonHasRunItsCourse(progress, lesson, (lesson.turnCount ?? 0) + 1);
}

// ----- Building a lesson -----

function buildLesson(progress, now) {
  const unit = getUnit(progress.currentUnit);
  const newVocab = pickNewVocab(progress, unit);
  const reviewVocab = pickReviewVocab(progress);
  const grammarFocus = pickGrammarFocus(progress, unit);
  const scenario = pickScenario(unit, [...newVocab, ...reviewVocab], grammarFocus, progress.currentLesson?.scenarioId);

  return {
    id: crypto.randomUUID(),
    unitId: unit.id,
    scenarioId: scenario.id,
    grammarFocus: grammarFocus,
    newVocab: newVocab,
    reviewVocab: reviewVocab,
    targetSpanishPct: adjustSpanishPct(unit.targetSpanishPct, progress.recentTurns ?? []),
    turnCount: 0,
    startedAt: now,
    lastTurnAt: null,
  };
}

// The next unseen words in curriculum order. Leftovers from earlier units come first,
// and if the current unit runs out, words come from the next unit so lessons never stall.
function pickNewVocab(progress, unit) {
  const count = unit.band === 'Pre-A1' ? NEW_WORDS_PRE_A1 : NEW_WORDS_A1;
  const lastAllowedOrder = getNextUnit(unit.id)?.order ?? unit.order;
  return getAllVocab()
    .filter((item) => getUnit(item.unitId).order <= lastAllowedOrder && !progress.vocab[item.id])
    .slice(0, count)
    .map((item) => item.id);
}

// Seen-but-not-mastered words, weakest first (most mistakes relative to correct uses),
// with the ones seen longest ago breaking ties.
function pickReviewVocab(progress) {
  return Object.entries(progress.vocab)
    .filter(([, record]) => record.status === 'introduced' || record.status === 'practicing')
    .sort(([, a], [, b]) => {
      const scoreDiff = (a.correct - a.incorrect) - (b.correct - b.incorrect);
      return scoreDiff !== 0 ? scoreDiff : new Date(a.lastSeen) - new Date(b.lastSeen);
    })
    .slice(0, MAX_REVIEW_WORDS)
    .map(([id]) => id);
}

// The first grammar point in the unit that isn't mastered yet and whose prerequisites
// the learner has at least started. If the unit's grammar is all mastered (the learner is
// still finishing its vocab), review the weakest unmastered grammar from earlier units.
function pickGrammarFocus(progress, unit) {
  const statusOf = (id) => progress.grammar[id]?.status;
  const unmastered = unit.grammar.filter((point) => statusOf(point.id) !== 'mastered');
  const ready = unmastered.find((point) => point.requires.every((id) => statusOf(id)));
  if (ready) return ready.id;
  if (unmastered.length > 0) return unmastered[0].id;

  const weakest = Object.entries(progress.grammar)
    .filter(([, record]) => record.status !== 'mastered')
    .sort(([, a], [, b]) => (a.correct - a.incorrect) - (b.correct - b.incorrect))[0];
  return weakest ? weakest[0] : null;
}

// The unit scenario that uses the most of this lesson's words (and its grammar focus),
// skipping the one used last lesson so the role-plays rotate.
function pickScenario(unit, lessonVocab, grammarFocus, previousScenarioId) {
  const words = new Set(lessonVocab);
  const score = (scenario) =>
    scenario.keyVocab.filter((id) => words.has(id)).length +
    (grammarFocus && scenario.keyGrammar.includes(grammarFocus) ? 2 : 0);

  const candidates = unit.scenarios.filter((s) => s.id !== previousScenarioId);
  const pool = candidates.length > 0 ? candidates : unit.scenarios;
  // Highest score wins; on a tie the earlier scenario in the unit wins
  return pool.reduce((best, s) => (score(s) > score(best) ? s : best));
}

// Lowers the Spanish % when the learner has been lost lately, and raises it when they
// have understood everything and are already answering with more Spanish than the target.
function adjustSpanishPct(basePct, recentTurns) {
  const recent = recentTurns.slice(-RECENT_TURNS_CONSIDERED);
  let pct = basePct;

  const lostCount = recent.filter((t) => t.comprehension === 'lost').length;
  const averageSpanish = recent.reduce((sum, t) => sum + t.spanishPct, 0) / (recent.length || 1);
  const allUnderstood = recent.length >= 3 && recent.every((t) => t.comprehension === 'understood');

  if (lostCount >= 2) pct -= 15;
  else if (allUnderstood && averageSpanish > basePct) pct += 10;

  return Math.min(MAX_SPANISH_PCT, Math.max(MIN_SPANISH_PCT, pct));
}

// ----- Lesson stage -----

// Which part of the lesson the chat is in, so the prompt can steer the conversation.
function lessonStage(turnCount) {
  if (turnCount <= 1) return 'warm-up';     // greet, recycle review words
  if (turnCount <= 5) return 'introduce';   // new words and the grammar focus
  if (turnCount <= 14) return 'scenario';   // role-play
  return 'wrap-up';                         // recap and say goodbye
}

module.exports = {
  LESSON_STALE_MS,
  LESSON_MAX_TURNS,
  LESSON_HARD_MAX_TURNS,
  NEW_WORDS_PRE_A1,
  NEW_WORDS_A1,
  MAX_REVIEW_WORDS,
  ensureLesson,
  lessonStage,
  isFinalTurn,
  unpracticedNewVocab,
  adjustSpanishPct,
};
