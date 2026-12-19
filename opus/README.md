# Conversão adaptativa para Opus

Esta pasta contém a biblioteca de áudios convertida do catálogo do SoundBoard (Myinstants Brasil + Medo e Delírio em Brasília) para **Opus**, com uma política adaptativa por conteúdo. O branch `opus` guarda esta conversão; o branch `main` continua só com os MP3 originais e o PWA inalterado.

## Resultado

- **2.718 sons** no catálogo original: **310,6 MB**.
- **2.606** convertidos para Opus (**112,3 MB** em arquivos `.opus`).
- **112** mantidos como MP3 original (**16,8 MB**) porque o Opus não ficaria pelo menos 8% menor (em geral fontes já de bitrate baixo) — evita reencode com perda sem ganho de espaço.
- **Total final: 129,1 MB (−58,4%)**.

| Grupo | Sons | Original | Final | Redução |
|---|---:|---:|---:|---:|
| `voice` | 2.228 | 196,2 MB | 68,5 MB | −65,1% |
| `effect` | 335 | 49,3 MB | 25,7 MB | −47,8% |
| `music` | 155 | 65,1 MB | 34,9 MB | −46,3% |

## Política

- **voice**: mono, ou estéreo com side ≤ −15 dB (efeito estéreo inaudível) e sem indicação de música → **Opus 48 kbps, mono, VBR, `-application voip`, `-frame_duration 60`**.
  - `voip` + quadros de 60 ms melhoram a fala em bitrate baixo; o downmix mono só acontece quando o canal side é desprezível.
- **effect**: estéreo com side audível e sem indicação musical → **Opus 64 kbps, canais originais, VBR, `-application audio`**.
- **music**: `type=MUSIC` (Medo e Delírio) ou palavra musical no título/tags → **Opus 96 kbps, canais originais, VBR, `-application audio`**.
- **keep-original**: se o arquivo Opus ficasse ≥ 92% do tamanho do MP3 original, o MP3 original é mantido (sem perda extra de reencode e sem ganho de espaço).

Essa política é ajustável por flags no script (`--voice-kbps`, `--effect-kbps`, `--music-kbps`).

## Estrutura

```
opus/
  myinstants/<id>.opus        # 2.606 convertidos (ids do catálogo)
  medo-e-delirio/<id>.opus
  manifest.json               # decisão, tier, bitrate, canais, tamanhos, arquivo original/opus
  features.json               # features extraídas (canais, side dB, silêncio, bitrate da fonte)
  report.md                   # resumo + lista dos 112 mantidos em MP3
```

Os **originais não foram substituídos**: continuam em `site/sounds/` (Myinstants, versionado no Git) e `medo-e-delirio-audios/` (Medo e Delírio, pasta local fora do Git). O áudio final de cada som é o `.opus` quando `decision = encoded`, ou o MP3 original quando `decision = keep-original`.

## Scripts

- [`tools/convert-to-opus.mjs`](../tools/convert-to-opus.mjs) — extrai features (ffprobe/ffmpeg), classifica, converte e gera `manifest.json`/`report.md`.
  - `node tools/convert-to-opus.mjs --dry-run` (só features + classificação)
  - `node tools/convert-to-opus.mjs` (conversão completa; reutiliza `features.json`)
- [`tools/build-opus-adaptive-samples.mjs`](../tools/build-opus-adaptive-samples.mjs) — gera a página de auditoria `samples/opus-adaptive/index.html` com exemplos de voz, efeito, música, caso de fronteira, caso duvidoso e mantido em MP3, com alternativas de bitrate/configuração.
- [`tools/build-codec-samples.mjs`](../tools/build-codec-samples.mjs) — página de comparação de codecs (`samples/codecs/index.html`), Opus vs AAC.

As páginas e os zips de exemplo ficam em `samples/` (não versionados; excluídos localmente via `.git/info/exclude`).

## Verificação

- Todos os 2.606 arquivos `.opus` foram abertos com `ffprobe`: codec `opus` e duração coerente. Exceção aparente: “Duardo” — o MP3 original tem duração de metadados errada (51,5 s) mas o áudio real decodifica ~15 s; o Opus também tem ~15 s.
- As features e os tamanhos reais estão em `manifest.json`/`features.json`; o total em disco confere com o manifesto.

## Próximo passo (não feito aqui)

Para o PWA e o app nativo passarem a usar Opus, ainda é preciso atualizar os catálogos (`site/data/sounds.json` e `native/ext/soundboard-native/assets/catalog.json`) com a extensão/URL e o tamanho de cada arquivo, mantendo os 112 `keep-original` em MP3, e publicar/mover os arquivos correspondentes. O app Android suporta Opus nativamente; no PWA, Chrome/Android tocam Opus (Safari/iPhone é mais restrito — nesse caso AAC seria mais seguro).
