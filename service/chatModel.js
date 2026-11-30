const path = require('path');
const OpenAI = require('openai');

// Load OPENAI_API_KEY from a .env file if there is one.
// Locally it lives in the project root. On the production server, put it in
// ~/services/.env (one folder above the deployed code), because the deploy
// script deletes and recreates services/<service> on every deploy.
for (const envPath of [path.join(__dirname, '.env'), path.join(__dirname, '..', '.env')]) {
  try {
    process.loadEnvFile(envPath);
    break;
  } catch {
    // no .env file at this path, try the next one
  }
}

const MODEL = 'gpt-5.6-luna';

// The grader can use the same model. Switch this to a smaller, cheaper model if
// grading quality holds up, since it runs on every message.
const ASSESS_MODEL = MODEL;

// How many earlier messages to send with each request, so the model has context
// without the cost growing forever as the chat gets longer.
const HISTORY_LIMIT = 20;

let client;
function getClient() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error('OPENAI_API_KEY is not set');
  }
  client = client || new OpenAI(); // reads OPENAI_API_KEY from the environment
  return client;
}

// ----- Replies -----

// history:      the user's earlier messages, [{ id, from: 'me' | 'them', text }, ...]
// text:         the new message from the user
// instructions: the system prompt from chatPrompt.getSystemPrompt
// returns the model's reply as a string
async function getChatResponse(history, text, instructions) {
  const input = history.slice(-HISTORY_LIMIT).map((message) => ({
    role: message.from === 'me' ? 'user' : 'assistant',
    content: message.text,
  }));
  input.push({ role: 'user', content: text });

  const response = await getClient().responses.create({
    model: MODEL,
    instructions: instructions,
    input: input,
  });

  return response.output_text;
}

// ----- Grading -----

const assessInstructions = `You grade one turn of a beginner Spanish lesson. You never talk to the learner.
You get the tutor's previous message, the learner's reply, and lists of candidate vocabulary and grammar.
Report only IDs that appear in the candidate lists. Use empty arrays when nothing applies.

- aiIntroduced: vocabulary IDs that the TUTOR's previous message used in Spanish.
- vocabCorrect: vocabulary IDs the LEARNER used correctly in their reply. Any listed form counts. Ignore missing accents, capitalization and small typos.
- vocabIncorrect: vocabulary IDs the learner tried to use but got wrong (wrong form, wrong gender or number agreement, wrong meaning). Add a short note in English.
- Don't count a word the learner only asks about ("what does cuenta mean?") or only mentions in English.
- grammarCorrect / grammarIncorrect: grammar IDs the learner's reply actually needed and got right / wrong. Only mark a grammar point if the reply really used it. Add a short note for mistakes.
- userSpanishPct: about what percent of the learner's words are Spanish (0 to 100).
- comprehension: did the learner understand the tutor's previous message? "understood" if they replied sensibly, "partial" if they only got part of it, "lost" if they said they don't understand, asked for a full translation, or replied with something unrelated. If there is no previous tutor message, use "understood".`;

// Strict JSON schema: every field is required and no extra fields are allowed
const noteList = {
  type: 'array',
  items: {
    type: 'object',
    properties: { id: { type: 'string' }, note: { type: 'string' } },
    required: ['id', 'note'],
    additionalProperties: false,
  },
};
const idList = { type: 'array', items: { type: 'string' } };
const assessmentSchema = {
  type: 'object',
  properties: {
    aiIntroduced: idList,
    vocabCorrect: idList,
    vocabIncorrect: noteList,
    grammarCorrect: idList,
    grammarIncorrect: noteList,
    userSpanishPct: { type: 'integer' },
    comprehension: { type: 'string', enum: ['understood', 'partial', 'lost'] },
  },
  required: ['aiIntroduced', 'vocabCorrect', 'vocabIncorrect', 'grammarCorrect', 'grammarIncorrect', 'userSpanishPct', 'comprehension'],
  additionalProperties: false,
};

// candidates:     { vocab: [{ id, spanish, forms }], grammar: [{ id, title }] }
//                 from progressTracker.assessmentCandidates
// previousAiText: the tutor's last message ('' if there isn't one)
// userText:       the learner's new message
// returns the assessment object described by assessmentSchema
// (progressTracker.applyAssessment drops any IDs that aren't real)
async function assessTurn({ candidates, previousAiText, userText }) {
  const response = await getClient().responses.create({
    model: ASSESS_MODEL,
    instructions: assessInstructions,
    input: formatAssessmentInput(candidates, previousAiText, userText),
    text: {
      format: { type: 'json_schema', name: 'turn_assessment', schema: assessmentSchema, strict: true },
    },
  });

  return JSON.parse(response.output_text);
}

function formatAssessmentInput(candidates, previousAiText, userText) {
  const vocabLines = candidates.vocab.map((item) =>
    item.forms.length > 0 ? `${item.id} | ${item.spanish} | ${item.forms.join(', ')}` : `${item.id} | ${item.spanish}`
  );
  const grammarLines = candidates.grammar.map((point) => `${point.id} | ${point.title}`);

  return [
    `TUTOR'S PREVIOUS MESSAGE:\n${previousAiText || '(none)'}`,
    `LEARNER'S REPLY:\n${userText}`,
    `CANDIDATE VOCABULARY (id | Spanish | other accepted forms):\n${vocabLines.join('\n')}`,
    `CANDIDATE GRAMMAR (id | title):\n${grammarLines.join('\n')}`,
  ].join('\n\n');
}

module.exports = { getChatResponse, assessTurn, formatAssessmentInput };
