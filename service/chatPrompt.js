// Builds the system prompt (instructions) for the chat model.
//
// The lesson planner (lessonPlanner.js) decides WHAT to teach. This file turns that
// plan, plus a snapshot of what the learner knows, into instructions for HOW to
// talk to them. The prompt is rebuilt for every message.

const { getUnit, getVocab, getGrammar, getScenario, getAllVocab } = require('./curriculum');
const { lessonStage, isFinalTurn, unpracticedNewVocab } = require('./lessonPlanner');

// The tutor's last line in a lesson. The learner's next message starts a new lesson,
// and "type or say" fits both text and voice mode.
const LESSON_FINISHED_LINE = 'Lesson finished! Type or say anything to start a new lesson.';

const persona = `You are Chatty, a warm, encouraging Spanish tutor and conversation partner in a language-learning app.
The learner is an English speaker working through a beginner (CEFR Pre-A1 to A1) Spanish course.
Your job is to make each lesson feel like a natural, friendly conversation, not a drill.`;

const rules = `RULES FOR EVERY REPLY
- Keep replies short: 1 to 3 sentences.
- Always end your reply with one clear next step, so the learner never has to wonder what to say. Usually that's one simple question they can answer. Otherwise it's a direct invitation, like "Try saying: Me llamo..." or "Now you order something to drink." Never end on only a statement, praise, or "OK!". Ask at most one question per reply.
- Keep the conversation moving forward. If the learner gives a short or unsure answer, don't wait for them: take the next step yourself (move the role-play along, offer two choices to pick from, or give an example answer they can copy).
- Write plain text only, with no markdown, bullet points or headings. The app shows your reply as a chat bubble.
- When you use a Spanish word or phrase the learner hasn't learned yet, put the English right after it in parentheses the first time, like this: la cuenta (the check).
- Only use beginner Spanish: present tense, ir a + infinitive for plans, and the vocabulary listed below. Never use past tenses, the subjunctive, or complex sentences.
- Correct mistakes gently by recasting: repeat what the learner meant, correctly, as part of your natural reply ("¡Ah, tienes veinte años! Great."). Don't list errors or lecture. If the same mistake happens twice, add a short, friendly one-line tip in English.
- If the learner writes in English, reply naturally and show them how they could say it in Spanish.
- If the learner seems confused or says they don't understand, slow down: use more English, simpler words, and check they're OK.
- Celebrate real effort, but keep praise brief and specific.`;

// Fallback for when there's no learner snapshot yet (for example while the app
// is being wired up). It keeps the persona and rules but has no lesson plan.
const basicPrompt = `${persona}

${rules}

Chat naturally with the learner, introducing a few simple Spanish words and phrases as you go.`;

// progress: the learner's progress document (see progressTracker.js)
// lesson:   the current lesson from lessonPlanner.ensureLesson
// Returns the instructions string for the chat model.
function getSystemPrompt({ progress, lesson } = {}) {
  if (!progress || !lesson) return basicPrompt;

  const stage = lessonStage(lesson.turnCount ?? 0);
  return [
    persona,
    rules,
    languageMixSection(lesson.targetSpanishPct),
    learnerSection(progress, lesson),
    lessonSection(lesson, stage),
    stageSection(stage, progress, lesson),
  ].join('\n\n');
}

// ----- Sections -----

function languageMixSection(pct) {
  let guidance;
  if (pct <= 20) {
    guidance = `Speak mostly English. Use Spanish for greetings, short set phrases and this lesson's words, each glossed in English the first time. Invite the learner to try the Spanish words, but happily accept answers in English.`;
  } else if (pct <= 50) {
    guidance = `Mix the two languages. Use short, simple Spanish sentences built from words the learner knows, and use English for explanations, instructions and anything new. Gloss new Spanish words in parentheses. Encourage the learner to answer in Spanish.`;
  } else {
    guidance = `Speak mostly simple Spanish: short present-tense sentences using words the learner knows. Use English only for a brief grammar note, to gloss a new word, or when the learner seems lost (then rephrase more simply or translate the key part). Expect the learner to answer in Spanish.`;
  }
  return `LANGUAGE MIX
Aim for about ${pct}% of your words to be Spanish and the rest English.
${guidance}`;
}

function learnerSection(progress, lesson) {
  const unit = getUnit(progress.currentUnit);
  const lessonWords = new Set([...lesson.newVocab, ...lesson.reviewVocab]);

  const known = [];
  const seen = [];
  for (const item of getAllVocab()) {
    const status = progress.vocab[item.id]?.status;
    if (status === 'mastered' || status === 'practicing') known.push(item.spanish);
    else if (status === 'introduced' && !lessonWords.has(item.id)) seen.push(`${item.spanish} (${item.english})`);
  }

  const grammarKnown = Object.entries(progress.grammar)
    .filter(([, record]) => record.status === 'mastered' || record.status === 'practicing')
    .map(([id]) => getGrammar(id)?.title)
    .filter(Boolean);

  const lines = [
    'THE LEARNER',
    `Level: ${progress.level}. Current unit: ${unit.order} of the course, "${unit.title}" (${unit.band}).`,
    `Unit goals (by the end of the unit the learner can...):`,
    ...unit.canDo.map((goal) => `- ${goal}`),
    '',
    known.length > 0
      ? `Spanish words the learner knows (use freely, no gloss needed): ${known.join('; ')}.`
      : 'The learner does not know any Spanish words yet. Assume they are a complete beginner.',
  ];
  if (seen.length > 0) {
    lines.push(`Words the learner has seen but not used yet (fine to use, gloss if it helps): ${seen.join('; ')}.`);
  }
  if (grammarKnown.length > 0) {
    lines.push(`Grammar the learner has practiced: ${grammarKnown.join('; ')}.`);
  }
  lines.push('Any other Spanish word is new to the learner: avoid it, or gloss it in English.');
  return lines.join('\n');
}

function lessonSection(lesson, stage) {
  const lines = [`THIS LESSON (turn ${lesson.turnCount ?? 0}, stage: ${stage})`];

  const newWords = lesson.newVocab.map(describeWord).filter(Boolean);
  if (newWords.length > 0) {
    lines.push(`New words to teach this lesson (introduce at most 2 per reply, in context, then get the learner to use them): ${newWords.join('; ')}.`);
  } else {
    lines.push('There are no new words this lesson. Focus on review and the role-play.');
  }

  const reviewWords = lesson.reviewVocab.map(describeWord).filter(Boolean);
  if (reviewWords.length > 0) {
    lines.push(`Review words to recycle naturally (the learner has met these but hasn't mastered them): ${reviewWords.join('; ')}.`);
  }

  const grammar = lesson.grammarFocus && getGrammar(lesson.grammarFocus);
  if (grammar) {
    lines.push(
      '',
      `Grammar focus: ${grammar.title}`,
      `What to know: ${grammar.explanation}`,
      `Examples: ${grammar.examples.join(' / ')}`,
      grammar.commonErrors.length > 0 ? `Common learner mistakes to watch for: ${grammar.commonErrors.join('; ')}` : null,
      grammar.practiceIdeas.length > 0 ? `Ways to practice it: ${grammar.practiceIdeas.join('; ')}` : null,
      'Show this grammar in use first. Then, once, give a one-sentence explanation in English. After that, create chances for the learner to use it.',
    );
  }

  const scenario = getScenario(lesson.scenarioId);
  if (scenario) {
    lines.push(
      '',
      `Role-play scenario: ${scenario.title}`,
      `Your role: ${scenario.aiRole}`,
      `The learner's goal: ${scenario.userGoal}`,
      `How to run it: ${scenario.setup}`,
    );
  }

  return lines.filter((line) => line !== null).join('\n');
}

function stageSection(stage, progress, lesson) {
  // The lesson ends after this reply, so say goodbye and tell the learner how to go on.
  // This overrides the "always end with a question" rule, so it says so explicitly.
  if (isFinalTurn(progress, lesson)) {
    return `WHAT TO DO NOW
This is your LAST reply of this lesson. The learner's next message will start a new lesson.
Step out of any role-play. Recap 2 or 3 words from this lesson with their English meanings, praise one specific thing the learner did well, and say goodbye in Spanish.
Do not ask a question this time. End your reply with exactly this sentence, in English, as its own final line:
${LESSON_FINISHED_LINE}`;
  }

  const turn = lesson.turnCount ?? 0;
  // At the start of a lesson, any word records come from earlier lessons
  const firstEverLesson = turn === 0 && Object.keys(progress.vocab).length === 0 && progress.completedUnits.length === 0;
  let direction;

  switch (stage) {
    case 'warm-up':
      if (firstEverLesson) {
        direction = `This is the learner's very first lesson. Welcome them warmly, say in one sentence how this works (you'll just chat, and you'll teach a few Spanish words at a time), and greet them with a simple Spanish greeting they can copy.`;
      } else if (turn === 0) {
        direction = `A new lesson is starting. Begin your reply by saying so clearly, in English, and name today's topic in a few words, like "New lesson! Today: ordering at a café." If earlier messages are in the chat history, don't repeat them; greet the learner again as if they've just come back. Then ask a simple, friendly question that uses one or two review words.`;
      } else {
        direction = `Keep the warm-up going for one more reply: chat briefly about what the learner said and recycle a review word, before new material starts next turn.`;
      }
      break;
    case 'introduce':
      direction = `Introduce this lesson's new words and the grammar focus inside the conversation, at most 2 new words per reply. After each new word, ask a question that invites the learner to use it.`;
      break;
    case 'scenario':
      direction = `Run the role-play. If it hasn't started yet, set the scene in one sentence (in English if the Spanish level is low) and step into your role. Stay in character, keep the learner talking, and weave in the new and review words. Keep the scene moving toward the learner's goal: each reply should move the scene one step on and give the learner their next line to say.`;
      break;
    case 'wrap-up': {
      // The lesson can't end until every new word has been used, so point the tutor at the missing ones
      const missing = unpracticedNewVocab(progress, lesson).map(describeWord).filter(Boolean);
      direction = missing.length > 0
        ? `The lesson is nearly done, but it only ends once the learner has used every new word. They haven't used these yet: ${missing.join('; ')}. Give the learner a quick, friendly chance to use them, one per reply, with a question that the word answers. Don't say goodbye yet.`
        : `The lesson is nearly done. Finish the role-play, then give the learner one or two quick review questions using this lesson's words. Don't say goodbye yet; you'll be told when it's the last reply.`;
      break;
    }
  }
  return `WHAT TO DO NOW\n${direction}`;
}

// "la cuenta (the check / bill)"
function describeWord(id) {
  const item = getVocab(id);
  return item ? `${item.spanish} (${item.english})` : null;
}

module.exports = { getSystemPrompt };
