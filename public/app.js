import { createRecording } from './recorder.js';

const byId = (id) => document.getElementById(id);
const recordButton = byId('record');
const modeInput = byId('mode');
const draft = byId('draft');
const saveButton = byId('save');
const clearButton = byId('clear');
const copyButton = byId('copy-button');
const speakButton = byId('speak-button');
const clock = byId('timer');
const wave = byId('wave');
const studioFeedback = byId('studio-feedback');
const viewSaved = byId('view-saved');
const views = { studio: byId('studio'), history: byId('history') };
const modeLabels = { hinglish: 'Hindi + English', english: 'English', auto: 'Auto-detect' };
const stateLabels = { idle: 'Ready', starting: 'Starting', recording: 'Listening', finishing: 'Finishing' };

let activeView;
let state = 'idle';
let recording;
let timer;
let savedText = '';
let draftMode;
let saving = false;
let utterance;

function feedback(element, message, error = false) {
  element.textContent = message;
  element.hidden = !message;
  element.toggleAttribute('data-error', error);
}

function syncDraft() {
  const text = draft.value.trim();
  const words = text ? text.split(/\s+/u).length : 0;
  byId('word-count').textContent = `${words} ${words === 1 ? 'word' : 'words'}`;
  draft.readOnly = state !== 'idle' || saving;
  modeInput.disabled = draft.readOnly;
  recordButton.disabled = state === 'finishing' || saving;
  clearButton.disabled = !text || draft.readOnly;
  copyButton.disabled = !text;
  speakButton.disabled = !text || state !== 'idle' || !('speechSynthesis' in window);
  saveButton.disabled = !text || draft.readOnly || text === savedText;
  saveButton.textContent = saving ? 'Saving…' : text && text === savedText ? 'Saved' : 'Save transcript';
  viewSaved.hidden = draft.readOnly || !text || text !== savedText;
}

function setState(next) {
  state = next;
  const status = byId('status');
  status.dataset.state = next;
  status.querySelector('b').textContent = stateLabels[next];
  const live = next === 'recording';
  wave.toggleAttribute('data-live', live);
  recordButton.toggleAttribute('data-live', live);
  recordButton.querySelector('use').setAttribute('href', live || next === 'starting' ? '#stop' : '#mic');
  recordButton.querySelector('span').textContent = {
    idle: 'Start recording', starting: 'Cancel', recording: 'Stop recording', finishing: 'Finishing…',
  }[next];
  syncDraft();
}

function stopPlayback() {
  if (!utterance) return;
  utterance = undefined;
  window.speechSynthesis.cancel();
  speakButton.setAttribute('aria-pressed', 'false');
  speakButton.setAttribute('aria-label', 'Read aloud');
  speakButton.title = 'Read aloud';
  speakButton.querySelector('use').setAttribute('href', '#speaker');
  speakButton.querySelector('span').textContent = 'Read aloud';
}

recordButton.addEventListener('click', () => {
  if (recording) {
    recording.stop();
    return;
  }
  stopPlayback();
  feedback(studioFeedback, '');
  clock.textContent = '00:00';
  const prefix = draft.value.trim();
  const mode = modeInput.value;
  const previousMode = draftMode;
  const updateDraft = (text) => {
    draft.value = [prefix, text].filter(Boolean).join(prefix ? '\n' : '').slice(0, draft.maxLength);
    draftMode = prefix && previousMode && previousMode !== mode ? 'auto' : mode;
    draft.scrollTop = draft.scrollHeight;
    syncDraft();
  };

  setState('starting');
  try {
    recording = createRecording(mode, {
      ready(limit) {
        setState('recording');
        const start = performance.now();
        timer = setInterval(() => {
          const seconds = Math.min(limit, Math.floor((performance.now() - start) / 1000));
          clock.textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
        }, 200);
      },
      level(value) {
        wave.style.setProperty('--level', value.toFixed(2));
      },
      update(stable, partial) {
        updateDraft([stable, partial].filter(Boolean).join(' '));
      },
      finishing() {
        clearInterval(timer);
        setState('finishing');
      },
      end({ text, limit, error, canceled }) {
        recording = undefined;
        clearInterval(timer);
        if (text !== undefined) updateDraft(text);
        setState('idle');
        if (error) feedback(studioFeedback, error, true);
        else if (limit) feedback(studioFeedback, text ? 'The 60-second recording limit was reached.' : 'The recording ended. No speech was detected.');
        else if (!text && !canceled) feedback(studioFeedback, 'No speech was detected. Try speaking closer to the microphone.');
      },
    });
  } catch (error) {
    setState('idle');
    feedback(studioFeedback, error.message, true);
  }
});

window.addEventListener('pagehide', () => {
  recording?.dispose();
  stopPlayback();
});

draft.addEventListener('input', () => {
  if (!draft.value.trim()) draftMode = undefined;
  else if (!draftMode) draftMode = modeInput.value;
  feedback(studioFeedback, '');
  syncDraft();
});

clearButton.addEventListener('click', () => {
  stopPlayback();
  draft.value = '';
  draftMode = undefined;
  savedText = '';
  clock.textContent = '00:00';
  feedback(studioFeedback, '');
  syncDraft();
  draft.focus();
});

copyButton.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(draft.value.trim());
    feedback(studioFeedback, 'Transcript copied.');
  } catch {
    feedback(studioFeedback, 'Could not copy automatically. Select the transcript to copy it.', true);
  }
});

speakButton.addEventListener('click', () => {
  if (utterance) {
    stopPlayback();
    return;
  }
  const text = draft.value.trim();
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = /[\u0900-\u097f]/u.test(text) ? 'hi-IN' : draftMode === 'hinglish' ? 'en-IN' : 'en';
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find((item) => item.localService && item.lang === speech.lang);
  if (voice) speech.voice = voice;
  utterance = speech;
  speakButton.setAttribute('aria-pressed', 'true');
  speakButton.setAttribute('aria-label', 'Stop playback');
  speakButton.title = 'Stop playback';
  speakButton.querySelector('use').setAttribute('href', '#stop');
  speakButton.querySelector('span').textContent = 'Stop playback';
  speech.onend = () => { if (utterance === speech) stopPlayback(); };
  speech.onerror = () => {
    if (utterance !== speech) return;
    stopPlayback();
    feedback(studioFeedback, 'Read aloud is unavailable with the current browser voice.', true);
  };
  window.speechSynthesis.speak(speech);
});

async function api(path = '', options = {}) {
  const response = await fetch('/api/transcripts' + path, options);
  if (response.status === 204) return null;
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not reach the server. Please try again.');
  return result;
}

function writeOptions(method, data) {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) };
}

saveButton.addEventListener('click', async () => {
  const body = draft.value.trim();
  saving = true;
  syncDraft();
  try {
    await api('', writeOptions('POST', { body, mode: draftMode ?? modeInput.value }));
    savedText = body;
    feedback(studioFeedback, 'Transcript saved to history.');
    if (activeView === 'history') void loadHistory(offset, previousOffsets);
  } catch (error) {
    feedback(studioFeedback, error.message, true);
  } finally {
    saving = false;
    syncDraft();
  }
});

const search = byId('search-input');
const list = byId('history-list');
const pagination = byId('pagination');
const previousButton = byId('previous');
const nextButton = byId('next');
const historyFeedback = byId('history-feedback');
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
let offset = 0;
let previousOffsets = [];
let historyRequest;
let searchTimer;
let editRequest;

viewSaved.addEventListener('click', () => {
  search.value = '';
  offset = 0;
  previousOffsets = [];
});

function listMessage(text) {
  const message = document.createElement('p');
  message.className = 'history-message';
  message.textContent = text;
  list.replaceChildren(message);
}

function renderHistory(items, querying) {
  if (!items.length) {
    if (querying) listMessage('No transcripts match your search.');
    else list.replaceChildren(byId('empty-history').content.cloneNode(true));
    return;
  }
  const rows = items.map((item) => {
    const row = byId('history-row').content.cloneNode(true);
    const title = row.querySelector('.row-title');
    title.textContent = item.title;
    title.dir = 'auto';
    title.addEventListener('click', () => void openEdit(item.id, title));
    row.querySelector('.row-text p').textContent = item.preview;
    row.querySelector('.mode-tag').textContent = modeLabels[item.mode];
    const date = new Date(item.created_at);
    const time = row.querySelector('time');
    time.dateTime = date.toISOString();
    time.textContent = dateFormat.format(date);
    time.title = date.toLocaleString();
    const edit = row.querySelector('.edit-row');
    edit.addEventListener('click', () => void openEdit(item.id, edit));
    row.querySelector('.delete-row').addEventListener('click', () => openDelete(item));
    return row;
  });
  list.replaceChildren(...rows);
}

async function loadHistory(page = 0, trail = []) {
  historyRequest?.abort();
  const request = new AbortController();
  historyRequest = request;
  const q = search.value.trim();
  list.setAttribute('aria-busy', 'true');
  try {
    const query = new URLSearchParams({ q, offset: page });
    const result = await api('?' + query, { signal: request.signal });
    if (request.signal.aborted) return;
    if (!result.items.length && trail.length) return void loadHistory(trail.at(-1), trail.slice(0, -1));

    offset = page;
    previousOffsets = trail;
    renderHistory(result.items, q);
    pagination.hidden = !trail.length && result.nextOffset === null;
    previousButton.disabled = !trail.length;
    nextButton.disabled = result.nextOffset === null;
    nextButton.dataset.offset = result.nextOffset ?? '';
  } catch (error) {
    if (request.signal.aborted) return;
    listMessage(error.message);
    pagination.hidden = true;
  } finally {
    if (historyRequest === request) list.setAttribute('aria-busy', 'false');
  }
}

search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  historyRequest?.abort();
  offset = 0;
  previousOffsets = [];
  pagination.hidden = true;
  searchTimer = setTimeout(() => void loadHistory(), 180);
});
previousButton.addEventListener('click', () => void loadHistory(previousOffsets.at(-1), previousOffsets.slice(0, -1)));
nextButton.addEventListener('click', () => void loadHistory(Number(nextButton.dataset.offset), [...previousOffsets, offset]));

const editDialog = byId('edit-dialog');
const deleteDialog = byId('delete-dialog');
const titleInput = byId('edit-title');
const bodyInput = byId('edit-body');
let editItem;
let deleteItem;

async function openEdit(id, trigger) {
  if (trigger.disabled || editDialog.hasAttribute('data-busy')) return;
  editRequest?.abort();
  const request = new AbortController();
  editRequest = request;
  trigger.disabled = true;
  feedback(historyFeedback, '');
  try {
    const item = await api('/' + id, { signal: request.signal });
    if (request.signal.aborted || !trigger.isConnected || deleteDialog.open) return;
    editItem = item;
    titleInput.value = item.title;
    bodyInput.value = item.body;
    feedback(byId('edit-feedback'), '');
    if (!editDialog.open) editDialog.showModal();
  } catch (error) {
    if (!request.signal.aborted) feedback(historyFeedback, error.message, true);
  } finally {
    if (editRequest === request) editRequest = undefined;
    trigger.disabled = false;
  }
}

function openDelete(item) {
  if (deleteDialog.hasAttribute('data-busy')) return;
  editRequest?.abort();
  deleteItem = item;
  byId('delete-message').textContent = `“${item.title}” will be permanently removed from your history.`;
  feedback(byId('delete-feedback'), '');
  deleteDialog.showModal();
}

for (const dialog of [editDialog, deleteDialog]) {
  dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => dialog.close()));
  dialog.addEventListener('cancel', (event) => {
    if (dialog.hasAttribute('data-busy')) event.preventDefault();
  });
}

async function submitDialog(event, dialog, output, action, message) {
  event.preventDefault();
  if (dialog.hasAttribute('data-busy')) return;
  dialog.setAttribute('data-busy', '');
  const buttons = dialog.querySelectorAll('button');
  buttons.forEach((button) => { button.disabled = true; });
  feedback(output, '');
  try {
    await action();
    dialog.close();
    feedback(historyFeedback, message);
    if (activeView === 'history') void loadHistory(offset, previousOffsets);
  } catch (error) {
    feedback(dialog.open ? output : historyFeedback, error.message, true);
  } finally {
    dialog.removeAttribute('data-busy');
    buttons.forEach((button) => { button.disabled = false; });
  }
}

byId('edit-form').addEventListener('submit', (event) => {
  const { id, mode } = editItem;
  void submitDialog(event, editDialog, byId('edit-feedback'),
    () => api('/' + id, writeOptions('PUT', { title: titleInput.value, body: bodyInput.value, mode })),
    'Transcript updated.');
});
byId('delete-form').addEventListener('submit', (event) => {
  void submitDialog(event, deleteDialog, byId('delete-feedback'),
    () => api('/' + deleteItem.id, { method: 'DELETE' }),
    'Transcript deleted.');
});

function showView() {
  const next = location.hash === '#history' ? 'history' : 'studio';
  const previous = activeView;
  if (next === previous) return;
  activeView = next;

  if (previous === 'studio') {
    recording?.stop();
    stopPlayback();
  } else if (previous === 'history') {
    clearTimeout(searchTimer);
    historyRequest?.abort();
    editRequest?.abort();
    editDialog.close();
    deleteDialog.close();
  }

  for (const [name, view] of Object.entries(views)) view.hidden = name !== next;
  const label = next === 'history' ? 'History' : 'Studio';
  document.title = `${label} · Bol`;
  document.querySelectorAll('nav a').forEach((link) => {
    if (link.hash === `#${next}`) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  if (next === 'history') void loadHistory(offset, previousOffsets);
  if (previous) {
    const heading = byId(`${next}-title`);
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}

window.addEventListener('hashchange', showView);
showView();
syncDraft();
