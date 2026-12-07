// Tests for the voice WebSocket in voiceSocket.js.
//
// The database and ElevenLabs (voice.js) are replaced with fakes, and runChatTurn is a
// fake passed in directly, so these tests run offline. A real HTTP server and a real
// WebSocket client are used, so the handshake and auth are tested for real.

const http = require('http');
const WebSocket = require('ws');

jest.mock('./database.js', () => ({
  getUserByToken: jest.fn(async (token) => (token === 'good-token' ? { email: 'a@test.com' } : null)),
}));

jest.mock('./voice', () => ({
  transcribe: jest.fn(async () => 'hola'),
  synthesize: jest.fn(async () => Buffer.from('fake-mp3')),
}));

const { transcribe, synthesize } = require('./voice');
const { attachVoiceSocket, getCookie } = require('./voiceSocket');

const fakeMessages = [
  { id: '1', from: 'me', text: 'hola' },
  { id: '2', from: 'them', text: '¡Hola! ¿Qué tal?' },
];
const runChatTurn = jest.fn(async () => fakeMessages);

let server;
let url;

beforeAll(async () => {
  server = http.createServer();
  attachVoiceSocket(server, runChatTurn);
  await new Promise((resolve) => server.listen(0, resolve)); // port 0 = any free port
  url = `ws://localhost:${server.address().port}/ws/voice`;
});

afterAll(() => new Promise((resolve) => server.close(resolve)));

beforeEach(() => jest.clearAllMocks());

// Opens a socket with the given login cookie and resolves once it's open
function connect(cookie) {
  const ws = new WebSocket(url, { headers: cookie ? { cookie } : {} });
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve(ws));
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', reject);
  });
}

// Collects the next `count` messages; JSON ones are parsed, binary ones stay Buffers
function nextMessages(ws, count) {
  return new Promise((resolve) => {
    const received = [];
    ws.on('message', (data, isBinary) => {
      received.push(isBinary ? data : JSON.parse(data.toString()));
      if (received.length === count) resolve(received);
    });
  });
}

test('refuses to connect without a login cookie', async () => {
  await expect(connect(null)).rejects.toThrow('HTTP 401');
});

test('refuses to connect with an unknown token', async () => {
  await expect(connect('token=bad-token')).rejects.toThrow('HTTP 401');
});

test('a recording gets a transcript, the saved messages, then the spoken reply', async () => {
  const ws = await connect('theme=dark; token=good-token');
  const received = nextMessages(ws, 3);
  ws.send(Buffer.from('fake-webm'));

  const [transcript, messages, audio] = await received;
  expect(transcript).toEqual({ type: 'transcript', text: 'hola' });
  expect(messages).toEqual({ type: 'messages', messages: fakeMessages });
  expect(audio.toString()).toBe('fake-mp3');

  expect(runChatTurn).toHaveBeenCalledWith('a@test.com', 'hola');
  expect(synthesize).toHaveBeenCalledWith('¡Hola! ¿Qué tal?');
  ws.close();
});

test("silence doesn't run a chat turn", async () => {
  transcribe.mockResolvedValueOnce('');
  const ws = await connect('token=good-token');
  const received = nextMessages(ws, 1);
  ws.send(Buffer.from('silence'));

  const [error] = await received;
  expect(error.type).toBe('error');
  expect(runChatTurn).not.toHaveBeenCalled();
  ws.close();
});

test('a chat model failure is reported with its message', async () => {
  const modelDown = new Error('The chat model is unavailable right now');
  modelDown.status = 502;
  runChatTurn.mockRejectedValueOnce(modelDown);

  const ws = await connect('token=good-token');
  const received = nextMessages(ws, 2);
  ws.send(Buffer.from('fake-webm'));

  const [, error] = await received;
  expect(error).toEqual({ type: 'error', msg: 'The chat model is unavailable right now' });
  expect(synthesize).not.toHaveBeenCalled();
  ws.close();
});

test('text messages are rejected', async () => {
  const ws = await connect('token=good-token');
  const received = nextMessages(ws, 1);
  ws.send('hello');

  const [error] = await received;
  expect(error.type).toBe('error');
  expect(transcribe).not.toHaveBeenCalled();
  ws.close();
});

test('getCookie finds one cookie in a Cookie header', () => {
  expect(getCookie('a=1; token=abc; b=2', 'token')).toBe('abc');
  expect(getCookie('a=1', 'token')).toBeNull();
  expect(getCookie(undefined, 'token')).toBeNull();
});
