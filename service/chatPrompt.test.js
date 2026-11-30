// Tests for chatPrompt.js: checks that the right pieces of the learner snapshot
// and lesson plan end up in the prompt. (Whether the model follows the prompt well
// is checked by reading prompts from scripts/previewPrompt.js and live testing.)

const { getUnit } = require('./curriculum');
const { createInitialProgress } = require('./progressTracker');
const { ensureLesson } = require('./lessonPlanner');
const { getSystemPrompt } = require('./chatPrompt');

const NOW = new Date('2026-12-01T10:00:00Z');

function record(status) {
  return { status, correct: 1, incorrect: 0, streak: 1, missStreak: 0, lessons: 1, lastLessonId: 'x', firstSeen: NOW, lastSeen: NOW };
}

// Returns { progress, lesson } for a learner, with the lesson at the given turn
function setup(adjust = () => {}, turnCount = 0) {
  const progress = createInitialProgress('a@test.com', NOW);
  adjust(progress);
  const result = ensureLesson(progress, NOW);
  return { progress: result.progress, lesson: { ...result.lesson, turnCount } };
}

test('without a learner snapshot, returns a basic prompt with the persona and rules', () => {
  const prompt = getSystemPrompt();
  expect(prompt).toContain('You are Chatty');
  expect(prompt).toContain('RULES FOR EVERY REPLY');
  expect(prompt).not.toContain('THIS LESSON');
});

test('includes the lesson\'s new words with English, the grammar focus, and the scenario', () => {
  const prompt = getSystemPrompt(setup());
  expect(prompt).toContain('hola (hello); adiós (goodbye)');
  expect(prompt).toContain('Grammar focus: Introducing yourself: me llamo / te llamas');
  expect(prompt).toContain('Role-play scenario: Meeting a new classmate');
  expect(prompt).toContain('Your role: a friendly new classmate');
});

test('includes the unit and its goals', () => {
  const prompt = getSystemPrompt(setup());
  expect(prompt).toContain('"Greetings and introductions" (Pre-A1)');
  for (const goal of getUnit('u01').canDo) expect(prompt).toContain(goal);
});

test('lists known words, seen words, and practiced grammar', () => {
  const { progress, lesson } = setup((p) => {
    p.vocab.gracias = record('mastered');
    p.vocab['por-favor'] = record('practicing');
    p.vocab['el-agua'] = record('introduced');
    p.grammar['g-me-llamo'] = record('practicing');
  });
  const prompt = getSystemPrompt({ progress, lesson: { ...lesson, reviewVocab: [] } });
  expect(prompt).toMatch(/learner knows \(use freely, no gloss needed\): gracias; por favor\./);
  expect(prompt).toContain('seen but not used yet (fine to use, gloss if it helps): el agua (water).');
  expect(prompt).toContain('Grammar the learner has practiced: Introducing yourself: me llamo / te llamas.');
});

test('review words are listed under the lesson, not repeated in the "seen" list', () => {
  const prompt = getSystemPrompt(setup((p) => { p.vocab['el-agua'] = record('introduced'); }));
  expect(prompt).toContain('Review words to recycle naturally (the learner has met these but hasn\'t mastered them): el agua (water).');
  expect(prompt).not.toContain('seen but not used yet');
});

test('a brand-new learner is described as a complete beginner and gets the first-lesson welcome', () => {
  const prompt = getSystemPrompt(setup());
  expect(prompt).toContain('complete beginner');
  expect(prompt).toContain('very first lesson');
});

test('a returning learner gets a "welcome back" warm-up instead', () => {
  const prompt = getSystemPrompt(setup((p) => { p.vocab.hola = record('practicing'); }));
  expect(prompt).not.toContain('very first lesson');
  expect(prompt).toContain('A new lesson is starting');
});

test.each([
  [10, 'Speak mostly English'],
  [45, 'Mix the two languages'],
  [75, 'Speak mostly simple Spanish'],
])('a %i%% Spanish target gives the matching language-mix guidance', (pct, guidance) => {
  const { progress, lesson } = setup();
  const prompt = getSystemPrompt({ progress, lesson: { ...lesson, targetSpanishPct: pct } });
  expect(prompt).toContain(`Aim for about ${pct}% of your words to be Spanish`);
  expect(prompt).toContain(guidance);
});

test.each([
  [1, 'Keep the warm-up going'],
  [3, 'Introduce this lesson\'s new words'],
  [8, 'Run the role-play'],
  [16, 'Start wrapping up'],
])('turn %i gets the right stage direction', (turnCount, direction) => {
  const prompt = getSystemPrompt(setup(() => {}, turnCount));
  expect(prompt).toContain(direction);
});

test('handles a lesson with no new words and no grammar focus', () => {
  const { progress, lesson } = setup();
  const prompt = getSystemPrompt({ progress, lesson: { ...lesson, newVocab: [], grammarFocus: null } });
  expect(prompt).toContain('There are no new words this lesson');
  expect(prompt).not.toContain('Grammar focus:');
});
