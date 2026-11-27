import mysql from 'mysql2/promise';

export const modes = ['hinglish', 'english', 'auto'];
export const pageSize = 12;

export async function openDatabase() {
  const pool = mysql.createPool({
    host: process.env.DB_HOST || process.env.MYSQL_ADDON_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || process.env.MYSQL_ADDON_PORT || 3307),
    database: process.env.DB_NAME || process.env.MYSQL_ADDON_DB || 'bol',
    user: process.env.DB_USER || process.env.MYSQL_ADDON_USER || 'bol',
    password: process.env.DB_PASSWORD || process.env.MYSQL_ADDON_PASSWORD || 'bol_local_dev',
    ssl: process.env.DB_TLS === 'true' ? { rejectUnauthorized: true, verifyIdentity: true } : undefined,
    charset: 'utf8mb4',
    timezone: 'Z',
    connectionLimit: 5,
    connectTimeout: 5000,
  });
  pool.on('connection', (connection) => {
    connection.query("SET time_zone = '+00:00'");
  });

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS transcripts (
        id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        owner CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        title VARCHAR(100) NOT NULL,
        body TEXT NOT NULL,
        mode ENUM('hinglish', 'english', 'auto') NOT NULL,
        created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
          ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX by_owner_date (owner, created_at DESC, id DESC)
      ) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci
    `);
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}

export function historyRouter(router, pool) {
  async function find(owner, id) {
    const [rows] = await pool.execute(
      'SELECT id, title, body, mode, created_at, updated_at FROM transcripts WHERE owner = ? AND id = ?',
      [owner, id],
    );
    return rows[0];
  }

  router.param('id', (req, res, next, value) => {
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 4294967295) {
      return res.status(404).json({ error: 'Transcript not found.' });
    }
    req.transcriptId = Number(value);
    next();
  });

  router.get('/', async (req, res) => {
    const search = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const offset = Number(req.query.offset ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) {
      return res.status(400).json({ error: 'Invalid history page.' });
    }
    const [rows] = await pool.execute(
      `SELECT id, title, LEFT(body, 160) AS preview, mode, created_at
       FROM transcripts
       WHERE owner = ? AND (? = '' OR INSTR(title, ?) > 0 OR INSTR(body, ?) > 0)
       ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      [req.owner, search, search, search, pageSize + 1, offset],
    );
    res.json({ items: rows.slice(0, pageSize), nextOffset: rows.length > pageSize ? offset + pageSize : null });
  });

  function validate(req, res, next) {
    const { title, body, mode } = req.body ?? {};
    if (typeof body !== 'string' || !body.trim() || body.length > 12_000) {
      return res.status(400).json({ error: 'Enter between 1 and 12,000 characters of transcript text.' });
    }
    if (title !== undefined && (typeof title !== 'string' || !title.trim() || title.length > 100)) {
      return res.status(400).json({ error: 'Enter a title between 1 and 100 characters.' });
    }
    if (!modes.includes(mode)) {
      return res.status(400).json({ error: 'Choose a valid speech mode.' });
    }
    const firstWords = body.trim().split(/\s+/u).slice(0, 7).join(' ');
    const letters = Array.from(firstWords);
    req.transcript = {
      title: title?.trim() ?? (letters.length > 64 ? letters.slice(0, 63).join('') + '…' : firstWords),
      body: body.trim(),
      mode,
    };
    next();
  }

  router.post('/', validate, async (req, res) => {
    const { title, body, mode } = req.transcript;
    const [result] = await pool.execute(
      'INSERT INTO transcripts (owner, title, body, mode) VALUES (?, ?, ?, ?)',
      [req.owner, title, body, mode],
    );
    const transcript = await find(req.owner, result.insertId);
    res.status(201).location(`/api/transcripts/${result.insertId}`).json(transcript);
  });

  router.get('/:id', async (req, res) => {
    const transcript = await find(req.owner, req.transcriptId);
    if (!transcript) return res.status(404).json({ error: 'Transcript not found.' });
    res.json(transcript);
  });

  router.put('/:id', validate, async (req, res) => {
    const { title, body, mode } = req.transcript;
    const [result] = await pool.execute(
      'UPDATE transcripts SET title = ?, body = ?, mode = ? WHERE owner = ? AND id = ?',
      [title, body, mode, req.owner, req.transcriptId],
    );
    if (!result.affectedRows) return res.status(404).json({ error: 'Transcript not found.' });
    const transcript = await find(req.owner, req.transcriptId);
    if (!transcript) return res.status(404).json({ error: 'Transcript not found.' });
    res.json(transcript);
  });

  router.delete('/:id', async (req, res) => {
    const [result] = await pool.execute('DELETE FROM transcripts WHERE owner = ? AND id = ?', [req.owner, req.transcriptId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'Transcript not found.' });
    res.sendStatus(204);
  });

  return router;
}
