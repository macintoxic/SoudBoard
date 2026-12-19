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

## App nativo Android (MVP em NSH)

Em [`native/`](native) há um MVP do app feito com [NSH (Native Shell)](https://github.com/longbridge/nsh): UI em TSX renderizada com views nativas Android. Ele tem o mesmo visual escuro do PWA:

![MVP nativo rodando no celular](docs/nsh-mvp.png)

- 34 sons curtos (≤ 5 s) do catálogo do PWA embutidos no APK, tocados com `Sound` (SoundPool no Android);
- busca por tags, chips de tags e filtro “♥ Favoritos”;
- tocar/parar no mesmo botão e o destaque volta ao normal quando o som termina;
- favoritos persistidos no `Storage` do NSH (sobrevivem a fechar/abrir o app);
- `<List>` nativo virtualizado (grid de 3 colunas no celular);
- “+ Adicionar”, compartilhar, editar e remover ainda são placeholders desta primeira etapa.

Metadados ainda vêm de [`native/src/catalog.ts`](native/src/catalog.ts) (gerado a partir do `site/data/sounds.json`); SQLite + edição/adição/compartilhamento entram na próxima etapa (crate Rust em `ext/`).

Pré-requisitos: NSH (`nsh`), Android SDK com `platforms;android-35`, `build-tools` e `platform-tools`, e um aparelho/emulador (Android 8+). Neste PC o SDK foi montado em `C:\Users\macin\tools\android\sdk` (junctions para os componentes já baixados), com `ANDROID_HOME`/`ANDROID_SDK_ROOT` configurados no usuário; o `nsh` ficou em `%LOCALAPPDATA%\nsh\bin`.

```powershell
cd native
nsh check
nsh package --target android --run   # compila, instala e abre no aparelho via adb
```

O APK fica em `native/.nsh/out/SoundBoard.apk` (assinado com a debug key). O app instalado no aparelho de teste tem o id `com.macintoxic.soundboard`.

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
native/                   → MVP do app nativo em NSH (App.tsx + catálogo curto + 34 MP3s)
docs/nsh-mvp.png          → captura do MVP nativo rodando no aparelho
```

## Observações

- Os áudios e títulos do catálogo pertencem aos criadores/Myinstants e foram baixados para uso pessoal no soundboard. Respeite os direitos ao compartilhar ou publicar.
- A busca por tags usa normalização NFD (remove acentos) e caixa baixa; `WhatsApp`, `whatsapp` e `Whatsápp` encontram as mesmas tags.
- Seus sons adicionados ficam no navegador/aparelho (IndexedDB), não vão para o repositório. Limpar os dados do site remove esses sons adicionados.
