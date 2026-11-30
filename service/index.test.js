// Tests for the HTTP endpoints in index.js.
//
// The real database.js (MongoDB) and chatModel.js (OpenAI) are replaced with
// fakes, so these tests run offline and never touch your real data.

const request = require('supertest');

// Fake database: same functions as database.js, but stored in plain arrays.
// (jest.mock factories can only use variables whose names start with "mock")
jest.mock('./database.js', () => {
  const mockDb = { users: [], chats: [], progress: [] };
  const copy = (obj) => (obj ? structuredClone(obj) : null);

  return {
    getUser: jest.fn(async (email) => copy(mockDb.users.find((u) => u.email === email))),
    getUserByToken: jest.fn(async (token) => copy(mockDb.users.find((u) => u.token === token))),
    addUser: jest.fn(async (user) => {
      mockDb.users.push(copy(user));
    }),
    updateUser: jest.fn(async (user) => {
      const stored = mockDb.users.find((u) => u.email === user.email);
      Object.assign(stored, copy(user));
    }),
    updateUserRemoveAuth: jest.fn(async (user) => {
      delete mockDb.users.find((u) => u.email === user.email).token;
    }),
    getChat: jest.fn(async (email) =>
      mockDb.chats
        .filter((m) => m.email === email)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(({ email, ...rest }) => copy(rest))
    ),
    addChatMessages: jest.fn(async (messages) => {
      mockDb.chats.push(...messages.map(copy));
    }),
    getProgress: jest.fn(async (email) => {
      const found = mockDb.progress.find((p) => p.email === email);
      if (!found) return null;
      const { email: _e, ...rest } = copy(found);
      return rest;
    }),
    replaceProgress: jest.fn(async (progress) => {
      mockDb.progress = mockDb.progress.filter((p) => p.email !== progress.email);
      mockDb.progress.push(copy(progress));
    }),
    // Applies { $set } with dotted paths like 'vocab.hola', the way MongoDB does
    updateProgress: jest.fn(async (email, update) => {
      const stored = mockDb.progress.find((p) => p.email === email);
      if (!stored) return;
      for (const [path, value] of Object.entries(update.$set ?? {})) {
        const keys = path.split('.');
        let target = stored;
        for (const key of keys.slice(0, -1)) target = target[key] ??= {};
        target[keys.at(-1)] = copy(value);
      }
    }),
    // test helpers
    __data: mockDb,
    __reset: () => {
      mockDb.users = [];
      mockDb.chats = [];
      mockDb.progress = [];
    },
  };
});

// uuid v14 is ESM-only, which Jest can't require, so use Node's built-in generator in tests
jest.mock('uuid', () => ({ v4: () => require('crypto').randomUUID() }));

// Fake chat model: replies and grades instantly instead of calling OpenAI.
// By default the grader says the learner used "hola" correctly.
jest.mock('./chatModel', () => ({
  getChatResponse: jest.fn(async (history, text) => `echo: ${text}`),
  assessTurn: jest.fn(async () => ({
    aiIntroduced: [],
    vocabCorrect: ['hola'],
    vocabIncorrect: [],
    grammarCorrect: [],
    grammarIncorrect: [],
    userSpanishPct: 100,
    comprehension: 'understood',
  })),
}));

const DB = require('./database.js');
const { getChatResponse, assessTurn } = require('./chatModel');
const { CURRICULUM_VERSION, getUnit } = require('./curriculum');
const app = require('./index');

// Pull the "token=..." part out of the Set-Cookie response header
function authCookie(res) {
  const cookies = res.headers['set-cookie'] || [];
  const tokenCookie = cookies.find((c) => c.startsWith('token='));
  return tokenCookie ? tokenCookie.split(';')[0] : undefined;
}

async function signUp(email = 'a@test.com', password = 'secret') {
  const res = await request(app).post('/api/auth/create').send({ email, password });
  return { res, cookie: authCookie(res) };
}

beforeEach(() => {
  DB.__reset();
  jest.clearAllMocks();
});

describe('auth', () => {
  test('signup creates a user, sets a cookie, and stores a hashed password', async () => {
    const { res, cookie } = await signUp('a@test.com', 'secret');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: 'a@test.com' });
    expect(cookie).toMatch(/^token=.+/);

    const stored = DB.__data.users[0];
    expect(stored.email).toBe('a@test.com');
    expect(stored.password).not.toBe('secret'); // bcrypt hash, not plain text
    expect(`token=${stored.token}`).toBe(cookie);
  });

  test('signup starts the new user at the beginning of the curriculum', async () => {
    await signUp('a@test.com');

    expect(DB.__data.progress).toHaveLength(1);
    expect(DB.__data.progress[0]).toMatchObject({
      email: 'a@test.com',
      curriculumVersion: CURRICULUM_VERSION,
      currentUnit: 'u01',
      level: 'pre-A1',
      vocab: {},
    });
  });

  test('signup with an existing email returns 409', async () => {
    await signUp('a@test.com');
    const { res } = await signUp('a@test.com');

    expect(res.status).toBe(409);
    expect(DB.__data.users).toHaveLength(1);
  });

  test('login with the right password saves a new token to the database', async () => {
    const { cookie: oldCookie } = await signUp('a@test.com', 'secret');

    const res = await request(app).post('/api/auth/login').send({ email: 'a@test.com', password: 'secret' });
    const newCookie = authCookie(res);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ email: 'a@test.com' });
    expect(newCookie).not.toBe(oldCookie);
    expect(DB.updateUser).toHaveBeenCalled();

    // The new token works on a protected endpoint, the old one doesn't
    expect((await request(app).get('/api/chat').set('Cookie', newCookie)).status).toBe(200);
    expect((await request(app).get('/api/chat').set('Cookie', oldCookie)).status).toBe(401);
  });

  test('login with the wrong password returns 401', async () => {
    await signUp('a@test.com', 'secret');
    const res = await request(app).post('/api/auth/login').send({ email: 'a@test.com', password: 'wrong' });

    expect(res.status).toBe(401);
    expect(authCookie(res)).toBeUndefined();
  });

  test('login with an unknown email returns 401', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@test.com', password: 'x' });

    expect(res.status).toBe(401);
  });

  test('logout removes the token so it stops working', async () => {
    const { cookie } = await signUp('a@test.com');

    const res = await request(app).delete('/api/auth/logout').set('Cookie', cookie);

    expect(res.status).toBe(204);
    expect(DB.__data.users[0].token).toBeUndefined();
    expect((await request(app).get('/api/chat').set('Cookie', cookie)).status).toBe(401);
  });

  test('logout without a cookie still succeeds', async () => {
    const res = await request(app).delete('/api/auth/logout');

    expect(res.status).toBe(204);
    expect(DB.updateUserRemoveAuth).not.toHaveBeenCalled();
  });
});

describe('progress', () => {
  test('requires login', async () => {
    const res = await request(app).get('/api/progress');
    expect(res.status).toBe(401);
  });

  test('a new user has no known or learning words, and the first units as future words', async () => {
    const { cookie } = await signUp('a@test.com');

    const res = await request(app).get('/api/progress').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.body.known).toEqual([]);
    expect(res.body.learning).toEqual([]);
    expect(res.body.future[0]).toEqual({ spanish: 'hola', english: 'hello' });
    expect(res.body.future).toHaveLength(getUnit('u01').vocab.length + getUnit('u02').vocab.length);
  });

  test('returns the user\'s words sorted into known and learning', async () => {
    const { cookie } = await signUp('a@test.com');
    DB.__data.progress[0].vocab = { gracias: { status: 'mastered' }, hola: { status: 'practicing' } };

    const res = await request(app).get('/api/progress').set('Cookie', cookie);

    expect(res.body.known).toEqual([{ spanish: 'gracias', english: 'thank you' }]);
    expect(res.body.learning).toEqual([{ spanish: 'hola', english: 'hello' }]);
    expect(res.body.email).toBeUndefined();
  });

  test('creates fresh progress for a user with none, or with the old stub lists', async () => {
    const { cookie } = await signUp('a@test.com');

    DB.__data.progress = []; // like a user who signed up before progress existed
    let res = await request(app).get('/api/progress').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.future[0]).toEqual({ spanish: 'hola', english: 'hello' });
    expect(DB.__data.progress).toHaveLength(1);

    DB.__data.progress = [{ email: 'a@test.com', known: [{ spanish: 'x', english: 'y' }], learning: [], future: [] }];
    res = await request(app).get('/api/progress').set('Cookie', cookie);
    expect(res.body.known).toEqual([]);
    expect(DB.__data.progress).toHaveLength(1);
    expect(DB.__data.progress[0].curriculumVersion).toBe(CURRICULUM_VERSION);
  });
});

describe('chat', () => {
  test('requires login', async () => {
    expect((await request(app).get('/api/chat')).status).toBe(401);
    expect((await request(app).post('/api/chat').send({ text: 'hola' })).status).toBe(401);
  });

  test('a new user has an empty chat', async () => {
    const { cookie } = await signUp();
    const res = await request(app).get('/api/chat').set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  test('empty or blank text returns 400 and saves nothing', async () => {
    const { cookie } = await signUp();

    expect((await request(app).post('/api/chat').set('Cookie', cookie).send({})).status).toBe(400);
    expect((await request(app).post('/api/chat').set('Cookie', cookie).send({ text: '   ' })).status).toBe(400);
    expect(DB.__data.chats).toHaveLength(0);
  });

  test('sending a message saves it and the reply, and returns both without email', async () => {
    const { cookie } = await signUp('a@test.com');

    const res = await request(app).post('/api/chat').set('Cookie', cookie).send({ text: '  hola  ' });

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toMatchObject({ from: 'me', text: 'hola' });
    expect(res.body[1]).toMatchObject({ from: 'them', text: 'echo: hola' });
    expect(res.body[0].email).toBeUndefined();

    // Saved in the database with the user's email, reply timestamped after the message
    expect(DB.__data.chats).toHaveLength(2);
    expect(DB.__data.chats.every((m) => m.email === 'a@test.com')).toBe(true);
    expect(DB.__data.chats[1].createdAt > DB.__data.chats[0].createdAt).toBe(true);
  });

  test('GET returns the conversation in order, and history is passed to the model', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'uno' });
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'dos' });

    // The second call should have received the first exchange as history
    const historySent = getChatResponse.mock.calls[1][0];
    expect(historySent.map((m) => m.text)).toEqual(['uno', 'echo: uno']);

    const res = await request(app).get('/api/chat').set('Cookie', cookie);
    expect(res.body.map((m) => m.text)).toEqual(['uno', 'echo: uno', 'dos', 'echo: dos']);
  });

  test('users only see their own messages', async () => {
    const { cookie: cookieA } = await signUp('a@test.com');
    const { cookie: cookieB } = await signUp('b@test.com');
    await request(app).post('/api/chat').set('Cookie', cookieA).send({ text: 'from A' });

    const res = await request(app).get('/api/chat').set('Cookie', cookieB);
    expect(res.body).toEqual([]);
  });

  test('if the model fails, returns 502 and saves no messages or grading', async () => {
    const { cookie } = await signUp();
    getChatResponse.mockRejectedValueOnce(new Error('OpenAI is down'));
    jest.spyOn(console, 'error').mockImplementation(() => {}); // keep test output quiet

    const res = await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'hola' });

    expect(res.status).toBe(502);
    expect(DB.__data.chats).toHaveLength(0);
    expect(DB.__data.progress[0].vocab).toEqual({});
    console.error.mockRestore();
  });
});

describe('chat lessons and progress', () => {
  const progressOf = () => DB.__data.progress[0];

  test('the first message starts a lesson and sends the lesson plan to the model', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'hi!' });

    const lesson = progressOf().currentLesson;
    expect(lesson).toMatchObject({ unitId: 'u01', newVocab: ['hola', 'adios', 'me-llamo', 'como-te-llamas'] });

    const instructions = getChatResponse.mock.calls[0][2];
    expect(instructions).toContain('THIS LESSON');
    expect(instructions).toContain('hola (hello)');
    expect(instructions).toContain('very first lesson');
  });

  test('the grader gets the learner\'s message, the previous reply and candidate words', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'uno' });
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'dos' });

    const firstCall = assessTurn.mock.calls[0][0];
    expect(firstCall).toMatchObject({ previousAiText: '', userText: 'uno' });
    expect(firstCall.candidates.vocab.map((v) => v.id)).toContain('hola');
    expect(firstCall.candidates.grammar.map((g) => g.id)).toContain('g-me-llamo');

    expect(assessTurn.mock.calls[1][0]).toMatchObject({ previousAiText: 'echo: uno', userText: 'dos' });
  });

  test('a graded turn updates the learner\'s words and the lesson turn count', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'hola' });
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'hola otra vez' });

    expect(progressOf().vocab.hola).toMatchObject({ status: 'practicing', correct: 2, streak: 2 });
    expect(progressOf().currentLesson.turnCount).toBe(2);
    expect(progressOf().recentTurns).toHaveLength(2);

    // The word now shows on the Progress page
    const res = await request(app).get('/api/progress').set('Cookie', cookie);
    expect(res.body.learning).toEqual([{ spanish: 'hola', english: 'hello' }]);
  });

  test('the same lesson continues across messages', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'uno' });
    const firstLessonId = progressOf().currentLesson.id;
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'dos' });

    expect(progressOf().currentLesson.id).toBe(firstLessonId);
    expect(getChatResponse.mock.calls[1][2]).toContain('turn 1, stage: warm-up');
  });

  test('if grading fails, the reply still comes back and the turn still counts', async () => {
    const { cookie } = await signUp();
    assessTurn.mockRejectedValueOnce(new Error('bad JSON'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const res = await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'hola' });

    expect(res.status).toBe(200);
    expect(res.body[1].text).toBe('echo: hola');
    expect(DB.__data.chats).toHaveLength(2);
    expect(progressOf().vocab).toEqual({});
    expect(progressOf().currentLesson.turnCount).toBe(1);
    expect(console.error).toHaveBeenCalledWith('Assessment error:', 'bad JSON');
    console.error.mockRestore();
  });

  test('if saving progress fails, the reply still comes back', async () => {
    const { cookie } = await signUp();
    await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'uno' }); // lesson exists now
    DB.updateProgress.mockRejectedValueOnce(new Error('Mongo is down'));
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const res = await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'dos' });

    expect(res.status).toBe(200);
    expect(DB.__data.chats).toHaveLength(4);
    expect(console.error).toHaveBeenCalledWith('Progress update error:', 'Mongo is down');
    console.error.mockRestore();
  });

  test('a user with old stub progress gets fresh curriculum progress when they chat', async () => {
    const { cookie } = await signUp();
    DB.__data.progress = [{ email: 'a@test.com', known: [], learning: [], future: [] }];

    const res = await request(app).post('/api/chat').set('Cookie', cookie).send({ text: 'hola' });

    expect(res.status).toBe(200);
    expect(DB.__data.progress).toHaveLength(1);
    expect(progressOf()).toMatchObject({ curriculumVersion: CURRICULUM_VERSION, currentUnit: 'u01' });
    expect(progressOf().vocab.hola.status).toBe('practicing');
  });
});
