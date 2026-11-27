import { fileURLToPath } from 'node:url';
import { parentPort } from 'node:worker_threads';
import { env, pipeline, Tensor } from '@huggingface/transformers';

env.cacheDir = fileURLToPath(new URL('../.models/', import.meta.url));

const checkpoints = {
  hinglish: {
    id: 'di12355/whisper-hinglish-swift-onnx',
    revision: '6118804d83d1b63f01f57654f1d9809174e7d7fe',
    dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' },
  },
  multilingual: {
    id: 'onnx-community/whisper-base',
    revision: '27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c',
    dtype: 'q8',
  },
};

const models = new Map();

async function load(mode) {
  const key = mode === 'hinglish' ? 'hinglish' : 'multilingual';
  if (!models.has(key)) {
    const { id, revision, dtype } = checkpoints[key];
    const model = await pipeline('automatic-speech-recognition', id, {
      device: 'cpu',
      revision,
      dtype,
      session_options: { intraOpNumThreads: 3, interOpNumThreads: 1 },
    });
    models.set(key, model);
  }
  return models.get(key);
}

async function detectLanguage(transcriber, samples) {
  const { model, processor } = transcriber;
  const { decoder_start_token_id, lang_to_id } = model.generation_config;
  const { input_features } = await processor(samples);
  const decoder_input_ids = new Tensor('int64', [BigInt(decoder_start_token_id)], [1, 1]);
  const { logits } = await model({ input_features, decoder_input_ids });

  // Whisper predicts a language token immediately after the transcript start token.
  let language = 'en';
  let best = -Infinity;
  for (const [token, id] of Object.entries(lang_to_id)) {
    if (logits.data[id] <= best) continue;
    best = logits.data[id];
    language = token.slice(2, -2);
  }
  return language;
}

async function recognize({ mode, pcm }) {
  const model = await load(mode);
  if (!pcm) return null;

  const view = new DataView(pcm);
  const samples = new Float32Array(pcm.byteLength / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 32768;

  const language = mode === 'auto' ? await detectLanguage(model, samples) : 'en';
  const result = await model(samples, {
    task: 'transcribe',
    language,
    max_new_tokens: 96,
  });
  return result.text.trim();
}

let queue = Promise.resolve();
parentPort.on('message', (request) => {
  queue = queue.then(async () => {
    try {
      const text = await recognize(request);
      parentPort.postMessage({ id: request.id, text });
    } catch (error) {
      parentPort.postMessage({ id: request.id, error: error.message });
    }
  });
});
