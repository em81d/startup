// Tests for chatModel.js. The OpenAI client is replaced with a fake that records
// each request, so these run offline and check what would be sent.

jest.mock('openai', () => {
  const mockCreate = jest.fn();
  const MockOpenAI = jest.fn(() => ({ responses: { create: mockCreate } }));
  MockOpenAI.__mockCreate = mockCreate;
  return MockOpenAI;
});

const OpenAI = require('openai');
const mockCreate = OpenAI.__mockCreate;

process.env.OPENAI_API_KEY = 'test-key';
const { getChatResponse, assessTurn, formatAssessmentInput } = require('./chatModel');

beforeEach(() => mockCreate.mockReset());

const candidates = {
  vocab: [
    { id: 'hola', spanish: 'hola', forms: [] },
    { id: 'ser', spanish: 'ser', forms: ['soy', 'eres'] },
  ],
  grammar: [{ id: 'g-me-llamo', title: 'Introducing yourself' }],
};

test('getChatResponse sends the instructions and history, and returns the text', async () => {
  mockCreate.mockResolvedValue({ output_text: '¡Hola!' });
  const history = [{ from: 'me', text: 'hi' }, { from: 'them', text: 'hello' }];

  const reply = await getChatResponse(history, 'hola', 'BE A TUTOR');

  expect(reply).toBe('¡Hola!');
  expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
    instructions: 'BE A TUTOR',
    input: [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
      { role: 'user', content: 'hola' },
    ],
  }));
});

test('assessTurn asks for strict JSON and parses the result', async () => {
  const assessment = {
    aiIntroduced: [], vocabCorrect: ['hola'], vocabIncorrect: [],
    grammarCorrect: [], grammarIncorrect: [], userSpanishPct: 100, comprehension: 'understood',
  };
  mockCreate.mockResolvedValue({ output_text: JSON.stringify(assessment) });

  const result = await assessTurn({ candidates, previousAiText: 'Hi!', userText: 'hola' });

  expect(result).toEqual(assessment);
  const request = mockCreate.mock.calls[0][0];
  expect(request.text.format).toMatchObject({ type: 'json_schema', name: 'turn_assessment', strict: true });
  // Strict mode needs every property to be required, with no extra properties
  const schema = request.text.format.schema;
  expect(schema.required.sort()).toEqual(Object.keys(schema.properties).sort());
  expect(schema.additionalProperties).toBe(false);
});

test('assessTurn rejects if the model returns invalid JSON', async () => {
  mockCreate.mockResolvedValue({ output_text: 'not json' });
  await expect(assessTurn({ candidates, previousAiText: '', userText: 'hola' })).rejects.toThrow();
});

test('the grading input lists both messages and the candidates', () => {
  const input = formatAssessmentInput(candidates, '', 'me llamo Ana');
  expect(input).toContain("TUTOR'S PREVIOUS MESSAGE:\n(none)");
  expect(input).toContain("LEARNER'S REPLY:\nme llamo Ana");
  expect(input).toContain('hola | hola\n');
  expect(input).toContain('ser | ser | soy, eres');
  expect(input).toContain('g-me-llamo | Introducing yourself');
});
