import React from 'react';
import { NavLink } from 'react-router-dom';

const introMessage = { id: 'intro', from: 'them', text: "Hi, let's get started." };

export function Chat({ userEmail }) {
  return (
    <main className="page">
      <h2>Chat</h2>

      <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-start">
        {userEmail ? (
          <ChatWindow />
        ) : (
          <section className="card min-w-0 flex-1">
            <h3>Log in to start chatting</h3>
            <p className="mt-2 text-mist-600">
              Your conversation picks up right where you left off.
            </p>
            <NavLink className="btn mt-5" to="/login">Go to login</NavLink>
          </section>
        )}

        <section className="card card-accent lg:w-72 lg:shrink-0">
          <h3>Focus for this conversation</h3>
          <ul className="mt-3 list-inside list-disc space-y-1 text-mist-700">
            <li>Using past tense</li>
            <li>Talking about professions</li>
          </ul>
        </section>
      </div>
    </main>
  );
}

function ChatWindow() {
  const [messages, setMessages] = React.useState([]);
  const [loadError, setLoadError] = React.useState('');
  const [sendError, setSendError] = React.useState('');
  const [draft, setDraft] = React.useState('');
  const [sending, setSending] = React.useState(false);
  const [mode, setMode] = React.useState('text'); // 'text' or 'voice'
  const scrollRef = React.useRef(null);

  function changeMode(newMode) {
    setMode(newMode);
    setSendError(''); // an error from the other mode no longer applies
  }

  // Load this user's chat history from the service when the page opens
  React.useEffect(() => {
    fetch('/api/chat')
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        return res.json();
      })
      .then(setMessages)
      .catch((err) => setLoadError(err.message));
  }, []);

  // Keep the newest message in view
  React.useEffect(() => {
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, sending]);

  async function handleSubmit(e) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;

    setSendError('');
    setSending(true);
    try {
      // The service saves the message and returns [myMessage, reply]
      const res = await fetch('/api/chat', {
        method: 'post',
        body: JSON.stringify({ text: text }),
        headers: { 'Content-type': 'application/json; charset=UTF-8' },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.msg || `Request failed (${res.status})`);
      }

      const newMessages = await res.json();
      setMessages((prev) => [...prev, ...newMessages]);
      setDraft('');
    } catch (err) {
      setSendError(`Couldn't send your message: ${err.message}`);
    } finally {
      setSending(false);
    }
  }

  const allMessages = [introMessage, ...messages];

  return (
    <section className="card min-w-0 flex-1">
      <ModeToggle mode={mode} onChange={changeMode} />

      <div className="chat-window" ref={scrollRef}>
        {allMessages.map((message) => (
          <div key={message.id} className={message.from === 'me' ? 'bubble bubble-me' : 'bubble bubble-them'}>
            {message.text}
          </div>
        ))}
        {sending && <div className="bubble bubble-them text-mist-500">...</div>}
        {loadError && <p className="text-sm text-red-600">Couldn't load your messages: {loadError}</p>}
      </div>

      {/* Same messages in both modes; only the way you send one changes */}
      {mode === 'text' ? (
        <form className="mt-4 flex gap-3" onSubmit={handleSubmit}>
          <input
            className="field-input"
            type="text"
            aria-label="Message"
            placeholder="Type a message..."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="btn" type="submit" disabled={sending}>
            {sending ? 'Sending...' : 'Send'}
          </button>
        </form>
      ) : (
        <VoiceControls
          onMessages={(newMessages) => setMessages((prev) => [...prev, ...newMessages])}
          onError={setSendError}
        />
      )}
      {sendError && <p className="mt-2 text-sm text-red-600">{sendError}</p>}
    </section>
  );
}

// Two buttons that act like a switch. aria-pressed tells screen readers which one is on.
function ModeToggle({ mode, onChange }) {
  const options = [
    { value: 'text', label: 'Text' },
    { value: 'voice', label: 'Voice' },
  ];

  return (
    <div className="mode-toggle mb-4" role="group" aria-label="Chat mode">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={mode === option.value ? 'mode-option mode-option-active' : 'mode-option'}
          aria-pressed={mode === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// Recordings shorter than this are treated as an accidental tap and not sent
const MIN_RECORDING_MS = 300;

// Push-to-talk voice chat over the /ws/voice WebSocket (see service/voiceSocket.js).
// This component only exists while voice mode is on, so the connection opens when you
// switch to Voice and closes when you switch back.
// onMessages(messages): called with [myMessage, reply] once the server has saved the turn
// onError(text):        shows an error under the chat ('' clears it)
function VoiceControls({ onMessages, onError }) {
  // connecting -> ready -> recording -> thinking -> speaking -> ready  (or closed)
  const [status, setStatus] = React.useState('connecting');
  const [heard, setHeard] = React.useState(''); // what ElevenLabs heard you say, while waiting for the reply

  // Refs hold things that must survive re-renders but shouldn't cause one
  const wsRef = React.useRef(null);
  const streamRef = React.useRef(null); // the microphone, kept open after the first press
  const recorderRef = React.useRef(null);
  const audioRef = React.useRef(null); // the reply that is playing
  const holdingRef = React.useRef(false); // is the button held down right now?

  // Open the WebSocket when voice mode starts, and clean everything up when it ends.
  // The handlers only call state setters, which never change, so setting them up once is safe.
  React.useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protocol}://${window.location.host}/ws/voice`);
    wsRef.current = ws;

    ws.onopen = () => setStatus('ready');
    ws.onclose = () => setStatus('closed');

    ws.onmessage = (event) => {
      // Binary frames arrive as a Blob: that's the spoken reply
      if (event.data instanceof Blob) {
        playReply(event.data);
        return;
      }

      const message = JSON.parse(event.data);
      if (message.type === 'transcript') {
        setHeard(message.text);
      } else if (message.type === 'messages') {
        setHeard('');
        onMessages(message.messages); // stay 'thinking' until the audio arrives
      } else if (message.type === 'error') {
        setHeard('');
        onError(message.msg);
        setStatus('ready');
      }
    };

    return () => {
      ws.onclose = null; // we're closing on purpose, so don't show "disconnected"
      ws.close();
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop()); // turns the mic light off
      streamRef.current = null;
      stopReply();
    };
  }, []);

  function playReply(blob) {
    stopReply();
    const url = URL.createObjectURL(blob); // a temporary URL pointing at the mp3 in memory
    const audio = new Audio(url);
    audioRef.current = audio;

    const finish = () => {
      URL.revokeObjectURL(url); // free the memory
      if (audioRef.current === audio) {
        audioRef.current = null;
        setStatus('ready');
      }
    };
    audio.onended = finish;
    audio.onerror = finish;

    setStatus('speaking');
    audio.play().catch(finish); // e.g. the browser blocked autoplay
  }

  function stopReply() {
    if (!audioRef.current) return;
    audioRef.current.onended = null;
    audioRef.current.pause();
    audioRef.current = null;
  }

  async function startRecording() {
    // You can talk while the tutor is speaking; it stops the reply
    if (status !== 'ready' && status !== 'speaking') return;
    holdingRef.current = true;
    stopReply();
    onError('');

    // Ask for the microphone the first time, then reuse it
    if (!streamRef.current) {
      try {
        streamRef.current = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        onError('Voice mode needs microphone access. Allow it in your browser and try again.');
        setStatus('ready');
        return;
      }
    }
    // The button may have been released while the permission prompt was open
    if (!holdingRef.current) {
      setStatus('ready');
      return;
    }

    const recorder = new MediaRecorder(streamRef.current);
    const chunks = [];
    const startedAt = Date.now();

    recorder.ondataavailable = (event) => chunks.push(event.data);
    recorder.onstop = () => {
      const ws = wsRef.current;
      if (Date.now() - startedAt < MIN_RECORDING_MS || ws.readyState !== WebSocket.OPEN) {
        setStatus(ws.readyState === WebSocket.OPEN ? 'ready' : 'closed');
        return;
      }
      ws.send(new Blob(chunks, { type: recorder.mimeType })); // sent as a binary frame
      setStatus('thinking');
    };

    recorderRef.current = recorder;
    recorder.start();
    setStatus('recording');
  }

  function stopRecording() {
    holdingRef.current = false;
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop(); // fires onstop above
  }

  const hints = {
    connecting: 'Connecting...',
    ready: 'Hold the button and speak. Release to send.',
    recording: 'Listening...',
    thinking: heard ? `You said: "${heard}"` : 'Thinking...',
    speaking: 'Speaking... (hold the button to interrupt)',
    closed: 'Voice disconnected. Switch to Text and back to Voice to reconnect.',
  };
  const canPress = status === 'ready' || status === 'recording' || status === 'speaking';

  return (
    <div className="mt-4 flex items-center gap-4">
      <button
        className="btn touch-none select-none"
        type="button"
        disabled={!canPress}
        // Pointer events cover mouse, touch and pen. Capturing the pointer means we still
        // get pointerup if the finger slides off the button.
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          startRecording();
        }}
        onPointerUp={stopRecording}
        onPointerCancel={stopRecording}
        // Keyboard users hold Space instead (e.repeat ignores the key's auto-repeat)
        onKeyDown={(e) => {
          if (e.key === ' ' && !e.repeat) {
            e.preventDefault();
            startRecording();
          }
        }}
        onKeyUp={(e) => {
          if (e.key === ' ') stopRecording();
        }}
        onContextMenu={(e) => e.preventDefault()} // long-press on phones would open a menu
      >
        {status === 'recording' ? 'Release to send' : 'Hold to talk'}
      </button>
      <p className="text-sm text-mist-600" aria-live="polite">
        {hints[status]}
      </p>
    </div>
  );
}
