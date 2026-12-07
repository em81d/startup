// Checks that the ElevenLabs key works by doing a round trip:
// text -> speech (saved to an mp3 you can listen to) -> text again.
// Run from the project root: node service/scripts/voiceSmokeTest.js
// Each run uses a few ElevenLabs credits.
const fs = require('fs');
const path = require('path');
const { transcribe, synthesize } = require('../voice');

async function main() {
  const text = process.argv[2] || 'Hola, ¿cómo estás? Me llamo Ana y soy profesora.';

  console.log(`Synthesizing: "${text}"`);
  const audio = await synthesize(text);
  const outPath = path.join(__dirname, 'voiceSmokeTest.mp3');
  fs.writeFileSync(outPath, audio);
  console.log(`Saved ${audio.length} bytes to ${outPath}`);

  console.log('Transcribing it back...');
  const heard = await transcribe(audio, 'audio/mpeg');
  console.log(`Heard: "${heard}"`);
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1; // let Node exit on its own; process.exit() can crash on Windows while fetch is closing
});
