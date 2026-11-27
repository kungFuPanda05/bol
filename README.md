# Bol

Bol is a speech-to-text dashboard for recording from a browser microphone. It shows a draft while you speak, then lets you edit, copy, read aloud, or save the transcript. The history supports search, viewing, editing, and deletion.

## Run locally

### macOS

With Node.js 22 or newer and Docker Desktop installed, double-click **Start Bol.command** in Finder. It prepares the local configuration, installs dependencies when needed, starts MySQL, and opens Bol in your browser. Leave its Terminal window open while you use the app. Press **Control+C** in that window to stop the app. Saved transcripts stay in MySQL.

### Terminal

Requires Node.js 22 or newer and MySQL 8.4 or newer. Docker Compose can start a local MySQL instance for the project.

```sh
cp -n .env.example .env
docker compose up -d --wait
npm ci
npm start
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000), allow microphone access, and select **Start recording**. Try speaking “Kal office mein meeting hai, please time par aa jaana.” The first use of a speech model downloads its weights into `.models/`. Later use runs from that cache.

For an existing MySQL server, create a database and a user with access to it, set the `DB_*` values in `.env`, and skip Docker Compose. The app creates the `transcripts` table on startup. Use `docker compose stop` to stop the bundled database and keep its data.

## Run with Docker

```sh
docker build -t bol .
docker run --rm -p 8080:8080 --env-file /path/to/bol-production.env bol
```

Set `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` for a MySQL 8.4 or newer server the container can reach. The image listens on port `8080`, defaults to secure cookies, and includes both speech models. The build downloads the models. Run the container behind HTTPS with WebSocket upgrades enabled, and use `/health` for health checks. For a local HTTP check on localhost, bind `127.0.0.1:8080:8080` and pass `-e SECURE_COOKIES=false`.

## How it works

- The browser captures 16 kHz mono PCM with an AudioWorklet and streams short frames to Node.js over a WebSocket.
- A Node.js worker runs Whisper on the host CPU using Transformers.js and ONNX Runtime. It re-decodes short speech windows as audio arrives, sends revised drafts, and finalizes a window at a pause, the window limit, or when recording stops.
- **Hindi + English** uses Oriserve's Hindi–English fine-tune and writes Hindi in Latin script. **English** and **Auto-detect language** use multilingual Whisper Base. Recognition quality and draft latency depend on the audio and host CPU.
- Express exposes transcript CRUD endpoints and MySQL stores the text. History is scoped to the browser's session cookie. Audio is held in memory during transcription. **Read aloud** uses the browser's speech synthesis voices.
- One recording can contain up to 60 seconds of audio. Two browsers can record concurrently.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/transcripts?q=&offset=0` | Search and list saved transcripts |
| POST | `/api/transcripts` | Save a transcript |
| GET | `/api/transcripts/:id` | Read one transcript |
| PUT | `/api/transcripts/:id` | Update title and text |
| DELETE | `/api/transcripts/:id` | Delete one transcript |
| GET | `/health` | Check app and database connectivity |

For cloud hosting outside Docker, run the Node process behind HTTPS on a host that supports WebSocket upgrades. Set `HOST=0.0.0.0`, `SECURE_COOKIES=true`, and the hosted database settings. A writable or prepopulated model cache saves a download after restarts.

For a TLS-enabled MySQL endpoint, set `DB_TLS=true`. Bol also reads Clever Cloud’s linked MySQL add-on settings when the corresponding `DB_*` values are unset.

## Speech models

- [Oriserve Whisper-Hindi2Hinglish-Swift](https://huggingface.co/Oriserve/Whisper-Hindi2Hinglish-Swift), using the [ONNX conversion](https://huggingface.co/di12355/whisper-hinglish-swift-onnx).
- [OpenAI Whisper Base](https://github.com/openai/whisper), using the [ONNX conversion](https://huggingface.co/onnx-community/whisper-base).
