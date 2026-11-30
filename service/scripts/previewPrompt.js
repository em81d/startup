// Prints the system prompt the chat model would get, for a few made-up learners,
// so you can read it and check that it makes sense. No database or API key needed.
//
// Usage (from the service folder):
//   node scripts/previewPrompt.js               all sample learners, at the start of a lesson
//   node scripts/previewPrompt.js u07           just the learner in unit 7
//   node scripts/previewPrompt.js u07 8         ... on turn 8 of the lesson (the role-play stage)
//   node scripts/previewPrompt.js new           a brand-new learner's very first message

const { units, getUnit } = require('../curriculum');
const { createInitialProgress } = require('../progressTracker');
const { ensureLesson } = require('../lessonPlanner');
const { getSystemPrompt } = require('../chatPrompt');

const NOW = new Date();

function record(status) {
  return { status, correct: 3, incorrect: 1, streak: 2, missStreak: 0, lessons: 2, lastLessonId: 'sample', firstSeen: NOW, lastSeen: NOW };
}

// A learner who has finished every unit before `unitId` and is partway through it:
// the first third of its words practiced, the next few only seen, and its first grammar point started.
function sampleLearner(unitId) {
  const progress = createInitialProgress('sample@test.com', NOW);
  const unit = getUnit(unitId);
  for (const earlier of units.slice(0, unit.order - 1)) {
    for (const item of earlier.vocab) progress.vocab[item.id] = record('mastered');
    for (const point of earlier.grammar) progress.grammar[point.id] = record('mastered');
    progress.completedUnits.push(earlier.id);
  }
  const third = Math.floor(unit.vocab.length / 3);
  for (const item of unit.vocab.slice(0, third)) progress.vocab[item.id] = record('practicing');
  for (const item of unit.vocab.slice(third, third + 3)) progress.vocab[item.id] = record('introduced');
  progress.grammar[unit.grammar[0].id] = record('practicing');
  progress.currentUnit = unit.id;
  progress.level = unit.order === units.length ? 'A1' : unit.band === 'Pre-A1' ? 'pre-A1' : 'A1';
  return progress;
}

function preview(label, progress, turn) {
  const { lesson, progress: withLesson } = ensureLesson(progress, NOW);
  lesson.turnCount = turn;
  const prompt = getSystemPrompt({ progress: withLesson, lesson });

  console.log('='.repeat(80));
  console.log(`${label} | turn ${turn} | ~${Math.round(prompt.length / 4)} tokens`);
  console.log('='.repeat(80));
  console.log(prompt);
  console.log();
}

const [which, turnArg] = process.argv.slice(2);
const turn = Number(turnArg ?? 0);

if (which === 'new') {
  preview('Brand-new learner', createInitialProgress('sample@test.com', NOW), turn);
} else if (which) {
  if (!getUnit(which)) {
    console.error(`Unknown unit "${which}". Use one of: new, ${units.map((u) => u.id).join(', ')}`);
    process.exit(1);
  }
  preview(`Learner in ${which}`, sampleLearner(which), turn);
} else {
  preview('Brand-new learner', createInitialProgress('sample@test.com', NOW), turn);
  for (const unitId of ['u01', 'u07', 'u14']) preview(`Learner in ${unitId}`, sampleLearner(unitId), turn);
}
