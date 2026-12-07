const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const express = require('express');
const uuid = require('uuid');
const { getChatResponse, assessTurn } = require('./chatModel');
const { getSystemPrompt } = require('./chatPrompt');
const { ensureLesson } = require('./lessonPlanner');
const {
  createInitialProgress,
  isCurrentProgress,
  applyAssessment,
  assessmentCandidates,
  toVocabLists,
} = require('./progressTracker');
const DB = require('./database.js');
const { attachVoiceSocket } = require('./voiceSocket');
const app = express();

const authCookieName = 'token';

const port = process.argv.length > 2 ? process.argv[2] : 4000;

// JSON body parsing using built-in middleware
app.use(express.json());

// Use the cookie parser middleware for tracking authentication tokens
app.use(cookieParser());

// Serve up the front-end static content hosting
app.use(express.static('public'));

// Router for service endpoints
var apiRouter = express.Router();
app.use(`/api`, apiRouter);



//service endpoints here

//copied from simon

// CreateAuth a new user
apiRouter.post('/auth/create', async (req, res) => {
  if (await findUser('email', req.body.email)) {
    res.status(409).send({ msg: 'Existing user' });
  } else {
    const user = await createUser(req.body.email, req.body.password);

    setAuthCookie(res, user.token);
    res.send({ email: user.email });
  }
});

// GetAuth login an existing user
apiRouter.post('/auth/login', async (req, res) => {
  const user = await findUser('email', req.body.email);
  if (user) {
    if (await bcrypt.compare(req.body.password, user.password)) {
      user.token = uuid.v4();
      await DB.updateUser(user); // save the new auth token
      setAuthCookie(res, user.token);
      res.send({ email: user.email });
      return;
    }
  }
  res.status(401).send({ msg: 'Unauthorized' });
});

// DeleteAuth logout a user
apiRouter.delete('/auth/logout', async (req, res) => {
  const user = await findUser('token', req.cookies[authCookieName]);
  if (user) {
    await DB.updateUserRemoveAuth(user);
  }
  res.clearCookie(authCookieName);
  res.status(204).end();
});

// Middleware to verify that the user is authorized to call an endpoint
const verifyAuth = async (req, res, next) => {
  const user = await findUser('token', req.cookies[authCookieName]);
  if (user) {
    req.user = user; // let the endpoint know who is calling
    next();
  } else {
    res.status(401).send({ msg: 'Unauthorized' });
  }
};

// GetProgress returns the logged-in user's vocab lists: { known, learning, future }
apiRouter.get('/progress', verifyAuth, async (req, res) => {
  const progress = await loadProgress(req.user.email);
  res.send(toVocabLists(progress));
});

// GetChat returns the logged-in user's chat messages
apiRouter.get('/chat', verifyAuth, async (req, res) => {
  res.send(await DB.getChat(req.user.email));
});

// SendChat saves the user's message, generates a reply, and returns both
apiRouter.post('/chat', verifyAuth, async (req, res) => {
  const text = req.body.text?.trim();
  if (!text) {
    res.status(400).send({ msg: 'Message text is required' });
    return;
  }

  try {
    res.send(await runChatTurn(req.user.email, text));
  } catch (err) {
    // Errors runChatTurn expects (like the model being down) carry a status code.
    // Anything else is unexpected and goes to the default error handler.
    if (!err.status) throw err;
    res.status(err.status).send({ msg: err.message });
  }
});

// Runs one chat turn: builds the prompt, gets the reply, grades the learner's message,
// and saves everything. Text (POST /api/chat) and voice (WebSocket) both use this.
// email: the logged-in user's email
// text:  the learner's message (already trimmed and non-empty)
// returns [myMessage, reply] without the email field, matching what GET /api/chat returns
// throws an error with status 502 if the chat model fails
async function runChatTurn(email, text) {
  const now = new Date();
  const [history, savedProgress] = await Promise.all([DB.getChat(email), loadProgress(email)]);

  // Keep the current lesson, or start a new one (saved right away so the next message uses it)
  const { lesson, update: lessonUpdate, progress } = ensureLesson(savedProgress, now);
  if (lessonUpdate) await DB.updateProgress(email, lessonUpdate);

  // Generate the reply and grade the learner's message at the same time, so grading adds no wait
  const previousAiText = history.findLast((message) => message.from === 'them')?.text ?? '';
  const [replyResult, assessmentResult] = await Promise.allSettled([
    getChatResponse(history, text, getSystemPrompt({ progress, lesson })),
    assessTurn({ candidates: assessmentCandidates(progress, lesson), previousAiText, userText: text }),
  ]);

  if (replyResult.status === 'rejected') {
    console.error('Chat model error:', replyResult.reason?.message);
    const err = new Error('The chat model is unavailable right now');
    err.status = 502;
    throw err;
  }

  // Only save the messages once the model has replied, so a failed request
  // doesn't leave an unanswered message in the history
  // The reply's timestamp is 1ms later so sorting by createdAt always puts it after the user's message
  const myMessage = { id: uuid.v4(), from: 'me', text: text, createdAt: now };
  const reply = { id: uuid.v4(), from: 'them', text: replyResult.value, createdAt: new Date(now.getTime() + 1) };
  await DB.addChatMessages([
    { ...myMessage, email: email },
    { ...reply, email: email },
  ]);

  // Update progress. If grading failed, the turn still counts toward the lesson.
  // A progress failure shouldn't cost the user their reply, so it's only logged.
  let assessment = null;
  if (assessmentResult.status === 'fulfilled') {
    assessment = assessmentResult.value;
  } else {
    console.error('Assessment error:', assessmentResult.reason?.message);
  }
  try {
    await DB.updateProgress(email, applyAssessment(progress, lesson, assessment, now));
  } catch (err) {
    console.error('Progress update error:', err.message);
  }

  // Return the messages without the email field, matching what GET /api/chat returns
  return [myMessage, reply];
}

// Returns the user's progress, creating it if they don't have any yet or still have
// progress from before the curriculum existed (or from an older curriculum version)
async function loadProgress(email) {
  const progress = await DB.getProgress(email);
  if (isCurrentProgress(progress)) return progress;

  const fresh = createInitialProgress(email);
  await DB.replaceProgress(fresh);
  return fresh;
}


async function createUser(email, password) {
  const passwordHash = await bcrypt.hash(password, 10);

  const user = {
    email: email,
    password: passwordHash,
    token: uuid.v4(),
  };
  await DB.addUser(user);

  // Start every new user at the beginning of the curriculum
  await DB.replaceProgress(createInitialProgress(email));

  return user;
}

async function findUser(field, value) {
  if (!value) return null;

  if (field === 'token') {
    return DB.getUserByToken(value);
  }
  return DB.getUser(value);
}

// setAuthCookie in the HTTP response
function setAuthCookie(res, authToken) {
  res.cookie(authCookieName, authToken, {
    maxAge: 1000 * 60 * 60 * 24 * 365,
    secure: true,
    httpOnly: true,
    sameSite: 'strict',
  });
}


// Return the application's default page if the path is unknown
app.use((_req, res) => {
  res.sendFile('index.html', { root: 'public' });
});


// Default error handler
app.use(function (err, req, res, next) {
  res.status(500).send({ type: err.name, message: err.message });
});





// Only start the server when this file is run directly (node index.js).
// Tests import the app instead, so they can send requests without opening a port.
if (require.main === module) {
  const server = app.listen(port, () => {
    console.log(`Listening on port ${port}`);
  });

  // Voice chat runs over a WebSocket on the same port (ws://<host>/ws/voice)
  attachVoiceSocket(server, runChatTurn);
}

module.exports = app;