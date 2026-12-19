#!/usr/bin/env node
/**
 * Conversão adaptativa do catálogo SoundBoard (MP3) para Opus.
 *
 * Política (pode ser ajustada por flags):
 *   - music:  metadados indicam música (Medo type=MUSIC ou palavras musicais no título/tags)
 *             -> Opus 96 kbps, canais originais, `-application audio`
 *   - effect: conteúdo estéreo "largo" (side energy audível) e não musical
 *             -> Opus 64 kbps, canais originais, `-application audio`
 *   - voice:  mono ou estéreo praticamente mono (side inaudível)
 *             -> Opus 48 kbps mono, `-application voip -frame_duration 60`
 *   - Se o Opus sair >= 92% do tamanho do original, mantém o MP3 original (decision = keep-original).
 *
 * Uso:
 *   node tools/convert-to-opus.mjs --dry-run          # só extrai features e classifica
 *   node tools/convert-to-opus.mjs                    # converte tudo para opus/
 *   node tools/convert-to-opus.mjs --only myinstants  # só uma fonte
 *   node tools/convert-to-opus.mjs --voice-kbps 56 --effect-kbps 64 --music-kbps 96
 *
 * Saídas:
 *   opus/<source>/<id>.opus       áudios convertidos
 *   opus/features.json            features extraídas (cache)
 *   opus/manifest.json            decisão/config/tamanhos por som
 *   opus/report.md                resumo
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'opus');
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, 'native/ext/soundboard-native/assets/catalog.json'), 'utf8'));
const FEATURES_FILE = path.join(OUT, 'features.json');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  if (i === -1) return fallback;
  const next = process.argv[i + 1];
  return next && !next.startsWith('--') ? next : true;
}

const dryRun = Boolean(arg('dry-run', false));
const only = arg('only', null);
const limit = Number(arg('limit', '0')) || 0;
const concurrency = Number(arg('concurrency', '8')) || 8;
const voiceKbps = Number(arg('voice-kbps', '48'));
const effectKbps = Number(arg('effect-kbps', '64'));
const musicKbps = Number(arg('music-kbps', '96'));
const forceFeatures = Boolean(arg('force-features', false));
const keepRatio = 0.92;

const MUSIC_WORDS = new Set([
  'musica', 'music', 'song', 'funk', 'phonk', 'remix', 'parodia', 'hino', 'bolero', 'samba', 'pagode',
  'sertanejo', 'forro', 'dance', 'danca', 'rap', 'rock', 'marcha', 'jingle', 'vinheta', 'instrumental',
  'beat', 'beatbox', 'acapella', 'karaoke', 'edm', 'lofi', 'pop', 'pisadinha', 'arrocha', 'bossa', 'jazz',
  'blues', 'reggae', 'metal', 'punk', 'gospel', 'orquestra', 'sinfonia', 'abertura', 'tema', 'bolacha',
]);

function norm(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim();
}

function tokensOf(s) {
  return norm(s).split(/[^a-z0-9]+/i).filter(Boolean);
}

function sourcePath(item) {
  return item.source === 'myinstants'
    ? path.join(ROOT, 'site', 'sounds', item.fileName)
    : path.join(ROOT, 'medo-e-delirio-audios', item.fileName);
}

function run(cmd, args, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { windowsHide: true });
    let out = '';
    let err = '';
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        try { p.kill(); } catch { /* */ }
        resolve({ code: -2, out, err: err + '\n(timeout)' });
      }
    }, timeoutMs);
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: -1, out, err: err + '\n' + e.message });
    });
    p.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

async function extractFeatures(item) {
  const file = sourcePath(item);
  const probe = await run('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0',
    '-show_entries', 'stream=codec_name,channels,sample_rate,bit_rate:format=duration,size,bit_rate',
    '-of', 'json', file,
  ]);
  let channels = null;
  let duration = item.duration;
  let bitrate = item.size * 8 / Math.max(item.duration, 0.01);
  try {
    const data = JSON.parse(probe.out);
    const s = data.streams?.[0] || {};
    channels = s.channels ?? null;
    if (data.format?.duration) duration = Number(data.format.duration);
    if (data.format?.size) bitrate = data.format.bit_rate ? Number(data.format.bit_rate) : Number(data.format.size) * 8 / Math.max(duration, 0.01);
  } catch { /* usa defaults */ }

  const ff = await run('ffmpeg', [
    '-hide_banner', '-nostats', '-v', 'info', '-i', file,
    '-filter_complex', '[0:a]asplit=2[a][b];[a]volumedetect[m];[b]silencedetect=noise=-35dB:d=0.25[s]',
    '-map', '[m]', '-f', 'null', '-', '-map', '[s]', '-f', 'null', '-',
  ]);
  const err = ff.err || '';
  const meanVolume = parseFloat((err.match(/mean_volume:\s*(-?[\d.]+) dB/) || [])[1] ?? '-91');
  const maxVolume = parseFloat((err.match(/max_volume:\s*(-?[\d.]+) dB/) || [])[1] ?? '-91');

  // silêncio: soma dos silence_duration + eventual silêncio aberto até o fim
  let silence = 0;
  let openStart = null;
  for (const line of err.split(/\r?\n/)) {
    const ms = line.match(/silence_start:\s*([\d.]+)/);
    if (ms) { openStart = parseFloat(ms[1]); continue; }
    const me = line.match(/silence_end:\s*([\d.]+)/);
    if (me && openStart != null) {
      silence += Math.max(0, parseFloat(me[1]) - openStart);
      openStart = null;
    }
  }
  if (openStart != null) silence += Math.max(0, duration - openStart);
  const silenceFrac = duration > 0 ? Math.min(1, silence / duration) : 0;

  let sideMean = -91;
  if (channels === 2) {
    const side = await run('ffmpeg', [
      '-hide_banner', '-nostats', '-v', 'info', '-i', file,
      '-af', 'pan=mono|c0=0.5*c0-0.5*c1,volumedetect',
      '-f', 'null', '-',
    ]);
    sideMean = parseFloat((side.err.match(/mean_volume:\s*(-?[\d.]+) dB/) || [])[1] ?? '-91');
  }
  const sideDelta = channels === 2 ? +(sideMean - meanVolume).toFixed(2) : -99;

  return {
    channels,
    duration: +duration.toFixed(3),
    sourceBitrateKbps: Math.round(bitrate / 1000),
    meanVolume,
    maxVolume,
    sideMean,
    sideDelta,
    silenceFrac: +silenceFrac.toFixed(3),
  };
}

function classify(item, f) {
  const words = new Set([...tokensOf(item.title), ...item.tags.flatMap(tokensOf)]);
  const musicWords = [...words].filter((w) => MUSIC_WORDS.has(w));
  const byType = item.type === 'MUSIC';
  const isMusic = byType || musicWords.length > 0;
  const narrow = f.channels === 1 || f.sideDelta <= -15;
  if (isMusic) {
    return {
      tier: 'music',
      reason: byType ? 'type=MUSIC' : `palavra(s) musical(is): ${musicWords.slice(0, 4).join(', ')}`,
    };
  }
  if (narrow) {
    return {
      tier: 'voice',
      reason: f.channels === 1 ? 'mono (1 canal)' : `estéreo praticamente mono (side ${f.sideDelta} dB)`,
    };
  }
  return { tier: 'effect', reason: `estéreo com side audível (${f.sideDelta} dB)` };
}

function encodeArgs(item, tier) {
  const base = ['-y', '-v', 'error', '-i', sourcePath(item), '-vn', '-sn', '-dn', '-c:a', 'libopus', '-vbr', 'on', '-compression_level', '10'];
  if (tier === 'music') return [...base, '-b:a', `${musicKbps}k`, '-application', 'audio'];
  if (tier === 'effect') return [...base, '-b:a', `${effectKbps}k`, '-application', 'audio'];
  return [...base, '-ac', '1', '-b:a', `${voiceKbps}k`, '-application', 'voip', '-frame_duration', '60'];
}

function fmtMB(bytes) { return (bytes / 1048576).toFixed(1) + ' MB'; }

async function pool(items, worker) {
  let cursor = 0;
  let done = 0;
  const total = items.length;
  const runners = Array.from({ length: Math.min(concurrency, total || 1) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= total) return;
      try {
        await worker(items[i], i);
      } catch (e) {
        console.warn(`erro em ${items[i].id}: ${e?.message || e}`);
      }
      done++;
      if (done % 100 === 0 || done === total) console.log(`  ${done}/${total}`);
    }
  });
  await Promise.all(runners);
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let items = CATALOG.slice();
  if (only) items = items.filter((x) => x.source === only);
  if (limit) items = items.slice(0, limit);
  console.log(`Itens: ${items.length} | dry-run=${dryRun} | voz=${voiceKbps}k efeito=${effectKbps}k música=${musicKbps}k`);

  let features = {};
  try {
    const saved = JSON.parse(fs.readFileSync(FEATURES_FILE, 'utf8'));
    features = saved.features || {};
  } catch { /* primeira execução */ }

  const missing = items.filter((x) => forceFeatures || !features[x.id]);
  if (missing.length) {
    console.log(`Extraindo features de ${missing.length} sons...`);
    await pool(missing, async (item) => {
      const src = sourcePath(item);
      if (!fs.existsSync(src)) throw new Error('arquivo não encontrado: ' + src);
      features[item.id] = await extractFeatures(item);
    });
    features = Object.fromEntries(Object.entries(features).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(FEATURES_FILE, JSON.stringify({ generatedAt: new Date().toISOString(), features }, null, 2) + '\n', 'utf8');
  } else {
    console.log('Features em cache: reutilizando.');
  }

  const classified = items.map((item) => {
    const f = features[item.id];
    const c = classify(item, f);
    return { item, f, ...c };
  });
  const byTier = {};
  for (const c of classified) byTier[c.tier] = (byTier[c.tier] || 0) + 1;
  console.log('Classificação:', JSON.stringify(byTier));

  if (dryRun) {
    for (const c of classified.slice(0, 15)) console.log(`  [${c.tier}] ${c.item.title} — ${c.reason} (${c.f.channels}ch, side ${c.f.sideDelta}, sil ${c.f.silenceFrac})`);
    const examples = { voice: [], effect: [], music: [] };
    for (const c of classified) if (examples[c.tier].length < 8) examples[c.tier].push(c.item.title);
    console.log('Exemplos por grupo:', JSON.stringify(examples, null, 2));
    return;
  }

  // ---- conversão ----
  for (const tier of ['myinstants', 'medo-e-delirio']) fs.mkdirSync(path.join(OUT, tier), { recursive: true });
  const results = [];
  let totalOrig = 0;
  let totalOut = 0;
  let encodedCount = 0;
  let keptCount = 0;
  console.log('Convertendo...');
  await pool(classified, async (c) => {
    const { item, f, tier, reason } = c;
    const src = sourcePath(item);
    if (!fs.existsSync(src)) throw new Error('arquivo não encontrado: ' + src);
    const dir = path.join(OUT, item.source);
    fs.mkdirSync(dir, { recursive: true });
    const outPath = path.join(dir, `${item.id}.opus`);
    const args = encodeArgs(item, tier);
    const r = await run('ffmpeg', [...args, outPath], 300000);
    if (r.code !== 0) throw new Error('ffmpeg: ' + (r.err || '').slice(0, 200));
    const origSize = fs.statSync(src).size;
    const opusSize = fs.statSync(outPath).size;
    let decision = 'encoded';
    let finalSize = opusSize;
    if (opusSize >= origSize * keepRatio) {
      try { fs.unlinkSync(outPath); } catch { /* */ }
      decision = 'keep-original';
      finalSize = origSize;
    }
    results.push({
      id: item.id,
      title: item.title,
      source: item.source,
      collection: item.collection,
      author: item.author,
      type: item.type,
      tier,
      reason,
      decision,
      duration: f.duration,
      channelsIn: f.channels,
      channelsOut: tier === 'voice' ? 1 : f.channels,
      bitrateKbps: tier === 'voice' ? voiceKbps : tier === 'effect' ? effectKbps : musicKbps,
      application: tier === 'voice' ? 'voip' : 'audio',
      frameDurationMs: tier === 'voice' ? 60 : null,
      sideDelta: f.sideDelta,
      silenceFrac: f.silenceFrac,
      sourceBitrateKbps: f.sourceBitrateKbps,
      originalFile: path.relative(ROOT, src).replace(/\\/g, '/'),
      originalSize: origSize,
      opusFile: decision === 'encoded' ? path.relative(ROOT, outPath).replace(/\\/g, '/') : null,
      opusSize: decision === 'encoded' ? opusSize : null,
      finalSize,
      savingPct: +(((origSize - finalSize) / origSize) * 100).toFixed(1),
    });
    totalOrig += origSize;
    totalOut += finalSize;
    if (decision === 'encoded') encodedCount++; else keptCount++;
  });

  results.sort((a, b) => a.id.localeCompare(b.id));
  const summary = { generatedAt: new Date().toISOString(), policy: { voiceKbps, effectKbps, musicKbps, keepRatio, voice: 'mono, voip, 60ms', effect: 'canais originais, audio', music: 'canais originais, audio' }, totals: {}, byTier: {}, byDecision: {} };
  const add = (obj, key, r) => {
    const s = obj[key] || { count: 0, originalBytes: 0, finalBytes: 0, opusBytes: 0 };
    s.count++; s.originalBytes += r.originalSize; s.finalBytes += r.finalSize; s.opusBytes += r.opusSize || 0;
    obj[key] = s;
  };
  for (const r of results) { add(summary.byTier, r.tier, r); add(summary.byDecision, r.decision, r); }
  summary.totals = { count: results.length, originalBytes: totalOrig, finalBytes: totalOut, savingPct: +(((totalOrig - totalOut) / totalOrig) * 100).toFixed(1) };
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ summary, results }, null, 2) + '\n', 'utf8');

  const lines = [];
  lines.push('# Conversão adaptativa para Opus');
  lines.push('');
  lines.push(`Gerado em ${new Date().toISOString()}. Itens: ${results.length}.`);
  lines.push(`Original: ${fmtMB(totalOrig)} → Opus/mantidos: ${fmtMB(totalOut)} (−${summary.totals.savingPct}%). Codificados: ${encodedCount}; mantidos em MP3: ${keptCount}.`);
  lines.push('');
  lines.push('## Política');
  lines.push(`- **voice**: mono ou estéreo praticamente mono (side ≤ −15 dB) → Opus ${voiceKbps} kbps mono, VBR, \`-application voip\`, quadros de 60 ms.`);
  lines.push(`- **effect**: estéreo com side audível e sem indicação de música → Opus ${effectKbps} kbps, canais originais, \`-application audio\`.`);
  lines.push(`- **music**: \`type=MUSIC\` ou palavra musical no título/tags → Opus ${musicKbps} kbps, canais originais, \`-application audio\`.`);
  lines.push(`- **keep-original**: se o Opus ficasse ≥ ${keepRatio * 100}% do MP3 original, o MP3 foi mantido (sem perda extra de reencode).`);
  lines.push('');
  lines.push('## Por grupo');
  for (const [tier, s] of Object.entries(summary.byTier)) {
    lines.push(`| ${tier} | ${s.count} | ${fmtMB(s.originalBytes)} | ${fmtMB(s.finalBytes)} | ${(((s.originalBytes - s.finalBytes) / s.originalBytes) * 100).toFixed(1)}% |`);
  }
  lines.push('');
  lines.push('## Decisão');
  for (const [d, s] of Object.entries(summary.byDecision)) lines.push(`- ${d}: ${s.count} sons (${fmtMB(s.originalBytes)} originais, ${fmtMB(s.finalBytes)} finais)`);
  const kept = results.filter((r) => r.decision === 'keep-original');
  if (kept.length) {
    lines.push('');
    lines.push('## Mantidos como MP3 original');
    for (const r of kept.slice(0, 80)) lines.push(`- ${r.title} (${r.source}, ${fmtMB(r.originalSize)}; tier ${r.tier}: ${r.reason})`);
    if (kept.length > 80) lines.push(`- … e mais ${kept.length - 80}`);
  }
  fs.writeFileSync(path.join(OUT, 'report.md'), lines.join('\n') + '\n', 'utf8');
  console.log(`\nOriginal ${fmtMB(totalOrig)} → final ${fmtMB(totalOut)} (−${summary.totals.savingPct}%)`);
  console.log(`Codificados: ${encodedCount} | mantidos MP3: ${keptCount}`);
  console.log('Por tier:', JSON.stringify(Object.fromEntries(Object.entries(summary.byTier).map(([k, v]) => [k, { count: v.count, finalMB: +(v.finalBytes / 1048576).toFixed(1) }]))));
  if (kept.length) console.log('Mantidos originais (primeiros 12):', kept.slice(0, 12).map((r) => r.title).join(' | '));
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
