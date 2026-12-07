const { WebSocketServer } = require('ws');
const DB = require('./database.js');
const { transcribe, synthesize } = require('./voice');

// The path the browser connects to: ws://<host>/ws/voice (wss:// in production)
const VOICE_PATH = '/ws/voice';

// Must match the cookie name index.js sets at login
const authCookieName = 'token';

// A push-to-talk recording is small; this stops anyone from sending huge uploads
const MAX_AUDIO_BYTES = 10 * 1024 * 1024; // 10 MB

// Protocol (one push-to-talk turn):
//   browser -> server  binary                        the recording
//   server  -> browser {type:'transcript', text}     what ElevenLabs heard
//   server  -> browser {type:'messages', messages}   [myMessage, reply], same as POST /api/chat
//   server  -> browser binary                        the reply spoken as mp3
//   server  -> browser {type:'error', msg}           something went wrong with this turn
//
// httpServer:  the server returned by app.listen
// runChatTurn: index.js's runChatTurn(email, text), passed in so the two files don't require each other
function attachVoiceSocket(httpServer, runChatTurn) {
  // noServer: we decide ourselves which upgrade requests to accept (only logged-in users)
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_AUDIO_BYTES });

  // A WebSocket starts as an HTTP request with "Upgrade: websocket".
  // Express never sees it, so we check the path and login cookie here instead of with verifyAuth.
  httpServer.on('upgrade', async (req, socket, head) => {
    if (new URL(req.url, 'http://localhost').pathname !== VOICE_PATH) {
      socket.destroy();
      return;
    }

    let user = null;
    try {
      const token = getCookie(req.headers.cookie, authCookieName);
      user = token ? await DB.getUserByToken(token) : null;
    } catch (err) {
      console.error('Voice auth error:', err.message);
    }
    if (!user) {
      // Answer with a plain HTTP 401 and close, so the connection never opens
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    // Finish the handshake; from here on it's a WebSocket connection
    wss.handleUpgrade(req, socket, head, (ws) => handleConnection(ws, user.email, runChatTurn));
  });

  return wss;
}

// Runs for each open voice connection. email is fixed for the connection's lifetime.
function handleConnection(ws, email, runChatTurn) {
  let busy = false; // one turn at a time, so replies can't arrive out of order

  const sendJson = (data) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(data));
  };

  ws.on('message', async (data, isBinary) => {
    if (!isBinary) {
      sendJson({ type: 'error', msg: 'Send audio as a binary message' });
      return;
    }
    if (busy) {
      sendJson({ type: 'error', msg: 'Still working on your last message' });
      return;
    }

    busy = true;
    try {
      // 1. Speech -> text
      const text = await transcribe(data, 'audio/webm');
      if (!text) {
        sendJson({ type: 'error', msg: "I didn't catch that. Try again?" });
        return;
      }
      sendJson({ type: 'transcript', text: text });

      // 2. The same turn as typing it: prompt, reply, grading, saving
      const messages = await runChatTurn(email, text);
      sendJson({ type: 'messages', messages: messages });

      // 3. Text -> speech. The messages are already saved, so if this fails
      //    the user still sees the reply, they just don't hear it.
      const reply = messages[messages.length - 1];
      const audio = await synthesize(reply.text);
      if (ws.readyState === ws.OPEN) ws.send(audio, { binary: true });
    } catch (err) {
      console.error('Voice turn error:', err.message);
      // Errors from runChatTurn with a status are safe to show; hide the details of anything else
      sendJson({ type: 'error', msg: err.status ? err.message : 'Something went wrong with voice. Try again?' });
    } finally {
      busy = false;
    }
  });

  ws.on('error', (err) => console.error('Voice socket error:', err.message));
}

// Reads one cookie from a Cookie header like "token=abc; theme=dark".
// (cookie-parser only runs on Express requests, and this request never reaches Express.)
function getCookie(cookieHeader, name) {
  for (const part of (cookieHeader || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

module.exports = { attachVoiceSocket, getCookie };
