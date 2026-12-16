/* SoundBoard — PWA de botões de som (busca por tags, lista virtual, offline) */

const DATA_URL = './data/sounds.json';
const LS_HIDDEN = 'soundboard.hidden-defaults.v1';
const DB_NAME = 'soundboard';
const DB_VERSION = 1;
const STORE = 'sounds';
const OVERSCAN = 3;
const MAX_CUSTOM_BYTES = 25 * 1024 * 1024;

const SUGGESTED_TAGS = ['grito', 'risada', 'meme', 'whatsapp', 'susto', 'estourado', 'trend', 'aura', 'gemi', 'futebol', 'pix', 'phonk'];
const PALETTE = ['#FF4D6D', '#8B7BFF', '#22C55E', '#F59E0B', '#06B6D4', '#EC4899', '#EF4444', '#3B82F6', '#A855F7', '#14B8A6', '#F97316', '#84CC16'];
const STOPWORDS = new Set(['a', 'o', 'e', 'de', 'do', 'da', 'em', 'no', 'na', 'que', 'um', 'uma', 'com', 'por', 'para', 'se', 'ao', 'aos', 'das', 'dos', 'nos', 'nas', 'the', 'of']);

const els = {
  listWrap: document.getElementById('listWrap'),
  listSpacer: document.getElementById('listSpacer'),
  listContent: document.getElementById('listContent'),
  empty: document.getElementById('empty'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptySub: document.getElementById('emptySub'),
  emptyTags: document.getElementById('emptyTags'),
  emptyIcon: document.querySelector('.empty-icon'),
  search: document.getElementById('search'),
  clearSearch: document.getElementById('clearSearch'),
  tagSuggestions: document.getElementById('tagSuggestions'),
  count: document.getElementById('count'),
  nowPlaying: document.getElementById('nowPlaying'),
  restoreBtn: document.getElementById('restoreBtn'),
  addBtn: document.getElementById('addBtn'),
  installBtn: document.getElementById('installBtn'),
  toast: document.getElementById('toast'),
  toastText: document.getElementById('toastText'),
  toastAction: document.getElementById('toastAction'),
  addDialog: document.getElementById('addDialog'),
  addForm: document.getElementById('addForm'),
  addTitle: document.getElementById('addTitle'),
  addTags: document.getElementById('addTags'),
  addFile: document.getElementById('addFile'),
  addError: document.getElementById('addError'),
  addCancel: document.getElementById('addCancel'),
  addSubmit: document.getElementById('addSubmit'),
  player: document.getElementById('player'),
};

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
const audio = els.player;

let builtinCatalog = [];
let customRecords = [];
let items = [];
let filtered = [];
let hidden = loadHidden();

let cols = 3;
let rowH = 164;
let lastStart = -1;
let lastEnd = -1;
let dirty = true;
let rafPending = false;

let activeId = null;       // som tocando (ou carregando para tocar)
let playToken = 0;
let toastTimer = 0;
let deferredPrompt = null;

const shareCache = new Map();
const customUrls = new Map();
const builtinBlobCache = new Map();
const builtinUrlCache = new Map();

/* ---------------- utilidades ---------------- */

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function titleToTags(title) {
  return normalize(title)
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function escId(value) {
  return (window.CSS && CSS.escape) ? CSS.escape(String(value)) : String(value).replace(/["\\]/g, '\\$&');
}

function validColor(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color) ? color : null;
}

function paletteColor(seed) {
  let hash = 0;
  for (const ch of String(seed)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

function iconColorFor(hex) {
  try {
    let h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    return L > 0.55 ? '#14161c' : '#ffffff';
  } catch {
    return '#ffffff';
  }
}

function uid() {
  if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

/* ---------------- persistência ---------------- */

function loadHidden() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_HIDDEN) || '[]');
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function persistHidden() {
  try {
    localStorage.setItem(LS_HIDDEN, JSON.stringify([...hidden]));
  } catch {
    /* localStorage indisponível: mantém só em memória */
  }
}

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB indisponível')); return; }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function idbAll() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).getAll();
    req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(record) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

async function idbDelete(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/* ---------------- catálogo / busca por tags ---------------- */

function rebuildItems() {
  const list = [];
  for (const s of builtinCatalog) {
    if (hidden.has(s.id)) continue;
    list.push({ ...s, builtin: true });
  }
  for (const c of customRecords) {
    list.push({ ...c, builtin: false });
  }
  list.sort((a, b) => collator.compare(a.title || '', b.title || '') || String(a.id).localeCompare(String(b.id)));
  for (const it of list) {
    it.tags = Array.isArray(it.tags) ? it.tags : [];
    it._tagsNorm = it.tags.map(normalize).filter(Boolean);
    it._search = it._tagsNorm.join(' ');
    it.color = validColor(it.color) || paletteColor(it.title || it.id);
  }
  items = list;
  renderTagSuggestions();
}

function computeFiltered() {
  const query = normalize(els.search.value);
  const tokens = query ? query.split(/\s+/).filter(Boolean) : [];
  filtered = tokens.length
    ? items.filter((it) => tokens.every((t) => it._search.includes(t)))
    : items.slice();
}

function applyFilter({ resetScroll = true } = {}) {
  computeFiltered();
  if (resetScroll) els.listWrap.scrollTop = 0;
  dirty = true;
  lastStart = -1;
  lastEnd = -1;
  renderVirtual(true);
  updateStatus();
  updateEmptyState();
  updateChipsState();
}

function updateStatus() {
  const raw = els.search.value.trim();
  const n = filtered.length;
  els.count.textContent = raw
    ? `${n} ${n === 1 ? 'som' : 'sons'} com a tag “${raw}”`
    : `${n} ${n === 1 ? 'som' : 'sons'}`;
  els.restoreBtn.hidden = hidden.size === 0;
  updateNowPlaying();
}

function updateNowPlaying() {
  const item = activeId ? items.find((i) => i.id === activeId) : null;
  els.nowPlaying.textContent = item ? `▶ Tocando: ${item.title}` : '';
}

function updateEmptyState() {
  const empty = filtered.length === 0;
  els.empty.hidden = !empty;
  if (!empty) return;

  const raw = els.search.value.trim();
  if (raw) {
    els.emptyIcon.textContent = '🔎';
    els.emptyTitle.textContent = 'Nenhum som com essas tags';
    els.emptySub.textContent = 'Tente outra tag ou toque em uma sugestão:';
    renderEmptyTags();
  } else {
    els.emptyIcon.textContent = '🎵';
    els.emptyTitle.textContent = 'Seu soundboard está vazio';
    els.emptySub.textContent = 'Toque em “Adicionar” para criar um botão ou restaure os sons padrão.';
    els.emptyTags.innerHTML = '';
  }
}

function availableSuggestions() {
  return SUGGESTED_TAGS.filter((tag) => items.some((it) => it._tagsNorm.includes(normalize(tag))));
}

function chipHtml(tag, pressed = false) {
  return `<button class="chip" type="button" data-tag="${esc(tag)}" aria-pressed="${pressed}">#${esc(tag)}</button>`;
}

function renderTagSuggestions() {
  const suggestions = availableSuggestions();
  els.tagSuggestions.innerHTML = suggestions.map((t) => chipHtml(t)).join('');
  els.tagSuggestions.hidden = suggestions.length === 0;
}

function renderEmptyTags() {
  els.emptyTags.innerHTML = availableSuggestions().map((t) => chipHtml(t)).join('');
}

function updateChipsState() {
  const query = normalize(els.search.value);
  document.querySelectorAll('.chip[data-tag]').forEach((chip) => {
    chip.setAttribute('aria-pressed', String(normalize(chip.dataset.tag) === query && query !== ''));
  });
}

function syncClearButton() {
  els.clearSearch.hidden = els.search.value === '';
}

function setSearchValue(value) {
  els.search.value = value;
  syncClearButton();
  applyFilter({ resetScroll: true });
}

/* ---------------- lista virtual ---------------- */

function setupMetrics() {
  const rootStyle = getComputedStyle(document.documentElement);
  rowH = parseFloat(rootStyle.getPropertyValue('--row-h')) || 164;
  const wide = window.matchMedia('(min-width: 600px)').matches;
  const padX = wide ? 28 : 20;
  const gap = 6;
  const minItem = 100;
  const width = els.listWrap.clientWidth || document.documentElement.clientWidth;
  const usable = Math.max(0, width - padX);
  cols = Math.max(2, Math.min(8, Math.floor((usable + gap) / (minItem + gap))));
}

function cardHtml(it) {
  const active = activeId === it.id;
  const title = esc(it.title);
  const tagsLine = esc(it.tags.slice(0, 6).join(' · '));
  const tagsTitle = esc(it.tags.join(', '));
  const color = validColor(it.color) || '#FF4D6D';
  return (
    `<div class="sound${active ? ' playing' : ''}" data-sound-id="${esc(it.id)}">` +
      `<button class="sound-btn" type="button" data-action="play" data-id="${esc(it.id)}" ` +
        `aria-pressed="${active}" aria-label="${active ? 'Parar' : 'Tocar'} ${esc(it.title)}" ` +
        `style="--c:${color};--ic:${iconColorFor(color)}">` +
        `<span class="sound-icon" aria-hidden="true"></span>` +
      `</button>` +
      `<div class="sound-title" title="${tagsTitle}">${title}</div>` +
      `<div class="sound-tags" title="${tagsTitle}">${tagsLine}</div>` +
      `<div class="sound-actions">` +
        `<button class="icon-btn" type="button" data-action="share" data-id="${esc(it.id)}" title="Compartilhar áudio" aria-label="Compartilhar ${title}">` +
          `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z"/></svg>` +
        `</button>` +
        `<button class="icon-btn danger" type="button" data-action="delete" data-id="${esc(it.id)}" title="Remover botão" aria-label="Remover ${title}">` +
          `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h12l-1 12H7L6 9Zm4 2v8h1v-8h-1Zm3 0v8h1v-8h-1Z"/></svg>` +
        `</button>` +
      `</div>` +
    `</div>`
  );
}

function renderVirtual(force = false) {
  const total = filtered.length;
  if (!total) {
    els.listSpacer.style.height = '0px';
    els.listContent.innerHTML = '';
    lastStart = -1;
    lastEnd = -1;
    dirty = false;
    return;
  }

  const rowCount = Math.ceil(total / cols);
  els.listSpacer.style.height = `${rowCount * rowH}px`;
  els.listContent.style.setProperty('--cols', cols);

  const scrollTop = els.listWrap.scrollTop;
  const viewH = els.listWrap.clientHeight;
  let startRow = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN);
  startRow = Math.min(startRow, Math.max(0, rowCount - 1));
  const endRow = Math.min(rowCount, Math.ceil((scrollTop + viewH) / rowH) + OVERSCAN);

  if (!force && !dirty && startRow === lastStart && endRow === lastEnd) return;
  lastStart = startRow;
  lastEnd = endRow;
  dirty = false;

  els.listContent.style.transform = `translateY(${startRow * rowH}px)`;
  let html = '';
  for (let r = startRow; r < endRow; r++) {
    html += '<div class="row">';
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx >= total) break;
      html += cardHtml(filtered[idx]);
    }
    html += '</div>';
  }
  els.listContent.innerHTML = html;
}

function updateCardState(id) {
  const active = activeId === id;
  const cards = els.listContent.querySelectorAll(`.sound[data-sound-id="${escId(id)}"]`);
  cards.forEach((card) => {
    card.classList.toggle('playing', active);
    const btn = card.querySelector('.sound-btn');
    if (btn) {
      btn.setAttribute('aria-pressed', String(active));
      const title = card.querySelector('.sound-title')?.textContent || '';
      btn.setAttribute('aria-label', `${active ? 'Parar' : 'Tocar'} ${title}`);
    }
  });
}

function flashCard(id) {
  const card = els.listContent.querySelector(`.sound[data-sound-id="${escId(id)}"]`);
  if (!card) return;
  card.classList.add('flash');
  setTimeout(() => card.classList.remove('flash'), 1500);
}

/* ---------------- áudio ---------------- */

function setActive(id) {
  if (activeId === id) return;
  const prev = activeId;
  activeId = id;
  if (prev) updateCardState(prev);
  if (id) updateCardState(id);
  updateNowPlaying();
}

function stopPlayback() {
  playToken++;
  audio.pause();
  setActive(null);
}

async function getAudioBlob(item) {
  if (!item.builtin) return item.blob;
  let blob = builtinBlobCache.get(item.id);
  if (blob) return blob;
  const res = await fetch(new URL(item.file, location.href));
  if (!res.ok) throw new Error('HTTP ' + res.status);
  blob = await res.blob();
  builtinBlobCache.set(item.id, blob);
  return blob;
}

async function getAudioUrl(item) {
  if (!item.builtin) {
    let url = customUrls.get(item.id);
    if (!url) {
      url = URL.createObjectURL(item.blob);
      customUrls.set(item.id, url);
    }
    return url;
  }
  let url = builtinUrlCache.get(item.id);
  if (url) return url;
  const blob = await getAudioBlob(item);
  url = URL.createObjectURL(blob);
  builtinUrlCache.set(item.id, url);
  return url;
}

async function togglePlay(item) {
  if (activeId === item.id) {
    stopPlayback();
    return;
  }
  const token = ++playToken;
  audio.pause();
  setActive(null);
  setActive(item.id);
  try {
    /* Busca o arquivo inteiro via fetch (o service worker guarda em cache) e toca
       por um object URL. Assim não dependemos de requisições Range do <audio>. */
    const url = await getAudioUrl(item);
    if (token !== playToken) return;
    if (audio.src !== new URL(url, location.href).href) audio.src = url;
    try { audio.currentTime = 0; } catch { /* ainda sem mídia */ }
    await audio.play();
    if (token !== playToken) return;
  } catch (err) {
    if (token !== playToken) return;
    setActive(null);
    if (err && err.name === 'AbortError') return;
    showToast('Não foi possível tocar este som.');
  }
}

audio.addEventListener('ended', () => setActive(null));
audio.addEventListener('error', () => {
  if (activeId) {
    setActive(null);
    showToast('Não foi possível tocar este som.');
  }
});

/* ---------------- compartilhar ---------------- */

const EXT_BY_MIME = {
  'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/ogg': '.ogg', 'audio/wav': '.wav',
  'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a',
  'audio/aac': '.aac', 'audio/flac': '.flac', 'audio/webm': '.webm', 'audio/opus': '.opus',
};

function extensionFor(mime, fallbackName) {
  const fromMime = EXT_BY_MIME[String(mime || '').toLowerCase().split(';')[0].trim()];
  if (fromMime) return fromMime;
  const fromName = fallbackName && /\.[a-z0-9]{2,5}$/i.exec(fallbackName);
  return fromName ? fromName[0].toLowerCase() : '.mp3';
}

function shareFileName(item, mime) {
  const base = String(item.title || 'som')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 50) || 'som';
  return base + extensionFor(mime, item.file ? item.file.split('/').pop() : item.fileName);
}

async function buildShareFile(item) {
  if (shareCache.has(item.id)) return shareCache.get(item.id);
  const blob = await getAudioBlob(item);
  const type = (blob && blob.type) || item.mime || 'audio/mpeg';
  const file = new File([blob], shareFileName(item, type), { type });
  shareCache.set(item.id, file);
  return file;
}

async function shareItem(item) {
  let file;
  try {
    file = await buildShareFile(item);
  } catch (err) {
    console.error(err);
    showToast('Não foi possível preparar o áudio.');
    return;
  }

  let canShareFile = false;
  try {
    canShareFile = typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  } catch {
    canShareFile = false;
  }

  if (canShareFile) {
    try {
      await navigator.share({ files: [file], title: item.title, text: item.title });
    } catch (err) {
      if (!err || err.name !== 'AbortError') {
        console.error(err);
        showToast('Não foi possível compartilhar o áudio.');
      }
    }
    return;
  }

  /* Sem compartilhamento nativo de arquivos: baixa o áudio como alternativa. */
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  showToast('Compartilhamento nativo indisponível: o áudio foi baixado.');
}

/* ---------------- remover / desfazer ---------------- */

async function deleteItem(id) {
  const item = items.find((i) => i.id === id);
  if (!item) return;
  if (activeId === id) stopPlayback();

  let snapshot;
  if (item.builtin) {
    hidden.add(id);
    persistHidden();
    snapshot = { kind: 'builtin', id };
  } else {
    const record = customRecords.find((r) => r.id === id);
    if (!record) return;
    snapshot = { kind: 'custom', record };
    try {
      await idbDelete(id);
    } catch (err) {
      console.error(err);
      showToast('Não foi possível remover este som.');
      return;
    }
    customRecords = customRecords.filter((r) => r.id !== id);
    const url = customUrls.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      customUrls.delete(id);
    }
  }

  rebuildItems();
  applyFilter({ resetScroll: false });
  showToast('Botão removido.', { label: 'Desfazer', onClick: () => undoDelete(snapshot) });
}

async function undoDelete(snapshot) {
  if (!snapshot) return;
  if (snapshot.kind === 'builtin') {
    hidden.delete(snapshot.id);
    persistHidden();
  } else {
    try {
      await idbPut(snapshot.record);
    } catch (err) {
      console.error(err);
      showToast('Não foi possível restaurar o som.');
      return;
    }
    customRecords.push(snapshot.record);
  }
  rebuildItems();
  applyFilter({ resetScroll: false });
  showToast('Botão restaurado.');
}

/* ---------------- adicionar ---------------- */

function isAudioFile(file) {
  if (!file) return false;
  if (/^audio\//i.test(file.type || '')) return true;
  return /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm|wma|3gp)$/i.test(file.name || '');
}

function guessMime(name) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
  const map = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', opus: 'audio/ogg', webm: 'audio/webm', wma: 'audio/x-ms-wma', '3gp': 'audio/3gpp' };
  return map[ext] || 'application/octet-stream';
}

function showAddError(message) {
  els.addError.textContent = message;
  els.addError.hidden = !message;
}

function openAddDialog() {
  showAddError('');
  els.addForm.reset();
  if (typeof els.addDialog.showModal === 'function') els.addDialog.showModal();
  else els.addDialog.setAttribute('open', '');
  setTimeout(() => els.addTitle.focus(), 30);
}

function closeAddDialog() {
  if (typeof els.addDialog.close === 'function') els.addDialog.close();
  else els.addDialog.removeAttribute('open');
}

async function handleAddSubmit(event) {
  event.preventDefault();
  showAddError('');

  const title = els.addTitle.value.trim();
  const tagsRaw = els.addTags.value.trim();
  const file = els.addFile.files && els.addFile.files[0];

  if (!title) return showAddError('Dê um título ao som.');
  if (!file) return showAddError('Escolha um arquivo de áudio.');
  if (!isAudioFile(file)) return showAddError('Esse arquivo não parece ser um áudio suportado.');
  if (file.size > MAX_CUSTOM_BYTES) return showAddError('Arquivo muito grande (máximo 25 MB).');

  const typedTags = tagsRaw.split(',').map((t) => normalize(t)).filter(Boolean);
  const tags = [...new Set(typedTags.length ? typedTags : titleToTags(title))];

  const record = {
    id: 'custom-' + uid(),
    title: title.slice(0, 60),
    tags,
    color: paletteColor(title),
    blob: file,
    mime: file.type || guessMime(file.name),
    fileName: file.name,
    createdAt: Date.now(),
  };

  els.addSubmit.disabled = true;
  try {
    await idbPut(record);
    customRecords.push(record);
    closeAddDialog();
    els.addForm.reset();

    els.search.value = '';
    syncClearButton();
    rebuildItems();
    applyFilter({ resetScroll: true });

    const idx = filtered.findIndex((i) => i.id === record.id);
    if (idx >= 0) {
      requestAnimationFrame(() => {
        const row = Math.floor(idx / cols);
        const top = Math.max(0, row * rowH - (els.listWrap.clientHeight - rowH) / 2);
        els.listWrap.scrollTop = top;
        renderVirtual(true);
        flashCard(record.id);
      });
    }
    showToast('Botão adicionado.');
  } catch (err) {
    console.error(err);
    showAddError('Não foi possível salvar o som neste navegador (armazenamento indisponível?).');
  } finally {
    els.addSubmit.disabled = false;
  }
}

/* ---------------- toast ---------------- */

function showToast(text, action = null) {
  els.toastText.textContent = text;
  if (action) {
    els.toastAction.hidden = false;
    els.toastAction.textContent = action.label;
    els.toastAction.onclick = () => {
      hideToast();
      action.onClick();
    };
  } else {
    els.toastAction.hidden = true;
    els.toastAction.onclick = null;
  }
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 7000 : 3200);
}

function hideToast() {
  els.toast.hidden = true;
  clearTimeout(toastTimer);
}

/* ---------------- eventos ---------------- */

function bindEvents() {
  let searchTimer = 0;
  els.search.addEventListener('input', () => {
    syncClearButton();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => applyFilter({ resetScroll: true }), 80);
  });

  els.search.addEventListener('search', () => {
    syncClearButton();
    clearTimeout(searchTimer);
    applyFilter({ resetScroll: true });
  });

  els.clearSearch.addEventListener('click', () => {
    els.search.value = '';
    syncClearButton();
    applyFilter({ resetScroll: true });
    els.search.focus();
  });

  els.listWrap.addEventListener('scroll', () => {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      renderVirtual();
    });
  }, { passive: true });

  els.listContent.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const item = items.find((i) => i.id === btn.dataset.id);
    if (!item) return;
    const action = btn.dataset.action;
    if (action === 'play') togglePlay(item);
    else if (action === 'share') shareItem(item);
    else if (action === 'delete') deleteItem(item.id);
  });

  const handleChipClick = (event) => {
    const chip = event.target.closest('.chip[data-tag]');
    if (!chip) return;
    const tag = chip.dataset.tag;
    if (normalize(els.search.value) === normalize(tag)) setSearchValue('');
    else setSearchValue(tag);
  };
  els.tagSuggestions.addEventListener('click', handleChipClick);
  els.emptyTags.addEventListener('click', handleChipClick);

  els.restoreBtn.addEventListener('click', () => {
    if (hidden.size === 0) return;
    hidden.clear();
    persistHidden();
    rebuildItems();
    applyFilter({ resetScroll: false });
    showToast('Sons padrão restaurados.');
  });

  els.addBtn.addEventListener('click', openAddDialog);
  els.addCancel.addEventListener('click', closeAddDialog);
  els.addForm.addEventListener('submit', handleAddSubmit);
  els.addDialog.addEventListener('click', (event) => {
    if (event.target === els.addDialog) closeAddDialog();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === '/' && !els.addDialog.open && document.activeElement !== els.search) {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
        event.preventDefault();
        els.search.focus();
      }
    }
  });

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event;
    els.installBtn.hidden = false;
  });

  els.installBtn.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    try { await deferredPrompt.userChoice; } catch { /* ignore */ }
    deferredPrompt = null;
    els.installBtn.hidden = true;
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    els.installBtn.hidden = true;
  });

  const ro = new ResizeObserver(() => {
    const prevCols = cols;
    const prevRowH = rowH;
    setupMetrics();
    if (cols !== prevCols || rowH !== prevRowH) dirty = true;
    renderVirtual(true);
  });
  ro.observe(els.listWrap);
}

/* ---------------- início ---------------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch((err) => {
      console.warn('Service worker não registrado:', err);
    });
  });
}

async function init() {
  syncClearButton();
  setupMetrics();
  bindEvents();
  registerServiceWorker();

  try {
    const res = await fetch(DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('catálogo inválido');
    builtinCatalog = data;
  } catch (err) {
    console.error('Falha ao carregar catálogo:', err);
    builtinCatalog = [];
    els.empty.hidden = false;
    els.emptyIcon.textContent = '⚠️';
    els.emptyTitle.textContent = 'Não foi possível carregar os sons';
    els.emptySub.textContent = 'Verifique sua conexão e recarregue a página.';
    els.count.textContent = '';
    return;
  }

  try {
    customRecords = await idbAll();
  } catch (err) {
    console.warn('IndexedDB indisponível:', err);
    customRecords = [];
  }

  rebuildItems();
  applyFilter({ resetScroll: true });
}

init();
