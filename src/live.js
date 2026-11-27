import { WebSocketServer, WebSocket } from 'ws';

const bytesPerSecond = 32_000;
const maxBytes = bytesPerSecond * 60;
const quietLimit = bytesPerSecond * 0.8;
const maxWindow = bytesPerSecond * 12;
const partialInterval = bytesPerSecond * 1.1;
const minimumAudio = bytesPerSecond * 0.3;
const keepSilence = bytesPerSecond * 0.25;

function hasSignal(frame) {
  let squares = 0;
  for (let i = 0; i < frame.length; i += 2) {
    squares += frame.readInt16LE(i) ** 2;
  }
  return squares / (frame.length / 2) > 120 ** 2;
}

function startWindow(start) {
  return { start, lastVoice: start, voicedBytes: 0, decodedEnd: start, text: '' };
}

function transcribeSocket(socket, engine, mode) {
  const pcm = Buffer.alloc(maxBytes);
  const complete = [];
  const confirmed = [];
  let written = 0;
  let current = startWindow(0);
  let ready = false;
  let processing = false;
  let ending = false;
  let atLimit = false;
  let closed = false;
  let lastUpdate;
  let timer;
  let sessionTimer;

  function send(payload) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    clearTimeout(sessionTimer);
    socket.close();
  }

  function fail(message) {
    send({ type: 'error', message });
    close();
  }

  function timeout(ms, message) {
    clearTimeout(timer);
    timer = setTimeout(() => fail(message), ms);
  }

  function sealWindow() {
    if (current.voicedBytes >= minimumAudio / 2 && written - current.start >= minimumAudio) {
      current.end = Math.min(written, current.lastVoice + keepSilence);
      complete.push(current);
    }
    current = startWindow(written);
  }

  function stop() {
    ending = true;
    clearTimeout(sessionTimer);
    sealWindow();
    timeout(45_000, 'Finishing the transcript took too long.');
  }

  async function update() {
    if (closed || processing) return;
    const final = complete.length > 0;
    const window = complete[0] ?? current;
    const end = final ? window.end : Math.min(written, window.lastVoice + keepSilence);

    if (!final && ending) {
      send({ type: 'done', text: confirmed.join(' '), limit: atLimit });
      close();
      return;
    }
    if (!final && (window.voicedBytes < minimumAudio / 2 || end - window.decodedEnd < partialInterval)) return;

    processing = true;
    try {
      if (window.decodedEnd !== end) {
        window.text = await engine.request(mode, pcm.subarray(window.start, end));
        window.decodedEnd = end;
      }
      if (closed) return;

      if (final) {
        complete.shift();
        if (window.text) confirmed.push(window.text);
      }
      const stable = confirmed.join(' ');
      const partial = final ? '' : window.text;
      const key = JSON.stringify([stable, partial]);
      if (key !== lastUpdate && (stable || partial || lastUpdate)) {
        lastUpdate = key;
        send({ type: 'update', stable, partial });
      }
    } catch (error) {
      if (!closed) {
        console.error('Transcription:', error.message);
        fail('The speech engine could not transcribe this recording. Please try again.');
      }
    } finally {
      processing = false;
      if (!closed) void update();
    }
  }

  socket.on('message', (data, binary) => {
    if (closed || ending) return;
    if (!ready) return fail('Wait for the speech engine to be ready.');
    if (!binary) {
      if (data.toString() !== 'stop') return fail('Unexpected recording command.');
      stop();
      void update();
      return;
    }
    if (!data.length || data.length > 3200 || data.length % 2) return fail('Invalid audio frame.');

    if (!written) {
      sessionTimer = setTimeout(() => {
        atLimit = true;
        stop();
        void update();
      }, 65_000);
    }
    const frame = data.subarray(0, maxBytes - written);
    frame.copy(pcm, written);
    written += frame.length;
    if (hasSignal(frame)) {
      current.lastVoice = written;
      current.voicedBytes += frame.length;
    } else if (!current.voicedBytes) {
      current = startWindow(Math.max(current.start, written - keepSilence));
    }

    if (written === maxBytes) {
      atLimit = true;
      stop();
    } else {
      if (written - current.start >= maxWindow || (current.voicedBytes && written - current.lastVoice >= quietLimit)) {
        sealWindow();
      }
      timeout(15_000, 'The microphone stopped sending audio.');
    }
    void update();
  });

  function cleanup() {
    closed = true;
    clearTimeout(timer);
    clearTimeout(sessionTimer);
  }
  socket.once('close', cleanup);
  socket.on('error', cleanup);

  timeout(150_000, 'The speech model took too long to load.');
  engine.request(mode).then(() => {
    if (closed) return;
    ready = true;
    timeout(90_000, 'The microphone did not send audio.');
    send({ type: 'ready', maxSeconds: maxBytes / bytesPerSecond });
  }).catch((error) => {
    if (closed) return;
    console.error('Loading speech model:', error.message);
    fail('The speech model could not load. Check the server connection and try again.');
  });
}

export function attachLiveAudio(server, engine, { readOwner, sameOrigin, modes }) {
  const sessions = new WebSocketServer({ noServer: true, maxPayload: 3200, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    const [path, query] = req.url.split('?', 2);
    const mode = new URLSearchParams(query).get('mode');
    if (path !== '/ws/transcribe' || !modes.includes(mode)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    if (!readOwner(req.headers.cookie) || !sameOrigin(req.headers, true)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sessions.handleUpgrade(req, socket, head, (client) => {
      const openClients = [...sessions.clients].filter((connection) => connection.readyState === WebSocket.OPEN);
      if (openClients.length > 2) {
        client.on('error', () => {});
        client.send(JSON.stringify({ type: 'error', message: 'The speech engine is busy. Try again in a moment.' }));
        client.close(1013);
        return;
      }
      transcribeSocket(client, engine, mode);
    });
  });

  return sessions;
}
