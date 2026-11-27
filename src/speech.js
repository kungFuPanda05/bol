import { Worker } from 'node:worker_threads';

export function createSpeechEngine() {
  let worker;
  let nextId = 0;
  const pending = new Map();

  function getWorker() {
    if (worker) return worker;
    worker = new Worker(new URL('./speech-worker.js', import.meta.url));
    const current = worker;
    current.on('message', ({ id, text, error }) => {
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      if (error) job.reject(new Error(error));
      else job.resolve(text);
    });
    current.on('error', (error) => console.error('Speech worker:', error.message));
    current.on('exit', () => {
      worker = undefined;
      for (const { reject } of pending.values()) reject(new Error('Speech worker exited.'));
      pending.clear();
    });
    return current;
  }

  return {
    request(mode, audio) {
      if (pending.size >= 6) return Promise.reject(new Error('Speech worker queue is full.'));
      const id = ++nextId;
      const pcm = audio && Uint8Array.from(audio).buffer;
      const current = getWorker();
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          current.postMessage({ id, mode, pcm }, pcm ? [pcm] : []);
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    close() {
      return worker?.terminate();
    },
  };
}
