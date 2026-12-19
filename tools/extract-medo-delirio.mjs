#!/usr/bin/env node
/**
 * Extrai os áudios do app "Medo e Delírio" usando o catálogo público que o próprio
 * app Android (Flutter, github.com/sidroniolima/medo-e-delirio) consome:
 *   catálogo: https://sidroniolima.com.br/med/audios_with_musics.json
 *   áudios:   https://sidroniolima.com.br/med/mp3/<fileName>
 *
 * Uso:
 *   node tools/extract-medo-delirio.mjs [--out pasta] [--force] [--only INSERT|MUSIC]
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG_URL = 'https://sidroniolima.com.br/med/audios_with_musics.json';
const AUDIO_BASE = 'https://sidroniolima.com.br/med/mp3/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const CONCURRENCY = 8;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const outDir = path.resolve(ROOT, String(arg('out', 'medo-e-delirio-audios')));
const force = Boolean(arg('force', false));
const only = arg('only', null);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = async (p) => { try { await access(p); return true; } catch { return false; } };

function safeName(name) {
  let clean = String(name)
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/[. ]+$/g, '')
    .trim();
  if (!clean) clean = 'audio';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean)) clean = '_' + clean;
  return clean;
}

async function fetchWithRetry(url, { binary = false, tries = 3 } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error('HTTP ' + res.status);
        await sleep(600 * attempt);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return binary ? Buffer.from(await res.arrayBuffer()) : await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < tries) await sleep(400 * attempt);
    }
  }
  throw lastErr;
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  let done = 0;
  const total = items.length;
  const failures = [];
  const runners = Array.from({ length: Math.min(concurrency, total) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= total) return;
      try {
        await worker(items[i], i);
      } catch (err) {
        failures.push({ item: items[i], error: err?.message || String(err) });
      }
      done++;
      if (done % 100 === 0 || done === total) console.log(`  progresso ${done}/${total}`);
    }
  });
  await Promise.all(runners);
  return failures;
}

async function main() {
  await mkdir(outDir, { recursive: true });
  const all = await fetchWithRetry(CATALOG_URL);
  if (!Array.isArray(all)) throw new Error('catálogo inesperado');
  console.log(`Catálogo: ${all.length} itens`);

  const filtered = only ? all.filter((x) => String(x.type).toUpperCase() === String(only).toUpperCase()) : all;

  // um arquivo por fileName (existem entradas repetidas no catálogo)
  const unique = new Map();
  for (const item of filtered) {
    const name = String(item.fileName);
    if (!unique.has(name)) unique.set(name, item);
  }

  let existing = 0;
  const toDownload = [];
  for (const item of unique.values()) {
    const file = safeName(item.fileName);
    const abs = path.join(outDir, file);
    if (await exists(abs)) existing++;
    else toDownload.push({ ...item, localFile: file });
  }
  if (force) {
    toDownload.length = 0;
    for (const item of unique.values()) toDownload.push({ ...item, localFile: safeName(item.fileName) });
    existing = 0;
  }
  console.log(`Arquivos únicos: ${unique.size} | já existiam: ${existing} | para baixar: ${toDownload.length}`);

  let downloaded = 0;
  const failures = await runPool(toDownload, CONCURRENCY, async (item) => {
    const url = AUDIO_BASE + encodeURIComponent(item.fileName);
    const buf = await fetchWithRetry(url, { binary: true });
    if (buf.length < 500) throw new Error(`arquivo suspeito (${buf.length} bytes)`);
    await writeFile(path.join(outDir, item.localFile), buf);
    downloaded++;
  });

  const items = filtered.map((item) => ({
    id: item.id,
    title: item.label,
    author: item.author,
    type: item.type,
    date: item.date,
    sourceFileName: item.fileName,
    file: safeName(item.fileName),
    sourceUrl: AUDIO_BASE + encodeURIComponent(item.fileName),
  }));
  await writeFile(path.join(outDir, 'catalogo.json'), JSON.stringify({
    source: 'app Android Medo e Delírio em Brasília (sidroniolima/medo-e-delirio)',
    catalogUrl: CATALOG_URL,
    extractedAt: new Date().toISOString(),
    count: items.length,
    items,
  }, null, 2) + '\n', 'utf8');

  console.log(`\nBaixados agora: ${downloaded} | falhas: ${failures.length}`);
  for (const f of failures.slice(0, 15)) console.log(`  - ${f.item.fileName}: ${f.error}`);
  if (failures.length > 15) console.log(`  ... e mais ${failures.length - 15}`);
  console.log(`Pasta: ${outDir}`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
