#!/usr/bin/env node
/**
 * Baixa sons do Myinstants e gera site/data/sounds.json + site/sounds/*.mp3
 *
 * Uso:
 *   node tools/scrape.mjs --url "https://www.myinstants.com/pt/index/br/" --pages 1
 *   node tools/scrape.mjs --url "https://www.myinstants.com/pt/categories/memes/" --pages 3
 *
 * Opções:
 *   --url <url>       Página de listagem (padrão: Bombando em Brasil)
 *   --pages <n>       Quantas páginas carregar (padrão: 1)
 *   --force           Baixa de novo áudios já existentes
 *   --no-instant      Não abre a página individual (não coleta hashtags)
 */
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, 'site');
const SOUNDS_DIR = path.join(SITE, 'sounds');
const DATA_FILE = path.join(SITE, 'data', 'sounds.json');
const TAGS_FILE = path.join(ROOT, 'tools', 'curated-tags.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const BASE = 'https://www.myinstants.com';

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
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
}

function normalize(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function parseListing(html, categoryLabel) {
  const out = [];
  const blocks = html.split(/<div class="instant">/).slice(1);
  for (const raw of blocks) {
    const block = raw.split('<div class="instant">')[0];
    const play = block.match(/play\('([^']+)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\)/);
    const instant = block.match(/href="(\/pt\/instant\/([^/]+)\/)"\s+class="instant-link/);
    if (!play || !instant) continue;
    const[, audioPath, , idFromPlay] = play;
    const id = instant[2];
    const titleMatch = block.match(/class="instant-link[^"]*"[^>]*>([\s\S]*?)<\/a>/);
    const title = decodeEntities((titleMatch?.[1] || idFromPlay || id).replace(/<[^>]+>/g, ''));
    const colorMatch = block.match(/small-button-background"\s+style="background-color:\s*(#[0-9a-fA-F]{3,8})/);
    const color = colorMatch ? colorMatch[1].toUpperCase() : '#FF4D6D';
    out.push({
      id,
      title,
      audioPath,
      source: BASE + instant[1],
      color,
      category: categoryLabel,
    });
  }
  return out;
}

async function fetchText(target) {
  const res = await fetch(target, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} em ${target}`);
  return res.text();
}

async function instantTags(sourceUrl) {
  const html = await fetchText(sourceUrl);
  const desc = html.match(/<meta name="description" content="([^"]*)"/)?.[1] || '';
  const hashtags = [...desc.matchAll(/#([\p{L}\p{N}_]+)/gu)].map((m) => normalize(m[1]));
  const creator = html.match(/Criado por\s+([^.<]+)/)?.[1]?.trim();
  return { hashtags, creator };
}

function categoryLabelFromUrl(u) {
  try {
    const p = new URL(u).pathname;
    if (p.includes('/index/br')) return 'Brasil';
    const m = p.match(/\/categories\/([^/]+)/);
    return m ? decodeURIComponent(m[1]).replace(/-/g, ' ') : 'Myinstants';
  } catch { return 'Myinstants'; }
}

async function main() {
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

  for (let p = 1; p <= pages; p++) {
    const pageUrl = new URL(url);
    if (p > 1) pageUrl.searchParams.set('page', String(p));
    const html = await fetchText(pageUrl.toString());
    const items = parseListing(html, category);
    console.log(`Página ${p}: ${items.length} sons encontrados`);
    if (items.length === 0) break;
    for (const item of items) found.set(item.id, item);
    await sleep(250);
  }

  const byId = new Map(existing.map((s) => [s.id, s]));
  let downloaded = 0;
  let reused = 0;

  for (const item of found.values()) {
    const audioUrl = BASE + item.audioPath;
    const fileName = decodeURIComponent(path.posix.basename(item.audioPath)).replace(/[^\w.\-]+/g, '_');
    const relFile = `sounds/${fileName}`;
    const absFile = path.join(SITE, relFile);

    if (force || !(await exists(absFile))) {
      const res = await fetch(audioUrl, { headers: { 'User-Agent': UA, Referer: item.source } });
      if (!res.ok) { console.warn(`Falha ao baixar ${audioUrl}: HTTP ${res.status}`); continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 500) { console.warn(`Arquivo suspeito (${buf.length} bytes): ${audioUrl}`); continue; }
      await writeFile(absFile, buf);
      downloaded++;
      await sleep(120);
    } else {
      reused++;
    }

    let { hashtags, creator } = byId.get(item.id) || {};
    if (withInstant && !hashtags) {
      try {
        const meta = await instantTags(item.source);
        hashtags = meta.hashtags;
        creator = meta.creator;
        await sleep(100);
      } catch (e) {
        console.warn(`Não foi possível ler hasthags de ${item.source}: ${e.message}`);
        hashtags = [];
      }
    }

    const STOPWORDS = new Set(['a', 'o', 'e', 'de', 'do', 'da', 'em', 'no', 'na', 'que', 'um', 'uma', 'com', 'por', 'para', 'se', 'ao', 'aos', 'das', 'dos', 'nos', 'nas', 'the', 'of']);
    const titleTokens = normalize(item.title)
      .split(/[^a-z0-9]+/i)
      .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
    const curatedTags = Array.isArray(curated[item.id]) ? curated[item.id] : [];
    const tags = [...new Set([
      ...curatedTags.map(normalize),
      ...(hashtags || []).map(normalize),
      ...titleTokens,
      normalize(category),
    ])].filter(Boolean);

    byId.set(item.id, {
      id: item.id,
      title: item.title,
      tags,
      color: item.color,
      file: relFile,
      source: item.source,
      category: item.category,
      creator: creator || null,
    });
  }

  const all = [...byId.values()];
  const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });
  all.sort((a, b) => collator.compare(a.title, b.title) || a.id.localeCompare(b.id));
  await writeFile(DATA_FILE, JSON.stringify(all, null, 2) + '\n', 'utf8');

  console.log(`\nCatálogo: ${all.length} sons (${downloaded} baixados, ${reused} já existiam).`);
  console.log(`Metadados: ${path.relative(ROOT, DATA_FILE)}`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
