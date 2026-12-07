require('./env'); // loads ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID from .env

// Talks to ElevenLabs over plain HTTPS using Node's built-in fetch.
// Every request sends the API key in the xi-api-key header.
const API_URL = 'https://api.elevenlabs.io/v1';

// Speech-to-text model. Scribe detects the language by itself, which matters because
// learners mix Spanish and English in the same sentence.
const STT_MODEL = 'scribe_v1';

// Text-to-speech model. The multilingual model pronounces Spanish and English correctly
// even when both appear in the same reply.
const TTS_MODEL = 'eleven_multilingual_v2';

// Used when ELEVENLABS_VOICE_ID isn't set: "George", one of ElevenLabs' default voices
const DEFAULT_VOICE_ID = 'JBFqnCBsd6RMkjVDRZzb';

function getApiKey() {
  if (!process.env.ELEVENLABS_API_KEY) {
    throw new Error('ELEVENLABS_API_KEY is not set');
  }
  return process.env.ELEVENLABS_API_KEY;
}

// If ElevenLabs answers with an error, turn it into a readable Error.
// The response body usually explains what went wrong (bad key, out of credits, ...).
async function checkResponse(res, what) {
  if (res.ok) return;
  const body = await res.text().catch(() => '');
  throw new Error(`ElevenLabs ${what} failed (${res.status}): ${body.slice(0, 300)}`);
}

// ----- Speech to text -----

// audio:    a Buffer with the recording (the browser will send webm/opus)
// mimeType: the audio's type, e.g. 'audio/webm'
// returns what was said, as a string
async function transcribe(audio, mimeType = 'audio/webm') {
  // The file is uploaded as multipart form data, the same way a browser uploads a file
  const form = new FormData();
  form.append('model_id', STT_MODEL);
  form.append('file', new Blob([audio], { type: mimeType }), 'recording');

  const res = await fetch(`${API_URL}/speech-to-text`, {
    method: 'POST',
    headers: { 'xi-api-key': getApiKey() }, // fetch sets the multipart Content-Type itself
    body: form,
  });
  await checkResponse(res, 'speech-to-text');

  const result = await res.json(); // { text, language_code, words: [...], ... }
  return result.text.trim();
}

// ----- Text to speech -----

// text: what the tutor should say
// returns the spoken audio as an mp3 Buffer
async function synthesize(text) {
  const voiceId = process.env.ELEVENLABS_VOICE_ID || DEFAULT_VOICE_ID;

  const res = await fetch(`${API_URL}/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: {
      'xi-api-key': getApiKey(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ text: text, model_id: TTS_MODEL }),
  });
  await checkResponse(res, 'text-to-speech');

  // The response body is the mp3 file itself, not JSON
  return Buffer.from(await res.arrayBuffer());
}

module.exports = { transcribe, synthesize };
