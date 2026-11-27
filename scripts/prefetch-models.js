import { createSpeechEngine } from '../src/speech.js';

const engine = createSpeechEngine();
try {
  await engine.request('hinglish');
  console.log('Hinglish speech model is ready.');
  await engine.request('auto');
  console.log('Multilingual speech model is ready.');
} finally {
  await engine.close();
}
