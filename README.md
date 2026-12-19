# SoundBoard

Soundboard instalável (PWA) com botões de som, busca por **tags**, lista com **scroll virtual**, compartilhamento pelo menu do celular e botões que você pode adicionar ou remover. Funciona offline depois de instalado e foi feito para usar principalmente no Android.

O catálogo inicial tem **1.431 sons** baixados da listagem **"Bombando em Brasil"** do [Myinstants](https://www.myinstants.com/pt/index/br/) (todas as 50 páginas; os 59 sons com "estourado" no nome/metadados foram ignorados) para dentro do projeto (`site/sounds/`), cerca de 188 MB de áudios.

## Funcionalidades

- **Busca por tags** (não pelo título): sem diferenciar maiúsculas/acentos; várias tags = todas precisam bater (ex.: `grito meme`). As tags de cada som ficam visíveis no cartão e no `title` (ao passar o mouse).
- **Lista em ordem alfabética** (locale `pt-BR`) com **virtual scroll**: só as linhas visíveis (mais uma pequena margem de pré-renderização) ficam no DOM, então dá para crescer o catálogo sem travar.
- **Tocar / parar no mesmo botão**: toca ao tocar; tocar de novo enquanto toca para o som. Só um som toca por vez; tocar em outro botão troca o som.
- **Compartilhar áudio**: botão de compartilhar usa o menu nativo do Android (`navigator.share` com o arquivo `.mp3`). Se o navegador não suportar compartilhar arquivos, o áudio é baixado como alternativa.
- **Favoritos**: botão ♥ em cada cartão marca/desmarca o som; o chip "♥ Favoritos" na barra de tags filtra a lista (pode combinar com a busca por tags). Os favoritos ficam salvos no aparelho (`localStorage`).
- **Editar dados**: botão de lápis abre um diálogo para mudar título e tags. Em sons do catálogo a alteração fica salva como ajuste local (`localStorage`); em sons adicionados por você o registro é atualizado no IndexedDB. "Restaurar sons padrão" também desfaz essas edições nos sons do catálogo (os favoritos permanecem).
- **Adicionar botão**: escolhe um áudio do aparelho, define título e tags. O arquivo fica salvo no navegador (IndexedDB) e funciona offline.
- **Remover botão**: qualquer botão pode ser removido, com **Desfazer** no aviso. Sons padrão removidos podem ser restaurados pelo link "Restaurar sons padrão"; sons adicionados por você são apagados do aparelho (a menos que você clique em Desfazer na hora).
- **PWA offline**: service worker guarda a página, o catálogo e cada áudio depois que ele é tocado ou compartilhado (cache sob demanda, sem baixar o catálogo inteiro na instalação); instalável na tela inicial pelo Chrome.
- Sem dependências, sem build: HTML + CSS + JavaScript puro.

## Rodar localmente

```bash
npm run dev
# ou: node tools/serve.mjs 4173
```

Abra http://localhost:4173/. No PC dá para testar tocar/parar, busca, adicionar, remover, etc. (o service worker também funciona em `localhost`). O botão "Instalar" aparece quando o Chrome considerar o app instalável.

## Publicar no GitHub Pages

O workflow [`.github/workflows/pages.yml`](.github/workflows/pages.yml) já está pronto: ele publica a pasta `site/` a cada push na branch `main`.

1. Crie um repositório no GitHub e envie este projeto para a branch `main`:
   ```bash
   git init
   git add .
   git commit -m "SoundBoard PWA"
   git branch -M main
   git remote add origin https://github.com/SEU_USUARIO/SEU_REPO.git
   git push -u origin main
   ```
2. No GitHub, abra **Settings → Pages → Build and deployment** e escolha **Source: GitHub Actions**.
3. Aguarde o workflow "Publicar no GitHub Pages" terminar. A URL fica `https://SEU_USUARIO.github.io/SEU_REPO/`.

Todos os caminhos do app são relativos (`./`), então ele funciona tanto na raiz de um domínio quanto em um subdiretório do GitHub Pages.

## Usar no Android

1. Abra a URL publicada (HTTPS) no **Chrome**.
2. Menu **⋮ → Instalar app** (ou **Adicionar à tela inicial**). O app aparece com ícone próprio e abre em tela cheia.
3. Toque em um botão para tocar; toque de novo para parar.
4. Toque no ícone de **compartilhar** do cartão para mandar o áudio para WhatsApp, Telegram, etc. A primeira vez pode pedir para o Android confirmar.

> Instalação e compartilhamento de arquivos precisam de HTTPS (ou `localhost`). O GitHub Pages já fornece HTTPS. Testar por IP da rede local em HTTP não habilita service worker nem compartilhamento nativo.

## Como as tags funcionam

Cada som em `site/data/sounds.json` tem `title`, `tags`, `file`, `color`, `source`, etc. A busca lê **somente `tags`**.

- Nos sons padrão, as tags vêm de três lugares: a lista curada em [`tools/curated-tags.json`](tools/curated-tags.json) (para um subconjunto de sons), as hashtags da página de cada som no Myinstants e as palavras do título (sem acentos e sem conectivos como "de", "do", "e"). Ex.: "FAAAH" tem `grito`, `susto`, `meme`, `faaah`, `brasil`...
- Sons com "estourad" (estourado, estourada, estourados...) no título, id, nome do arquivo, tags, hashtags, descrição ou criador são ignorados pelo script e removidos do catálogo/arquivos.
- Nos sons adicionados pelo usuário valem as tags digitadas no formulário (separadas por vírgula). Se o campo ficar vazio, as palavras do título viram tags.
- A busca não lê o título diretamente: o título é só o rótulo exibido no cartão (palavras do título entram como tags apenas quando o som é cadastrado sem tags, ou no catálogo padrão).

## Adicionar mais sons do Myinstants

O script `tools/scrape.mjs` baixa os áudios, extrai título/cor/hashtags e monta o `site/data/sounds.json`. Exemplos:

```bash
# mais páginas de "Bombando em Brasil" (36 por página)
node tools/scrape.mjs --pages 3

# uma categoria (memes, whatsapp audios, viral, games, sound effects, ...)
node tools/scrape.mjs --url "https://www.myinstants.com/pt/categories/memes/" --pages 3
```

Opções: `--url`, `--pages`, `--force` (baixa de novo áudios existentes), `--no-instant` (não abre a página individual para pegar hashtags).

- Os metadados são mesclados por `id`, então rodar de novo não apaga os sons já baixados, e páginas vazias/404 encerram a varredura automaticamente.
- Sons com "estourad" no nome/metadados são pulados; se já estavam no catálogo, são removidos e seus arquivos são apagados.
- Para melhorar a busca de sons novos, adicione tags em `tools/curated-tags.json` usando o `id` do som como chave e rode o script de novo.
- **Importante:** o service worker guarda o app + `data/sounds.json` em cache com um nome de versão, e os áudios entram no cache quando são tocados/compartilhados. Depois de mudar o catálogo ou qualquer arquivo do app, incremente `VERSION` em `site/sw.js` (ex.: `v4` → `v5`) para o cache offline ser renovado.

## App nativo Android (NSH)

Em [`native/`](native) está o app nativo feito com [NSH (Native Shell)](https://github.com/longbridge/nsh): UI em TSX com views nativas Android e um crate Rust próprio para o banco SQLite.

![App nativo com o catálogo completo](docs/nsh-native.png)
![Filtro Medo e Delírio](docs/nsh-medo.png)

- **Metadados em SQLite** (`native/ext/soundboard-native`, `rusqlite` com SQLite embutido): 2.718 sons = 1.431 do Myinstants Brasil + 1.287 do Medo e Delírio em Brasília. O áudio continua em arquivo; o banco guarda título, tags, favorito, edições, se está removido e os dados de origem.
- **Medo e Delírio identificado nos metadados**: `source: "medo-e-delirio"`, `collection: "Medo e Delírio em Brasília"`, `author`, `type` (`INSERT`/`MUSIC`), além da tag `medo e delirio` em todos; o chip “🎙 Medo e Delírio” filtra a lista e a linha de tags do cartão começa com `medo e delirio · podcast · …`.
- **Busca por tags**, filtro “♥ Favoritos” (persistido no banco), **editar título/tags**, **remover** botões (padrões ficam escondidos) e **⟲ Restaurar** padrões (mantém favoritos e sons adicionados).
- **+ Adicionar**: escolhe um áudio (até 8 MB) pelo seletor do Android, salva em `dataDir/custom/` e registra no SQLite.
- **Compartilhar**: botão usa o Share nativo do NSH (`nsh-extra`), baixando o áudio para o cache local antes.
- **Reprodução**: `Sound` (SoundPool) para clipes ≤ 4,9 s e ≤ 8 MB; `AudioPlayer` (MediaPlayer) para os maiores. O áudio é baixado sob demanda das fontes públicas (Myinstants no GitHub Pages; Medo e Delírio em `sidroniolima.com.br`), fica em cache em `dataDir/audio/` e funciona offline depois de tocado.
- **Lista virtualizada nativa** (`<List>`), 3/4/6 colunas conforme a largura, e tocar/parar no mesmo botão.

Limitações atuais: arquivos > 8 MB não entram no cache local (tocam online via `AudioPlayer`, mas não dá para compartilhá-los); “adicionar” aceita até 8 MB; ainda não há “baixar todos”; iOS não foi compilado (exige macOS/Xcode).

Pré-requisitos: NSH (`nsh`), Android SDK com `platforms;android-35`, `build-tools`, `platform-tools` e NDK, JDK 17, Rust com os alvos Android (`rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android`). Neste PC: SDK em `C:\Users\macin\tools\android\sdk`, NDK `29.0.14206865`, JDK 17 em `C:\Users\macin\tools\jdk17`, `nsh` em `%LOCALAPPDATA%\nsh\bin`.

```powershell
$env:ANDROID_HOME = "$env:USERPROFILE\tools\android\sdk"
$env:ANDROID_NDK_HOME = "$env:ANDROID_HOME\ndk\29.0.14206865"
$env:JAVA_HOME = "$env:USERPROFILE\tools\jdk17"
$ndkBin = "$env:ANDROID_NDK_HOME\toolchains\llvm\prebuilt\windows-x86_64\bin"
$env:PATH = "$ndkBin;$env:PATH"; $env:LIBCLANG_PATH = $ndkBin  # bindgen do quickjs usa o libclang do NDK
cd native
nsh check
nsh package --target android --abi arm64-v8a --run   # compila, instala e abre no aparelho via adb
```

O primeiro build Rust para Android demora alguns minutos (compila o runtime NSH + SQLite para o ABI); depois fica em cache. O APK fica em `native/.nsh/out/SoundBoard.apk` (debug key). O app instalado no aparelho de teste tem o id `com.macintoxic.soundboard`. Para regerar o catálogo embutido (metadados + durações) a partir do `site/data/sounds.json` e da pasta `medo-e-delirio-audios/`: `node tools/build-native-catalog.mjs`.

## Estrutura

```
site/                     → o PWA (é isso que vai para o GitHub Pages)
  index.html
  styles.css
  app.js                  → lista virtual, busca por tags, áudio, IndexedDB, share
  sw.js                   → cache offline (shell + catálogo + áudios tocados)
  manifest.webmanifest
  favicon.svg
  icons/                  → ícones 192/512, maskable e apple-touch
  data/sounds.json        → catálogo + tags
  sounds/                 → áudios .mp3 baixados
tools/
  scrape.mjs              → baixa/atualiza sons do Myinstants
  curated-tags.json       → tags extras por id de som
  serve.mjs               → servidor local (sem dependências)
  make-icons.py           → gera os ícones com Pillow (opcional)
.github/workflows/pages.yml → deploy automático no GitHub Pages
native/                   → app nativo em NSH (App.tsx, ext/soundboard-native com SQLite, catálogo JSON)
  ext/soundboard-native/  → crate Rust: banco SQLite + seed do catálogo (assets/catalog.json)
docs/nsh-native.png       → captura do app nativo com o catálogo completo
docs/nsh-medo.png         → captura do filtro Medo e Delírio
tools/build-native-catalog.mjs → gera o catálogo embutido no app nativo (com ffprobe)
```

## Observações

- Os áudios e títulos do catálogo pertencem aos criadores/Myinstants e foram baixados para uso pessoal no soundboard. Respeite os direitos ao compartilhar ou publicar.
- A busca por tags usa normalização NFD (remove acentos) e caixa baixa; `WhatsApp`, `whatsapp` e `Whatsápp` encontram as mesmas tags.
- Seus sons adicionados ficam no navegador/aparelho (IndexedDB), não vão para o repositório. Limpar os dados do site remove esses sons adicionados.
