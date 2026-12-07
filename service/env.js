const path = require('path');

// Load API keys (OPENAI_API_KEY, ELEVENLABS_API_KEY, ...) from a .env file if there is one.
// Locally it lives in the project root. On the production server, put it in
// ~/services/.env (one folder above the deployed code), because the deploy
// script deletes and recreates services/<service> on every deploy.
// Any module that needs a key just does require('./env') first.
for (const envPath of [path.join(__dirname, '.env'), path.join(__dirname, '..', '.env')]) {
  try {
    process.loadEnvFile(envPath);
    break;
  } catch {
    // no .env file at this path, try the next one
  }
}
