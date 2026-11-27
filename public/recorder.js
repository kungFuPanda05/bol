const audioFormat = { channelCount: 1, echoCancellation: true, noiseSuppression: true };
const recordingErrors = {
  NotAllowedError: 'Microphone access was denied. Allow it in your browser settings and try again.',
  NotFoundError: 'No microphone was found. Connect a microphone and try again.',
  NotReadableError: 'The microphone could not be opened. Check that it is available and try again.',
};

export function createRecording(mode, handlers) {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.AudioContext) {
    throw new Error('Recording needs microphone access in a current browser on localhost or HTTPS.');
  }

  const context = new AudioContext({ sampleRate: 16000 });
  if (context.sampleRate !== 16000 || !context.audioWorklet) {
    void context.close();
    throw new Error('This browser could not start 16 kHz audio capture. Try a current version of Chrome, Firefox, or Safari.');
  }

  let stream;
  let socket;
  let worklet;
  let ready = false;
  let ending = false;
  let closed = false;
  let flushTimer;

  function releaseAudio() {
    clearTimeout(flushTimer);
    worklet?.disconnect();
    stream?.getTracks().forEach((track) => track.stop());
    if (context.state !== 'closed') void context.close().catch(() => {});
  }

  function finish(result) {
    if (closed) return;
    closed = true;
    releaseAudio();
    socket?.close();
    handlers.end(result);
  }

  function sendStop() {
    if (closed) return;
    socket.send('stop');
    releaseAudio();
  }

  function handleFrame({ data }) {
    if (closed || socket.readyState !== WebSocket.OPEN) return;
    if (data.flushed) {
      sendStop();
      return;
    }
    if (socket.bufferedAmount > 256_000) {
      finish({ error: 'The connection was too slow to stream audio. Your draft is still available.' });
      return;
    }

    const samples = new Int16Array(data.bytes);
    let squares = 0;
    for (const value of samples) squares += value * value;
    handlers.level(Math.min(1, Math.sqrt(squares / samples.length) / 3200));
    socket.send(data.bytes);
  }

  async function openMicrophone(maxSeconds) {
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: audioFormat });
      if (closed) {
        input.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = input;
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (!ending) finish({ error: 'The microphone disconnected. Your draft is still available.' });
      });
      const source = context.createMediaStreamSource(stream);
      worklet = new AudioWorkletNode(context, 'pcm-capture');
      worklet.port.onmessage = handleFrame;
      worklet.addEventListener('processorerror', () => finish({ error: 'Audio capture failed. Please try again.' }));
      source.connect(worklet).connect(context.destination);
      ready = true;
      handlers.ready(maxSeconds);
    } catch (error) {
      finish({ error: recordingErrors[error.name] || 'Microphone setup failed. Please try again.' });
    }
  }

  function connect() {
    if (closed) return;
    const created = new URL('/ws/transcribe', location.href);
    created.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    created.searchParams.set('mode', mode);
    socket = new WebSocket(created);
    socket.addEventListener('message', ({ data }) => {
      if (closed) return;
      const message = JSON.parse(data);
      switch (message.type) {
        case 'ready':
          void openMicrophone(message.maxSeconds);
          break;
        case 'update':
          handlers.update(message.stable, message.partial);
          break;
        case 'done':
        case 'error':
          finish({ text: message.text, limit: message.limit, error: message.message });
          break;
      }
    });
    socket.addEventListener('close', () => finish({ error: 'The speech engine connection closed. Your draft is still available.' }));
    socket.addEventListener('error', () => finish({ error: 'Could not connect to the speech engine. Please try again.' }));
  }

  Promise.all([context.resume(), context.audioWorklet.addModule('/audio-worklet.js')])
    .then(connect)
    .catch(() => finish({ error: 'Audio capture could not start. Please try again.' }));

  return {
    stop() {
      if (!ready) {
        finish({ canceled: true });
        return;
      }
      if (ending || closed) return;
      ending = true;
      handlers.finishing();
      worklet.port.postMessage('flush');
      flushTimer = setTimeout(sendStop, 700);
    },
    dispose() {
      finish({ canceled: true });
    },
  };
}
