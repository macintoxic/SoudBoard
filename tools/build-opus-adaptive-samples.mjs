#!/usr/bin/env node
/**
 * Página de escuta para auditar a conversão adaptativa (opus/manifest.json):
 * exemplos de voz, efeito, música, um caso de fronteira e um mantido em MP3,
 * cada um com o original e configurações alternativas (40/48/64/96/128 kbps, voip/audio, mono/estéreo).
 *
 * Uso: node tools/build-opus-adaptive-samples.mjs
 * Saída: samples/opus-adaptive/ e samples/opus-adaptive-demo.zip
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'samples', 'opus-adaptive');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'opus', 'manifest.json'), 'utf8'));
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'native/ext/soundboard-native/assets/catalog.json'), 'utf8'));
const byId = new Map(manifest.results.map((r) => [r.id, r]));
const catById = new Map(catalog.map((c) => [c.id, c]));

const V = {
  'opus-40k-mono-voip60': { label: 'Opus 40 kbps mono · voip · 60 ms', args: ['-ac', '1', '-c:a', 'libopus', '-b:a', '40k', '-vbr', 'on', '-compression_level', '10', '-application', 'voip', '-frame_duration', '60'], ext: 'opus' },
  'opus-48k-mono-voip60': { label: 'Opus 48 kbps mono · voip · 60 ms', args: ['-ac', '1', '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-compression_level', '10', '-application', 'voip', '-frame_duration', '60'], ext: 'opus' },
  'opus-64k-mono-audio': { label: 'Opus 64 kbps mono · audio · 20 ms', args: ['-ac', '1', '-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', '-compression_level', '10', '-application', 'audio'], ext: 'opus' },
  'opus-64k-keep': { label: 'Opus 64 kbps · canais originais · audio', args: ['-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', '-compression_level', '10', '-application', 'audio'], ext: 'opus' },
  'opus-96k-keep': { label: 'Opus 96 kbps · canais originais · audio', args: ['-c:a', 'libopus', '-b:a', '96k', '-vbr', 'on', '-compression_level', '10', '-application', 'audio'], ext: 'opus' },
  'opus-128k-keep': { label: 'Opus 128 kbps · canais originais · audio', args: ['-c:a', 'libopus', '-b:a', '128k', '-vbr', 'on', '-compression_level', '10', '-application', 'audio'], ext: 'opus' },
};

const EXAMPLES = [
  {
    key: 'voz-medo', id: 'medo-1255',
    note: 'Voz masculina (INSERT, estéreo praticamente mono). Configuração final: Opus 48 kbps mono voip 60 ms.',
    variants: ['opus-40k-mono-voip60', 'opus-48k-mono-voip60', 'opus-64k-mono-audio', 'opus-64k-keep'],
  },
  {
    key: 'voz-meme', id: 'voce-nao-tem-aura-559',
    note: 'Voz/meme do Myinstants (estéreo praticamente mono, sem pausas). Final: Opus 48 kbps mono voip 60 ms.',
    variants: ['opus-40k-mono-voip60', 'opus-48k-mono-voip60', 'opus-64k-mono-audio', 'opus-64k-keep'],
  },
  {
    key: 'efeito-faah', id: 'faaah-63455',
    note: 'Efeito curto com estéreo audível (side −7,8 dB). Final: Opus 64 kbps mantendo canais.',
    variants: ['opus-48k-mono-voip60', 'opus-64k-keep', 'opus-96k-keep'],
  },
  {
    key: 'duvidoso-sirene', id: '999-social-credit-siren-82729',
    note: 'Caso duvidoso: é uma sirene/efeito, mas o estéreo é praticamente mono e caiu no grupo “voz” (48k mono). Compare com 64k.',
    variants: ['opus-48k-mono-voip60', 'opus-64k-mono-audio', 'opus-64k-keep'],
  },
  {
    key: 'fronteira-efeito', id: 'ai-que-nao-sei-oque-cala-boca-91787',
    note: 'Caso de fronteira: side −14 dB (pouco acima do corte de −15 dB), por isso ficou como efeito a 64 kbps.',
    variants: ['opus-48k-mono-voip60', 'opus-64k-keep', 'opus-96k-keep'],
  },
  {
    key: 'musica', id: 'medo-1211',
    note: 'Música (type=MUSIC). Final: Opus 96 kbps mantendo canais.',
    variants: ['opus-64k-keep', 'opus-96k-keep', 'opus-128k-keep'],
  },
  {
    key: 'mantido-original', id: 'huss-huss-huss-phonk-96368',
    note: 'Mantido em MP3: o Opus de 96 kbps não ficaria pelo menos 8% menor que o original (fonte já era ~78 kbps).',
    variants: ['opus-96k-keep'],
  },
];

function localOriginal(item) {
  return item.source === 'myinstants'
    ? path.join(ROOT, 'site', 'sounds', item.fileName)
    : path.join(ROOT, 'medo-e-delirio-audios', item.fileName);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtKB = (n) => (n / 1024 >= 1024 ? (n / 1024 / 1024).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const pageSamples = [];
for (const ex of EXAMPLES) {
  const r = byId.get(ex.id);
  const item = catById.get(ex.id);
  if (!r || !item) { console.warn('exemplo não encontrado:', ex.id); continue; }
  const dir = path.join(OUT, ex.key);
  fs.mkdirSync(dir, { recursive: true });
  const src = localOriginal(item);
  const origName = 'original.mp3';
  fs.copyFileSync(src, path.join(dir, origName));
  const origSize = fs.statSync(path.join(dir, origName)).size;
  const variants = [{ key: 'original', label: 'MP3 original', file: `${ex.key}/${origName}`, size: origSize, final: false }];

  for (const vk of ex.variants) {
    const v = V[vk];
    const fileName = `${vk}.${v.ext}`;
    const dest = path.join(dir, fileName);
    const res = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vn', '-sn', '-dn', ...v.args, dest], { encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`ffmpeg ${ex.id} ${vk}: ${(res.stderr || '').slice(0, 200)}`);
    const size = fs.statSync(dest).size;
    // marca a variante que corresponde à decisão final do manifesto
    const finalTierMatch =
      (r.tier === 'voice' && vk === 'opus-48k-mono-voip60') ||
      (r.tier === 'effect' && vk === 'opus-64k-keep') ||
      (r.tier === 'music' && vk === 'opus-96k-keep');
    variants.push({ key: vk, label: v.label, file: `${ex.key}/${fileName}`, size, final: finalTierMatch && r.decision === 'encoded' });
  }

  pageSamples.push({
    ...ex,
    title: r.title,
    source: r.source,
    collection: r.collection,
    author: r.author,
    type: r.type,
    tier: r.tier,
    decision: r.decision,
    reason: r.reason,
    sideDelta: r.sideDelta,
    channelsIn: r.channelsIn,
    originalSize: origSize,
    finalSize: r.finalSize,
    savingPct: r.savingPct,
    variants,
  });
  console.log(`${ex.key}: ${r.title} (${(origSize / 1024).toFixed(0)} KB) — ${variants.slice(1).map((v) => `${v.key}=${(v.size / 1024).toFixed(1)}KB${v.final ? ' [final]' : ''}`).join(', ')}`);
}

fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({ samples: pageSamples }, null, 2) + '\n', 'utf8');

const sections = pageSamples.map((s) => {
  const rows = s.variants.map((v) => {
    const saving = ((s.originalSize - v.size) / s.originalSize) * 100;
    const savingTxt = saving >= 0 ? `−${saving.toFixed(0)}%` : `+${Math.abs(saving).toFixed(0)}%`;
    const cls = saving >= 0 ? 'good' : 'bad';
    const badge = v.final ? ' <span class="final">config final</span>' : '';
    return `
      <div class="row">
        <div class="meta">
          <div class="vname">${esc(v.label)}${badge}</div>
          <div class="vsub">${fmtKB(v.size)} <span class="${cls}">(${savingTxt})</span></div>
        </div>
        <audio controls preload="none" src="${esc(v.file)}"></audio>
      </div>`;
  }).join('');
  const srcLabel = s.source === 'myinstants' ? 'Myinstants Brasil' : 'Medo e Delírio em Brasília';
  return `
  <section class="sample">
    <div class="shead">
      <div>
        <h2>${esc(s.title)}</h2>
        <p>${esc(srcLabel)}${s.author ? ' · ' + esc(s.author) : ''}${s.type ? ' · ' + esc(s.type) : ''} · tier <b>${esc(s.tier)}</b> (${esc(s.reason)})</p>
      </div>
      <div class="badge">original ${fmtKB(s.originalSize)} → final ${fmtKB(s.finalSize)} (${s.savingPct >= 0 ? '−' : '+'}${Math.abs(s.savingPct)}%) · ${s.decision}</div>
    </div>
    <p class="note">${esc(s.note)}</p>
    <div class="rows">${rows}</div>
  </section>`;
}).join('');

const totals = manifest.summary.totals;
const byTier = manifest.summary.byTier;
const tierRows = Object.entries(byTier).map(([k, v]) => `<tr><td>${k}</td><td>${v.count}</td><td>${(v.originalBytes / 1048576).toFixed(1)} MB</td><td>${(v.finalBytes / 1048576).toFixed(1)} MB</td><td>−${(((v.originalBytes - v.finalBytes) / v.originalBytes) * 100).toFixed(1)}%</td></tr>`).join('');

const html = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>SoundBoard · auditoria da conversão adaptativa para Opus</title>
<style>
  :root { color-scheme: dark; --bg:#0b0d13; --panel:#151925; --border:rgba(255,255,255,.09); --text:#f2f4f8; --muted:#8d96a8; --accent:#8b7bff; --green:#6ee7a8; --red:#ff8b8b; }
  * { box-sizing: border-box; }
  body { margin:0; background: radial-gradient(900px 500px at 85% -10%, rgba(139,123,255,.16), transparent 60%), var(--bg); color:var(--text); font-family: ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif; padding: 24px 16px 60px; }
  .wrap { max-width: 1000px; margin: 0 auto; }
  h1 { font-size: 24px; margin: 0 0 6px; letter-spacing: -.02em; }
  .lead { color: var(--muted); font-size: 14px; line-height: 1.5; margin: 0 0 18px; }
  .lead b { color: #cdd3df; font-weight: 600; }
  table { width:100%; border-collapse: collapse; margin: 10px 0 24px; font-size: 13px; background: var(--panel); border:1px solid var(--border); border-radius: 12px; overflow:hidden; }
  th, td { text-align:left; padding: 9px 12px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  tr:last-child td { border-bottom: 0; }
  .sample { background: var(--panel); border: 1px solid var(--border); border-radius: 16px; padding: 18px; margin: 16px 0; }
  .shead { display:flex; justify-content:space-between; gap:12px; align-items:flex-start; flex-wrap:wrap; margin-bottom: 6px; }
  .shead h2 { font-size: 17px; margin:0 0 4px; }
  .shead p { margin:0; color: var(--muted); font-size: 12.5px; line-height: 1.4; }
  .shead p b { color: #cfc8ff; }
  .badge { font-size: 12px; color: #cfc8ff; background: rgba(139,123,255,.15); border: 1px solid rgba(139,123,255,.35); border-radius: 999px; padding: 5px 10px; white-space: nowrap; }
  .note { margin: 4px 0 12px; color: #aab2c2; font-size: 12.5px; line-height: 1.45; }
  .rows { display:flex; flex-direction:column; gap: 8px; }
  .row { display:grid; grid-template-columns: minmax(220px, 1fr) minmax(220px, 330px); gap: 12px; align-items:center; padding: 9px 12px; border-radius: 12px; background: rgba(255,255,255,.028); border: 1px solid rgba(255,255,255,.05); }
  .vname { font-size: 13.5px; font-weight: 650; }
  .vsub { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
  .final { font-size: 10.5px; font-weight: 700; color: #0b0d13; background: var(--green); border-radius: 999px; padding: 1px 7px; margin-left: 6px; }
  .good { color: var(--green); }
  .bad { color: var(--red); }
  audio { width: 100%; height: 34px; }
  @media (max-width: 680px) { .row { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<div class="wrap">
  <h1>SoundBoard · auditoria da conversão adaptativa (Opus)</h1>
  <p class="lead">A biblioteca inteira foi convertida com uma política adaptativa e ficou de <b>${(totals.originalBytes / 1048576).toFixed(1)} MB para ${(totals.finalBytes / 1048576).toFixed(1)} MB (−${totals.savingPct}%)</b>. Abaixo estão exemplos de cada grupo para ouvir o resultado e comparar com alternativas. O rótulo verde <span class="final">config final</span> marca a variante usada na biblioteca convertida.</p>
  <table>
    <thead><tr><th>Grupo</th><th>Sons</th><th>Original</th><th>Final</th><th>Redução</th></tr></thead>
    <tbody>${tierRows}</tbody>
  </table>
  ${sections}
  <p class="lead" style="margin-top:22px">
    Política: <b>voice</b> = mono ou estéreo praticamente mono (side ≤ −15 dB) → Opus 48 kbps mono, VBR, <code>-application voip</code>, quadros de 60 ms. <b>effect</b> = estéreo com side audível e sem indicação musical → Opus 64 kbps, canais originais, <code>-application audio</code>. <b>music</b> = <code>type=MUSIC</code> ou palavra musical no título/tags → Opus 96 kbps, canais originais. Se o Opus ficasse ≥ 92% do tamanho do MP3 original, o MP3 era mantido (<b>keep-original</b>; 112 sons).
    Os originais continuam separados em <code>site/sounds/</code> e <code>medo-e-delirio-audios/</code>; a conversão está em <code>opus/</code>.
  </p>
</div>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, 'index.html'), html, 'utf8');

const zipPath = path.join(ROOT, 'samples', 'opus-adaptive-demo.zip');
const zip = spawnSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${OUT}/*' -DestinationPath '${zipPath}' -CompressionLevel Optimal -Force`], { encoding: 'utf8' });
if (zip.status !== 0) console.warn('zip falhou:', zip.stderr);
console.log('HTML:', path.join(OUT, 'index.html'));
console.log('ZIP:', zipPath, fs.existsSync(zipPath) ? `${(fs.statSync(zipPath).size / 1024 / 1024).toFixed(2)} MB` : '');
