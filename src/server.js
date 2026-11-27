import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { historyRouter, modes, openDatabase } from './db.js';
import { attachLiveAudio } from './live.js';
import { createSpeechEngine } from './speech.js';

const publicDir = fileURLToPath(new URL('../public', import.meta.url));
const cookieName = 'bol_session';

function readOwner(cookies = '') {
  const match = cookies.match(/(?:^|;\s*)bol_session=([a-f0-9]{32})(?:;|$)/);
  return match?.[1];
}

function sameOrigin(headers, required = false) {
  if (!headers.origin) return !required;
  try {
    const origin = new URL(headers.origin);
    return ['http:', 'https:'].includes(origin.protocol) && origin.host === headers.host;
  } catch {
    return false;
  }
}

const pool = await openDatabase();
const app = express();
const engine = createSpeechEngine();
const server = createServer(app);
const sockets = attachLiveAudio(server, engine, { readOwner, sameOrigin, modes });

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'microphone=(self)',
    'X-Frame-Options': 'DENY',
  });
  next();
});

app.get('/', (req, res) => {
  if (!readOwner(req.headers.cookie)) {
    res.cookie(cookieName, randomBytes(16).toString('hex'), {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.SECURE_COOKIES === 'true' || req.secure,
      maxAge: 365 * 24 * 60 * 60 * 1000,
    });
  }
  res.set('Cache-Control', 'no-store');
  res.sendFile('index.html', { root: publicDir });
});

app.use('/api/transcripts', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  req.owner = readOwner(req.headers.cookie);
  if (!req.owner || !sameOrigin(req.headers)) {
    return res.status(403).json({ error: 'Open the dashboard first to use transcript history.' });
  }
  next();
}, express.json({ limit: '96kb' }), historyRouter(express.Router(), pool));

app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.set('Cache-Control', 'no-store').json({ service: 'bol', status: 'ok' });
});

app.use(express.static(publicDir, { index: false }));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint not found.' }));

app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large.' });
  if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request needs valid JSON.' });
  console.error('Request error:', error.message);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8000);
server.listen(port, host, () => console.log(`Bol is running at http://${host}:${port}`));

function shutdown() {
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  server.close(async () => {
    await engine.close();
    await pool.end();
  });
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
