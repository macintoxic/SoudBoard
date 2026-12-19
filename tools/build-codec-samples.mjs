#!/usr/bin/env node
/**
 * Gera exemplos de transcodificação (MP3 original -> Opus / AAC em várias configurações)
 * para comparar tamanho e qualidade, e uma página HTML para ouvir cada versão.
 *
 * Uso: node tools/build-codec-samples.mjs
 * Saída: samples/codecs/ (áudios + index.html + manifest.json) e samples/codecs-demo.zip
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'samples', 'codecs');
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'native/ext/soundboard-native/assets/catalog.json'), 'utf8'));

const SOURCES = [
  { key: 'voz-curta', id: 'arrogante-neymar-13258', label: 'Voz curta (Myinstants)' },
  { key: 'voz-meme', id: 'voce-nao-tem-aura-559', label: 'Voz / meme (Myinstants)' },
  { key: 'medo-insert', id: 'medo-1255', label: 'Medo e Delírio · INSERT' },
  { key: 'musica', id: 'medo-1211', label: 'Medo e Delírio · MUSIC' },
];

const VARIANTS = [
  { key: 'opus-24k-mono', label: 'Opus 24 kbps mono', args: ['-ac', '1', '-c:a', 'libopus', '-b:a', '24k', '-vbr', 'on'], ext: 'opus' },
  { key: 'opus-32k-mono', label: 'Opus 32 kbps mono', args: ['-ac', '1', '-c:a', 'libopus', '-b:a', '32k', '-vbr', 'on'], ext: 'opus' },
  { key: 'opus-48k-mono', label: 'Opus 48 kbps mono', args: ['-ac', '1', '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on'], ext: 'opus' },
  { key: 'opus-64k-keep', label: 'Opus 64 kbps (canais originais)', args: ['-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on'], ext: 'opus' },
  { key: 'opus-96k-keep', label: 'Opus 96 kbps (canais originais)', args: ['-c:a', 'libopus', '-b:a', '96k', '-vbr', 'on'], ext: 'opus' },
  { key: 'aac-48k-mono', label: 'AAC 48 kbps mono', args: ['-ac', '1', '-c:a', 'aac', '-b:a', '48k'], ext: 'm4a' },
  { key: 'aac-64k-mono', label: 'AAC 64 kbps mono', args: ['-ac', '1', '-c:a', 'aac', '-b:a', '64k'], ext: 'm4a' },
  { key: 'aac-96k-keep', label: 'AAC 96 kbps (canais originais)', args: ['-c:a', 'aac', '-b:a', '96k'], ext: 'm4a' },
  { key: 'aac-128k-keep', label: 'AAC 128 kbps (canais originais)', args: ['-c:a', 'aac', '-b:a', '128k'], ext: 'm4a' },
];

function localPath(item) {
  return item.source === 'myinstants'
    ? path.join(ROOT, 'site', 'sounds', item.fileName)
    : path.join(ROOT, 'medo-e-delirio-audios', item.fileName);
}

function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,channels,sample_rate,bit_rate:format=duration,size', '-of', 'json', file], { encoding: 'utf8' });
  try {
    const data = JSON.parse(r.stdout);
    const s = data.streams[0] || {};
    return {
      codec: s.codec_name || null,
      channels: s.channels || null,
      sampleRate: s.sample_rate ? Number(s.sample_rate) : null,
      duration: data.format?.duration ? Number(data.format.duration) : null,
      size: data.format?.size ? Number(data.format.size) : fs.statSync(file).size,
    };
  } catch {
    return { codec: null, channels: null, sampleRate: null, duration: null, size: fs.statSync(file).size };
  }
}

function convert(src, args, ext, dest) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vn', '-sn', '-dn', ...args, dest], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg falhou (${path.basename(dest)}): ${(r.stderr || '').slice(0, 300)}`);
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const manifest = { generatedAt: new Date().toISOString(), samples: [] };

for (const srcDef of SOURCES) {
  const item = catalog.find((x) => x.id === srcDef.id);
  if (!item) throw new Error('Som não encontrado no catálogo: ' + srcDef.id);
  const src = localPath(item);
  if (!fs.existsSync(src)) throw new Error('Arquivo local não encontrado: ' + src);
  const dir = path.join(OUT, srcDef.key);
  fs.mkdirSync(dir, { recursive: true });

  const originalName = 'original.mp3';
  fs.copyFileSync(src, path.join(dir, originalName));
  const originalProbe = probe(path.join(dir, originalName));

  const variants = [{
    key: 'original',
    label: 'Original MP3',
    file: `${srcDef.key}/${originalName}`,
    ...originalProbe,
  }];

  for (const v of VARIANTS) {
    const fileName = `${v.key}.${v.ext}`;
    const dest = path.join(dir, fileName);
    convert(src, v.args, v.ext, dest);
    const p = probe(dest);
    variants.push({
      key: v.key,
      label: v.label,
      file: `${srcDef.key}/${fileName}`,
      ...p,
    });
  }

  const origSize = variants[0].size;
  for (const v of variants) {
    v.savingPct = +(((origSize - v.size) / origSize) * 100).toFixed(1);
    if (!v.duration) v.duration = originalProbe.duration;
  }

  manifest.samples.push({
    key: srcDef.key,
    label: srcDef.label,
    title: item.title,
    source: item.source,
    collection: item.collection,
    author: item.author,
    type: item.type,
    originalDuration: originalProbe.duration,
    originalSize: origSize,
    variants,
  });
  console.log(`${srcDef.key}: ${item.title} (${originalProbe.duration?.toFixed(1)}s, ${(origSize / 1024).toFixed(0)} KB) — ` +
    variants.slice(1).map((v) => `${v.key}=${(v.size / 1024).toFixed(0)}KB`).join(', '));
}

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtKB = (n) => (n >= 1024 * 1024 ? (n / 1024 / 1024).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB');

const sections = manifest.samples.map((s) => {
  const rows = s.variants.map((v) => {
    const saving = v.savingPct >= 0 ? `−${v.savingPct}%` : `+${Math.abs(v.savingPct)}%`;
    const savingClass = v.savingPct >= 0 ? 'good' : 'bad';
    const chan = v.channels === 1 ? 'mono' : v.channels === 2 ? 'estéreo' : `${v.channels ?? '?'} canais`;
    return `
      <div class="row">
        <div class="meta">
          <div class="vname">${esc(v.label)}</div>
          <div class="vsub">${esc(v.codec || '')} · ${chan} · ${fmtKB(v.size)} <span class="${savingClass}">(${saving})</span></div>
        </div>
        <audio controls preload="none" src="${esc(v.file)}"></audio>
      </div>`;
  }).join('');
  const meta = [s.source === 'myinstants' ? 'Myinstants Brasil' : 'Medo e Delírio em Brasília', s.author, s.type].filter(Boolean).join(' · ');
  return `
  <section class="sample">
    <div class="shead">
      <div>
        <h2>${esc(s.title)}</h2>
        <p>${esc(meta)}</p>
      </div>
      <div class="badge">${(s.originalDuration || 0).toFixed(1)} s · original ${fmtKB(s.originalSize)}</div>
    </div>
    <div class="rows">${rows}</div>
  </section>`;
}).join('');

const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SoundBoard · comparar Opus e AAC</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d13; --panel:#151925; --border:rgba(255,255,255,.09); --text:#f2f4f8; --muted:#8d96a8; --accent:#8b7bff; --green:#6ee7a8; --red:#ff8b8b; }
  * { box-sizing: border-box; }
  body { margin:0; background: radial-gradient(900px 500px at 85% -10%, rgba(139,123,255,.16), transparent 60%), var(--bg); color:var(--text); font-family: ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif; padding: 24px 16px 60px; }
  .wrap { max-width: 980px; margin: 0 auto; }
  h1 { font-size: 24px; margin: 0 0 6px; letter-spacing: -.02em; }
  .lead { color: var(--muted); font-size: 14px; line-height: 1.5; margin: 0 0 22px; }
  .lead b { color: #cdd3df; font-weight: 600; }
  .sample { background: var(--panel); border: 1px solid var(--border); border-radius: 16px; padding: 18px; margin: 16px 0; }
  .shead { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; flex-wrap:wrap; margin-bottom: 10px; }
  .shead h2 { font-size: 17px; margin:0 0 4px; }
  .shead p { margin:0; color: var(--muted); font-size: 12.5px; }
  .badge { font-size: 12px; color: #cfc8ff; background: rgba(139,123,255,.15); border: 1px solid rgba(139,123,255,.35); border-radius: 999px; padding: 5px 10px; white-space: nowrap; }
  .rows { display:flex; flex-direction:column; gap: 8px; }
  .row { display:grid; grid-template-columns: minmax(190px, 1fr) minmax(220px, 330px); gap: 12px; align-items:center; padding: 9px 12px; border-radius: 12px; background: rgba(255,255,255,.028); border: 1px solid rgba(255,255,255,.05); }
  .vname { font-size: 13.5px; font-weight: 650; }
  .vsub { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
  .good { color: var(--green); }
  .bad { color: var(--red); }
  audio { width: 100%; height: 34px; }
  @media (max-width: 680px) { .row { grid-template-columns: 1fr; } }
  .note { font-size: 12px; color: var(--muted); line-height: 1.55; margin-top: 22px; }
  code { background: rgba(255,255,255,.07); padding: 1px 5px; border-radius: 5px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>SoundBoard · comparar Opus e AAC</h1>
  <p class="lead">Cada som aparece no <b>MP3 original</b> e nas mesmas conversões em <b>Opus</b> (libopus VBR) e <b>AAC-LC</b> (encoder nativo do ffmpeg), com o tamanho real do arquivo e a variação em relação ao original. Toque em ▶ em cada linha para comparar. Gerado em ${new Date(manifest.generatedAt).toLocaleString('pt-BR')}.</p>
  ${sections}
  <p class="note">
    Os arquivos foram transcodificados a partir do MP3 original (reencode: perda dupla), com duração completa de cada som.
    “Canais originais” mantém estéreo quando a origem é estéreo; “mono” faz downmix para um canal.
    Opus toca no Chrome/Android modernos; AAC (.m4a) tem a compatibilidade mais ampla (incluindo iPhone/Safari).
    No Android, os arquivos Opus podem ir em contêiner Ogg (<code>.opus</code>); os AAC aqui estão em <code>.m4a</code>.
  </p>
</div>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, 'index.html'), html, 'utf8');

// zip
const zipPath = path.join(ROOT, 'samples', 'codecs-demo.zip');
const zip = spawnSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${OUT}/*' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`], { encoding: 'utf8' });
if (zip.status !== 0) console.warn('zip falhou:', zip.stderr);
console.log('HTML:', path.join(OUT, 'index.html'));
console.log('ZIP:', zipPath, fs.existsSync(zipPath) ? `(${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(2)} MB)` : '');
