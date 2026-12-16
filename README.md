# SoundBoard

Soundboard instalável (PWA) com botões de som, busca por **tags**, lista com **scroll virtual**, compartilhamento pelo menu do celular e botões que você pode adicionar ou remover. Funciona offline depois de instalado e foi feito para usar principalmente no Android.

Começa com 36 sons da página **"Bombando em Brasil"** do [Myinstants](https://www.myinstants.com/pt/index/br/) baixados para dentro do projeto (`site/sounds/`).

## Funcionalidades

- **Busca por tags** (não pelo título): sem diferenciar maiúsculas/acentos; várias tags = todas precisam bater (ex.: `grito meme`). As tags de cada som ficam visíveis no cartão e no `title` (ao passar o mouse).
- **Lista em ordem alfabética** (locale `pt-BR`) com **virtual scroll**: só as linhas visíveis (mais uma pequena margem de pré-renderização) ficam no DOM, então dá para crescer o catálogo sem travar.
- **Tocar / parar no mesmo botão**: toca ao tocar; tocar de novo enquanto toca para o som. Só um som toca por vez; tocar em outro botão troca o som.
- **Compartilhar áudio**: botão de compartilhar usa o menu nativo do Android (`navigator.share` com o arquivo `.mp3`). Se o navegador não suportar compartilhar arquivos, o áudio é baixado como alternativa.
- **Adicionar botão**: escolhe um áudio do aparelho, define título e tags. O arquivo fica salvo no navegador (IndexedDB) e funciona offline.
- **Remover botão**: qualquer botão pode ser removido, com **Desfazer** no aviso. Sons padrão removidos podem ser restaurados pelo link "Restaurar sons padrão"; sons adicionados por você são apagados do aparelho (a menos que você clique em Desfazer na hora).
- **PWA offline**: service worker guarda a página e os áudios em cache; instalável na tela inicial pelo Chrome.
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

- Nos 36 sons padrão, as tags vêm de três lugares: a lista curada em [`tools/curated-tags.json`](tools/curated-tags.json), as hashtags da página de cada som no Myinstants e as palavras do título (sem acentos e sem conectivos como "de", "do", "e"). Ex.: "FAAAH" tem `grito`, `susto`, `meme`, `faaah`, `brasil`...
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

- Os metadados são mesclados por `id`, então rodar de novo não apaga os sons já baixados.
- Para melhorar a busca de sons novos, adicione tags em `tools/curated-tags.json` usando o `id` do som como chave e rode o script de novo.
- **Importante:** o service worker guarda `data/sounds.json` e os áudios em cache com um nome de versão. Depois de mudar o catálogo ou qualquer arquivo do app, incremente `VERSION` em `site/sw.js` (ex.: `v2` → `v3`) para o cache offline ser renovado.

## Estrutura

```
site/                     → o PWA (é isso que vai para o GitHub Pages)
  index.html
  styles.css
  app.js                  → lista virtual, busca por tags, áudio, IndexedDB, share
  sw.js                   → cache offline (shell + sons)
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
```

## Observações

- Os áudios e títulos dos 36 sons padrão pertencem aos criadores/Myinstants e foram baixados para uso pessoal no soundboard. Respeite os direitos ao compartilhar ou publicar.
- A busca por tags usa normalização NFD (remove acentos) e caixa baixa; `WhatsApp`, `whatsapp` e `Whatsápp` encontram as mesmas tags.
- Seus sons adicionados ficam no navegador/aparelho (IndexedDB), não vão para o repositório. Limpar os dados do site remove esses sons adicionados.
