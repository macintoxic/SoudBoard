#!/usr/bin/env node
/**
 * Baixa sons do Myinstants e gera site/data/sounds.json + site/sounds/*.mp3
 *
 * Uso:
 *   node tools/scrape.mjs --url "https://www.myinstants.com/pt/index/br/" --pages 50
 *   node tools/scrape.mjs --url "https://www.myinstants.com/pt/categories/memes/" --pages 3
 *
 * Opções:
 *   --url <url>       Página de listagem (padrão: Bombando em Brasil)
 *   --pages <n>       Quantas páginas carregar (padrão: 1; para no fim da lista)
 *   --force           Baixa de novo áudios já existentes
 *   --no-instant      Não abre a página individual (não coleta hashtags/descrição)
 *
 * Sons cujo título, id, nome do arquivo, tags, hashtags, descrição ou criador
 * contenham "estourad" (estourado/estourada/estourados...) são ignorados, e seus
 * arquivos/metadados já existentes são removidos do catálogo.
 */
import { mkdir, readFile, writeFile, access, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const SOUNDS_DIR = path.join(SITE, 'sounds');
const DATA_FILE = path.join(SITE, 'data', 'sounds.json');
const TAGS_FILE = path.join(ROOT, 'tools', 'curated-tags.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const BASE = 'https://www.myinstants.com';
const EXCLUDE_STEMS = ['estourad'];
const META_CONCURRENCY = 4;
const AUDIO_CONCURRENCY = 5;

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const url = String(arg('url', 'https://www.myinstants.com/pt/index/br/'));
const pages = Math.max(1, parseInt(arg('pages', '1'), 10) || 1);
const force = Boolean(arg('force', false));
const withInstant = !arg('no-instant', false);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exists = async (p) => { try { await access(p); return true; } catch { return false; } };

function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
}

function normalize(s) {
  return String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isExcluded(...parts) {
  const text = normalize(parts.filter(Boolean).join(' '));
  return EXCLUDE_STEMS.some((stem) => text.includes(stem));
}

function parseListing(html, categoryLabel) {
  const out = [];
  const blocks = html.split(/<div class="instant">/).slice(1);
  for (const raw of blocks) {
    const block = raw.split('<div class="instant">')[0];
    const play = block.match(/play\('([^']+)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\)/);
    const instant = block.match(/href="(\/pt\/instant\/([^/]+)\/)"\s+class="instant-link/);
    if (!play || !instant) continue;
    const [, audioPath, , idFromPlay] = play;
    const id = instant[2];
    const titleMatch = block.match(/class="instant-link[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    const title = decodeEntities((titleMatch?.[1] || idFromPlay || id).replace(/<[^>]+>/g, ''));
    const colorMatch = block.match(/small-button-background"\s+style="background-color:\s*(#[0-9a-fA-F]{3,8})/);
    const color = colorMatch ? colorMatch[1].toUpperCase() : '#FF4D6D';
    out.push({
      id,
      title,
      audioPath,
      fileName: decodeURIComponent(path.posix.basename(audioPath)).replace(/[^\w.\-]+/g, '_'),
      source: BASE + instant[1],
      color,
      category: categoryLabel,
    });
  }
  return out;
}

async function request(target, { binary = false, tries = 3, referer = null, allow404 = false } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const headers = { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' };
      if (referer) headers.Referer = referer;
      const res = await fetch(target, { headers, signal: AbortSignal.timeout(30000) });
      if (res.status === 404 && allow404) return null;
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status}`);
        await sleep(800 * attempt);
        continue;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return binary ? Buffer.from(await res.arrayBuffer()) : await res.text();
    } catch (err) {
      lastErr = err;
      if (attempt < tries) await sleep(400 * attempt);
    }
  }
  throw lastErr;
}

async function instantMeta(sourceUrl) {
  const html = await request(sourceUrl);
  const descRaw = html.match(/<meta name="description" content="([^"]*)"/i)?.[1] || '';
  const description = decodeEntities(descRaw);
  const hashtags = [...description.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => normalize(m[1]));
  const creator = html.match(/Criado por\s+([^.<]+)/)?.[1]?.trim() || null;
  const pageTitle = decodeEntities((html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<[^>]+>/g, ''));
  return { hashtags, creator, description, pageTitle };
}

function categoryLabelFromUrl(u) {
  try {
    const p = new URL(u).pathname;
    if (p.includes('/index/br')) return 'Brasil';
    const m = p.match(/\/categories\/([^/]+)/);
    return m ? decodeURIComponent(m[1]).replace(/-/g, ' ') : 'Myinstants';
  } catch { return 'Myinstants'; }
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  let done = 0;
  const total = items.length;
  const failures = [];
  const report = () => {
    if (done % 50 === 0 || done === total) console.log(`  progresso ${done}/${total}`);
  };
  const runner = async () => {
    while (true) {
      const index = cursor++;
      if (index >= total) return;
      const item = items[index];
      try {
        await worker(item, index);
      } catch (err) {
        failures.push({ item, error: err?.message || String(err) });
      }
      done++;
      report();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, runner));
  return failures;
}

function titleTokens(title) {
  const STOPWORDS = new Set(['a', 'o', 'e', 'de', 'do', 'da', 'em', 'no', 'na', 'que', 'um', 'uma', 'com', 'por', 'para', 'se', 'ao', 'aos', 'das', 'dos', 'nos', 'nas', 'the', 'of']);
  return normalize(title)
    .split(/[^a-z0-9]+/i)
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

async function main() {
  const startedAt = Date.now();
  await mkdir(SOUNDS_DIR, { recursive: true });
  await mkdir(path.dirname(DATA_FILE), { recursive: true });

  let existing = [];
  try {
    existing = JSON.parse(await readFile(DATA_FILE, 'utf8'));
    if (!Array.isArray(existing)) existing = [];
  } catch { /* primeira execução */ }

  let curated = {};
  try {
    curated = JSON.parse(await readFile(TAGS_FILE, 'utf8'));
  } catch { /* opcional */ }

  const category = categoryLabelFromUrl(url);
  const found = new Map();
  let emptyPage = 0;

  for (let p = 1; p <= pages; p++) {
    const pageUrl = new URL(url);
    if (p > 1) pageUrl.searchParams.set('page', String(p));
    const html = await request(pageUrl.toString(), { allow404: true });
    if (html === null) { emptyPage = p; break; }
    const items = parseListing(html, category);
    console.log(`Página ${p}: ${items.length} sons encontrados`);
    if (items.length === 0) { emptyPage = p; break; }
    for (const item of items) found.set(item.id, item);
    if (p < pages) await sleep(250);
  }
  if (emptyPage) console.log(`A lista terminou na página ${emptyPage - 1} (página ${emptyPage} vazia).`);

  const excluded = [];
  const byId = new Map(existing.map((s) => [s.id, s]));

  // coleta metadados (hashtags/descrição/criador) das páginas individuais em paralelo
  const metaCache = new Map();
  const needMeta = [];
  for (const item of found.values()) {
    if (isExcluded(item.title, item.id, item.audioPath, item.fileName, item.source)) continue;
    const prev = byId.get(item.id) || {};
    if (withInstant && !Array.isArray(prev.hashtags)) needMeta.push(item);
  }
  if (needMeta.length) {
    console.log(`Buscando metadados de ${needMeta.length} sons em paralelo...`);
    await runPool(needMeta, META_CONCURRENCY, async (item) => {
      try {
        metaCache.set(item.id, await instantMeta(item.source));
      } catch (err) {
        metaCache.set(item.id, { error: err?.message || String(err) });
      }
    });
  }

  for (const item of found.values()) {
    if (isExcluded(item.title, item.id, item.audioPath, item.fileName, item.source)) {
      excluded.push({ id: item.id, title: item.title, why: 'listagem' });
      byId.delete(item.id);
      continue;
    }
    const prev = byId.get(item.id) || {};
    let hashtags = Array.isArray(prev.hashtags) ? prev.hashtags : null;
    let creator = prev.creator ?? null;

    if (withInstant && hashtags === null) {
      const meta = metaCache.get(item.id);
      if (meta && !meta.error) {
        hashtags = meta.hashtags;
        creator = meta.creator;
        if (isExcluded(meta.description, meta.pageTitle, hashtags.join(' '))) {
          excluded.push({ id: item.id, title: item.title, why: 'metadados' });
          byId.delete(item.id);
          continue;
        }
      } else if (meta?.error) {
        console.warn(`Metadados falharam para ${item.id}: ${meta.error}`);
      }
    }

    const curatedTags = Array.isArray(curated[item.id]) ? curated[item.id].map(normalize) : [];
    const autoTags = [...curatedTags, ...(hashtags || []), ...titleTokens(item.title), normalize(category)];
    const tags = [...new Set(autoTags.map(normalize).filter(Boolean))];
    if (isExcluded(tags.join(' '))) {
      excluded.push({ id: item.id, title: item.title, why: 'tags' });
      byId.delete(item.id);
      continue;
    }

    const record = {
      id: item.id,
      title: item.title,
      tags,
      color: item.color,
      file: `sounds/${item.fileName}`,
      source: item.source,
      category: item.category,
      creator: creator || null,
      hashtags,
    };
    byId.set(item.id, record);
  }

  // remove dos existentes os que têm "estourad" nos metadados já gravados
  for (const [id, rec] of [...byId.entries()]) {
    if (isExcluded(rec.title, id, rec.file, (rec.tags || []).join(' '), (rec.hashtags || []).join(' '), rec.creator)) {
      excluded.push({ id, title: rec.title, why: 'catálogo existente' });
      byId.delete(id);
    }
  }

  const pendingDownloads = [];
  for (const rec of byId.values()) {
    const listing = found.get(rec.id);
    if (!listing) continue; // registro antigo de outra listagem: não baixa de novo aqui
    pendingDownloads.push({ rec, audioPath: listing.audioPath, source: listing.source });
  }

  let downloaded = 0;
  let reused = 0;
  const failedFiles = [];
  const toDownload = [];
  const seenFiles = new Set();
  for (const task of pendingDownloads) {
    if (seenFiles.has(task.rec.file)) continue;
    seenFiles.add(task.rec.file);
    const abs = path.join(SITE, task.rec.file);
    if (!force && await exists(abs)) reused++;
    else toDownload.push(task);
  }

  const downloadFailures = await runPool(toDownload, AUDIO_CONCURRENCY, async (task) => {
    const audioUrl = BASE + task.audioPath;
    const buf = await request(audioUrl, { binary: true, referer: task.source });
    if (buf.length < 500) throw new Error(`arquivo suspeito (${buf.length} bytes)`);
    await writeFile(path.join(SITE, task.rec.file), buf);
    downloaded++;
  });
  for (const f of downloadFailures) {
    failedFiles.push(f.item.rec.file);
    console.warn(`Falha ao baixar ${f.item.rec.id}: ${f.error}`);
  }

  // não mantém no catálogo itens cujo arquivo não existe
  const finalRecords = [];
  for (const rec of byId.values()) {
    if (failedFiles.includes(rec.file)) continue;
    if (!(await exists(path.join(SITE, rec.file)))) continue;
    const clean = { ...rec };
    delete clean.audioPath;
    delete clean.fromSurvivor;
    finalRecords.push(clean);
  }

  const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
  finalRecords.sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));
  await writeFile(DATA_FILE, JSON.stringify(finalRecords, null, 2) + '\n', 'utf8');

  // limpa arquivos de áudio que não são referenciados por nenhum registro
  const referenced = new Set(finalRecords.map((r) => path.basename(r.file)));
  let removedFiles = 0;
  for (const name of await readdir(SOUNDS_DIR)) {
    if (!referenced.has(name)) {
      await unlink(path.join(SOUNDS_DIR, name));
      removedFiles++;
    }
  }

  console.log(`\nExcluídos por "estourado": ${excluded.length}`);
  for (const e of excluded.slice(0, 15)) console.log(`  - [${e.why}] ${e.title} (${e.id})`);
  if (excluded.length > 15) console.log(`  ... e mais ${excluded.length - 15}`);
  console.log(`Baixados: ${downloaded} | já existiam: ${reused} | falhas: ${failedFiles.length}`);
  if (downloadFailures.length) {
    console.log('Falhas (primeiras 10):');
    for (const f of downloadFailures.slice(0, 10)) console.log(`  - ${f.item.id}: ${f.error}`);
  }
  console.log(`Arquivos removidos por não serem usados: ${removedFiles}`);
  console.log(`Catálogo final: ${finalRecords.length} sons`);
  console.log(`Tempo total: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
