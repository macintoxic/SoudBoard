#!/usr/bin/env node
/**
 * Gera o catálogo embutido no app nativo NSH (native/ext/soundboard-native/assets/catalog.json)
 * a partir de:
 *   - site/data/sounds.json + site/sounds/*.mp3   (Myinstants Brasil)
 *   - medo-e-delirio-audios/catalogo.json + arquivos (app Medo e Delírio, extraídos de sidroniolima.com.br)
 *
 * Metadados deixam explícito source/collection/author/type; sons do Medo e Delírio recebem a tag
 * "medo e delirio" para busca e identificação na UI.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'native', 'ext', 'soundboard-native', 'assets', 'catalog.json');
const MY_SOUNDS = path.join(ROOT, 'site', 'data', 'sounds.json');
const MEDO_CATALOG = path.join(ROOT, 'medo-e-delirio-audios', 'catalogo.json');
const MEDO_DIR = path.join(ROOT, 'medo-e-delirio-audios');
const MY_URL_BASE = 'https://macintoxic.github.io/SoudBoard/';
const PALETTE = ['#FF4D6D', '#8B7BFF', '#22C55E', '#F59E0B', '#06B6D4', '#EC4899', '#EF4444', '#3B82F6', '#A855F7', '#14B8A6', '#F97316', '#84CC16'];
const STOP = new Set(['a', 'o', 'e', 'de', 'do', 'da', 'em', 'no', 'na', 'que', 'um', 'uma', 'com', 'por', 'para', 'se', 'ao', 'aos', 'das', 'dos', 'nos', 'nas', 'the', 'of', 'and', 'que', 'com', 'sua', 'seu', 'voce', 'você', 'meu', 'minha', 'pra', 'pro', 'porra', 'caralho']);

function norm(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim();
}

function tokens(s) {
  return norm(s).split(/[^a-z0-9]+/i).filter((t) => t.length >= 2 && !STOP.has(t));
}

function paletteColor(seed) {
  let hash = 0;
  for (const ch of String(seed)) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

function durationOf(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8' });
  const d = parseFloat(String(r.stdout || '').trim());
  return Number.isFinite(d) ? +d.toFixed(3) : 0;
}

async function pool(items, concurrency, worker) {
  let cursor = 0;
  let done = 0;
  const total = items.length;
  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= total) return;
      await worker(items[i], i);
      done++;
      if (done % 200 === 0 || done === total) console.log(`  ffprobe ${done}/${total}`);
    }
  });
  await Promise.all(runners);
}

async function main() {
  const my = JSON.parse(fs.readFileSync(MY_SOUNDS, 'utf8'));
  const medoCat = JSON.parse(fs.readFileSync(MEDO_CATALOG, 'utf8'));

  // reaproveita durações/tamanhos de uma execução anterior (evita re-rodar ffprobe em tudo)
  const prev = new Map();
  try {
    for (const e of JSON.parse(fs.readFileSync(OUT, 'utf8'))) prev.set(e.id, e);
  } catch { /* primeira execução */ }

  // Medo e Delírio: um item por arquivo existente na pasta extraída
  // (o catálogo original tem nomes em NFD e o disco em NFC em alguns casos)
  const folderNfc = new Map();
  for (const name of fs.readdirSync(MEDO_DIR)) {
    if (/\.(mp3|mpga)$/i.test(name)) folderNfc.set(name.normalize('NFC'), name);
  }
  const medoByFile = new Map();
  for (const entry of medoCat.items) {
    const actual = folderNfc.get(String(entry.file).normalize('NFC'));
    if (!actual) continue;
    if (!medoByFile.has(actual)) medoByFile.set(actual, { entry, actual });
  }
  const medo = [...medoByFile.values()];
  console.log(`Medo e Delírio: ${medo.length} arquivos; Myinstants: ${my.length}`);

  const entries = [];
  const usedIds = new Set();

  function cachedDuration(id, abs, size) {
    const p = prev.get(id);
    if (p && p.size === size && typeof p.duration === 'number') return p.duration;
    return durationOf(abs);
  }

  // ---- Myinstants ----
  const myTasks = my.map((s) => {
    const abs = path.join(ROOT, 'site', s.file);
    return { s, abs };
  });
  await pool(myTasks, 10, async ({ s, abs }, i) => {
    const size = fs.statSync(abs).size;
    const duration = cachedDuration(s.id, abs, size);
    let id = s.id;
    while (usedIds.has(id)) id += '-x';
    usedIds.add(id);
    entries.push({
      id,
      title: s.title,
      tags: s.tags,
      color: s.color,
      duration,
      size,
      source: 'myinstants',
      collection: 'Myinstants Brasil',
      author: null,
      type: null,
      mediaKind: duration > 0 && duration <= 4.9 && size <= 8 * 1024 * 1024 ? 'sound' : 'player',
      audioUrl: MY_URL_BASE + encodeURI(s.file),
      fileName: path.basename(s.file),
    });
  });

  // ---- Medo e Delírio ----
  for (const m of medo) {
    const e = m.entry;
    const actual = m.actual;
    const abs = path.join(MEDO_DIR, actual);
    const size = fs.statSync(abs).size;
    let id = `medo-${e.id}`;
    let suffix = 1;
    while (usedIds.has(id)) id = `medo-${e.id}-${++suffix}`;
    usedIds.add(id);
    const duration = cachedDuration(id, abs, size);
    const type = String(e.type || '').toUpperCase() === 'MUSIC' ? 'MUSIC' : 'INSERT';
    const tags = [...new Set([
      'medo e delirio',
      'podcast',
      type === 'MUSIC' ? 'musica' : 'insert',
      ...tokens(e.author),
      ...tokens(e.title),
    ])].slice(0, 20);
    entries.push({
      id,
      title: e.title || actual.replace(/\.[^.]+$/, ''),
      tags,
      color: paletteColor(`${e.id}-${e.title}`),
      duration,
      size,
      source: 'medo-e-delirio',
      collection: 'Medo e Delírio em Brasília',
      author: e.author || null,
      type,
      mediaKind: duration > 0 && duration <= 4.9 && size <= 8 * 1024 * 1024 ? 'sound' : 'player',
      audioUrl: e.sourceUrl,
      fileName: actual,
    });
  }

  // ordena por coleção e título (a UI também ordena)
  const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
  entries.sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(entries), 'utf8');

  const bySource = {};
  const byKind = {};
  let totalBytes = 0;
  for (const e of entries) {
    bySource[e.source] = (bySource[e.source] || 0) + 1;
    byKind[e.mediaKind] = (byKind[e.mediaKind] || 0) + 1;
    totalBytes += e.size;
  }
  console.log('Catálogo:', entries.length, 'itens |', JSON.stringify(bySource), '|', JSON.stringify(byKind));
  console.log('Tamanho dos áudios:', (totalBytes / 1024 / 1024).toFixed(1), 'MB | JSON:', (fs.statSync(OUT).size / 1024 / 1024).toFixed(2), 'MB');
  console.log('Exemplos Medo:', entries.filter((e) => e.source === 'medo-e-delirio').slice(0, 3).map((e) => `${e.id} | ${e.title} | ${e.author} | ${e.type} | ${e.mediaKind}`).join('\n  '));
  const big = entries.filter((e) => e.size > 8 * 1024 * 1024);
  console.log('Arquivos > 8 MiB (não dá para cachear via fs writeFile de 8 MiB):', big.length);
  console.log(big.slice(0, 6).map((e) => `  ${e.source} | ${e.title} | ${(e.size / 1048576).toFixed(1)} MB`).join('\n'));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
