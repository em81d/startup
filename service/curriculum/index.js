// The A1 Spanish curriculum, from CEFR Pre-A1 through A1.
//
// Each unit file exports one object:
//   id, order, band ('Pre-A1' | 'A1.1' | 'A1.2'), title
//   canDo            CEFR-style goals for the unit (what the learner can do at the end)
//   topics           themes the conversation should stay around
//   targetSpanishPct roughly how much of the AI's reply should be in Spanish
//   vocab            [{ id, spanish, english, pos, gender?, forms? }] in teaching order.
//                    `forms` lists other spellings and conjugations the grader should accept.
//   grammar          [{ id, title, explanation, examples, commonErrors, practiceIdeas, requires }]
//                    `explanation` is written for the AI tutor, not shown to the learner.
//   scenarios        [{ id, title, aiRole, userGoal, setup, keyVocab, keyGrammar }]
//
// IDs are permanent: user progress is stored by ID, so you can fix spelling,
// glosses or wording, but never rename or reuse an ID.
// If the structure changes in a way that breaks stored progress, bump CURRICULUM_VERSION.

const CURRICULUM_VERSION = 1;

const units = [
  require('./unit01'),
  require('./unit02'),
  require('./unit03'),
  require('./unit04'),
  require('./unit05'),
  require('./unit06'),
  require('./unit07'),
  require('./unit08'),
  require('./unit09'),
  require('./unit10'),
  require('./unit11'),
  require('./unit12'),
  require('./unit13'),
  require('./unit14'),
];

// Lookup tables. Each entry also records which unit it belongs to.
const unitById = new Map();
const vocabById = new Map();
const grammarById = new Map();
const scenarioById = new Map();

for (const unit of units) {
  unitById.set(unit.id, unit);
  for (const item of unit.vocab) vocabById.set(item.id, { ...item, unitId: unit.id });
  for (const point of unit.grammar) grammarById.set(point.id, { ...point, unitId: unit.id });
  for (const scenario of unit.scenarios) scenarioById.set(scenario.id, { ...scenario, unitId: unit.id });
}

function getUnit(id) {
  return unitById.get(id);
}

function getVocab(id) {
  return vocabById.get(id);
}

function getGrammar(id) {
  return grammarById.get(id);
}

function getScenario(id) {
  return scenarioById.get(id);
}

// Returns the unit after this one, or undefined if it's the last.
function getNextUnit(id) {
  const unit = unitById.get(id);
  return unit ? units[unit.order] : undefined; // order is 1-based, so units[order] is the next one
}

// Every vocab item in curriculum order (unit by unit, in teaching order).
function getAllVocab() {
  return [...vocabById.values()];
}

module.exports = {
  CURRICULUM_VERSION,
  units,
  getUnit,
  getVocab,
  getGrammar,
  getScenario,
  getNextUnit,
  getAllVocab,
};
