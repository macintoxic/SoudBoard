import {
  AudioPlayer,
  cleanup,
  computed,
  effect,
  Image,
  List,
  mount,
  Picker,
  setColorScheme,
  signal,
  Sound,
  Text,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import { Share } from "nsh-extra";
import { SoundboardDb } from "soundboard-native";
import fs from "fs/promises";
import process from "process";
import logo from "./icon.png";

/* SoundBoard nativo (NSH) — catálogo completo em SQLite (Rust), áudio sob demanda com cache local. */
setColorScheme("dark");

interface SoundItem {
  id: string;
  title: string;
  tags: string[];
  color: string;
  duration: number;
  size: number;
  source: string;
  collection: string;
  author: string | null;
  type: string | null;
  mediaKind: "sound" | "player";
  audioUrl: string;
  fileName: string;
  builtin: boolean;
  favorite: boolean;
  localPath: string | null;
}

interface Stats {
  total: number;
  hidden: number;
  edited: number;
  custom: number;
  favorites: number;
}

const ACCENT = "#8b7bff";
const MUTED = "#8d96a8";
const TEXT = "#f2f4f8";
const DATA_DIR = process.dataDir || "";
const AUDIO_DIR = DATA_DIR + "/audio";
const CUSTOM_DIR = DATA_DIR + "/custom";
const SUGGESTIONS = ["medo e delirio", "grito", "risada", "meme", "whatsapp", "susto", "viral", "futebol", "aura"];

const ACCENTS: Record<string, string> = {
  á: "a", à: "a", â: "a", ã: "a", ä: "a",
  é: "e", è: "e", ê: "e", ë: "e",
  í: "i", ì: "i", î: "i", ï: "i",
  ó: "o", ò: "o", ô: "o", õ: "o", ö: "o",
  ú: "u", ù: "u", û: "u", ü: "u",
  ç: "c", ñ: "n",
};

function norm(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[áàâãäéèêëíìîïóòôõöúùûüçñ]/g, (c) => ACCENTS[c] ?? c)
    .trim();
}

const STOP = new Set(["a", "o", "e", "de", "do", "da", "em", "no", "na", "que", "um", "uma", "com", "por", "para", "se", "ao", "aos", "das", "dos", "nos", "nas", "the", "of"]);

function titleTokens(title: string): string[] {
  return norm(title).split(/[^a-z0-9]+/i).filter((t) => t.length >= 2 && !STOP.has(t));
}

function hexToRgb(hex: string): [number, number, number] {
  let h = String(hex || "#FF4D6D").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

function shade(hex: string, amount: number): string {
  const rgb = hexToRgb(hex).map((v) => {
    const next = amount < 0 ? v * (1 + amount) : v + (255 - v) * amount;
    return Math.max(0, Math.min(255, Math.round(next)));
  });
  return "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
}

function iconColorFor(hex: string): string {
  const lin = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  return luminance > 0.55 ? "#14161c" : "#ffffff";
}

function fileUrl(p: string): string {
  const normalized = p.replace(/\\/g, "/");
  if (/^[a-zA-Z]:\//.test(normalized)) return "file:///" + normalized;
  return "file://" + (normalized.startsWith("/") ? normalized : "/" + normalized);
}

function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function cachePathFor(item: SoundItem): string {
  const m = /\.([a-zA-Z0-9]{1,5})$/.exec(item.fileName || item.audioUrl || "");
  const ext = m ? "." + m[1].toLowerCase() : ".mp3";
  return `${AUDIO_DIR}/${safeId(item.id)}${ext}`;
}

let collator: Intl.Collator | null = null;
try {
  collator = new Intl.Collator("pt-BR", { sensitivity: "base", numeric: true });
} catch (e) {
  collator = null;
}

function sortSounds(list: SoundItem[]): SoundItem[] {
  return list.sort((a, b) => {
    const cmp = collator ? collator.compare(a.title, b.title) : a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
    return cmp || a.id.localeCompare(b.id);
  });
}

function App() {
  const ready = signal(false);
  const initError = signal("");
  const sounds = signal<SoundItem[]>([]);
  const stats = signal<Stats>({ total: 0, hidden: 0, edited: 0, custom: 0, favorites: 0 });
  const query = signal("");
  const favoritesOnly = signal(false);
  const activeId = signal<string | null>(null);
  const toastMsg = signal("");

  // formulário (editar / adicionar)
  const sheetMode = signal<"edit" | "add" | null>(null);
  const formTitle = signal("");
  const formTags = signal("");
  const formError = signal("");
  const editingId = signal<string | null>(null);
  const pickedFile = signal<File | null>(null);
  const pickedName = signal("");
  const busy = signal(false);

  /* ---------- dados / SQLite ---------- */

  const filtered = computed(() => {
    const tokens = norm(query()).split(/\s+/).filter(Boolean);
    const onlyFav = favoritesOnly();
    const list = sounds();
    return list.filter((it) => {
      if (onlyFav && !it.favorite) return false;
      if (!tokens.length) return true;
      return tokens.every((tok) => it.tags.some((tag) => norm(tag).includes(tok)));
    });
  });

  const columns = computed(() => {
    const w = windowSize().width;
    return w >= 720 ? 6 : w >= 540 ? 4 : 3;
  });

  const countText = computed(() => {
    const n = filtered().length;
    const q = query().trim();
    if (favoritesOnly()) {
      const noun = n === 1 ? "favorito" : "favoritos";
      return q ? `${n} ${noun} com a tag “${q}”` : `${n} ${noun}`;
    }
    const noun = n === 1 ? "som" : "sons";
    return q ? `${n} ${noun} com a tag “${q}”` : `${n} ${noun}`;
  });

  const nowPlaying = computed(() => {
    const id = activeId();
    if (!id) return "";
    const item = sounds().find((s) => s.id === id);
    return item ? `▶ Tocando: ${item.title}` : "";
  });

  const emptyIcon = computed(() => {
    if (favoritesOnly()) return query().trim() ? "🔎" : "🤍";
    return "🔎";
  });
  const emptyTitle = computed(() => {
    if (favoritesOnly()) {
      return query().trim() ? "Nenhum favorito com essas tags" : "Você ainda não tem favoritos";
    }
    return query().trim() ? "Nenhum som com essas tags" : "Nenhum som disponível";
  });
  const emptySub = computed(() => {
    if (favoritesOnly()) {
      return query().trim()
        ? "Tente outra tag ou desative o filtro de favoritos."
        : "Toque no ♥ de um som para guardá-lo aqui.";
    }
    return query().trim() ? "Tente buscar por outra tag." : "Adicione sons pelo botão “+ Adicionar”.";
  });

  let toastTimer: any = null;
  function toast(message: string) {
    toastMsg.set(message);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg.set("");
      toastTimer = null;
    }, 2600);
  }

  async function refreshStats() {
    try {
      stats.set(JSON.parse(await SoundboardDb.stats()) as Stats);
    } catch (e) {
      /* ignora */
    }
  }

  async function reloadList() {
    const json = await SoundboardDb.list();
    sounds.set(sortSounds(JSON.parse(json) as SoundItem[]));
    await refreshStats();
  }

  /* ---------- áudio ---------- */

  const soundCache = new Map<string, Sound>();
  const SOUND_CACHE_MAX = 24;
  let playToken = 0;
  let endTimer: any = null;
  let activePlayer: AudioPlayer | null = null;

  function rememberSound(id: string, snd: Sound) {
    soundCache.set(id, snd);
    while (soundCache.size > SOUND_CACHE_MAX) {
      const first = soundCache.keys().next().value as string | undefined;
      if (!first || first === activeId()) break;
      const old = soundCache.get(first);
      soundCache.delete(first);
      try {
        old?.dispose();
      } catch (e) {
        /* ignora */
      }
    }
  }

  async function ensureLocalFile(item: SoundItem): Promise<string> {
    if (item.localPath) return item.localPath;
    const path = cachePathFor(item);
    try {
      if (await fs.exists(path)) return path;
    } catch (e) {
      /* continua para baixar */
    }
    if (item.size > 8 * 1024 * 1024) throw new Error("TOO_LARGE");
    const res = await fetch(item.audioUrl);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const bytes = await res.bytes();
    if (bytes.length < 500) throw new Error("arquivo inválido");
    await fs.writeFile(path, bytes);
    return path;
  }

  function stopPlayback() {
    playToken++;
    if (endTimer) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    const id = activeId();
    if (id) {
      const snd = soundCache.get(id);
      if (snd) {
        try {
          snd.stop();
        } catch (e) {
          /* ignora */
        }
      }
    }
    if (activePlayer) {
      try {
        activePlayer.pause();
        activePlayer.dispose();
      } catch (e) {
        /* ignora */
      }
      activePlayer = null;
    }
    activeId.set(null);
  }

  async function togglePlay(item: SoundItem) {
    if (activeId() === item.id) {
      stopPlayback();
      return;
    }
    stopPlayback();
    const token = ++playToken;
    activeId.set(item.id);
    try {
      if (item.mediaKind === "sound") {
        let snd = soundCache.get(item.id);
        if (!snd) {
          const path = await ensureLocalFile(item);
          if (token !== playToken) return;
          try {
            snd = await Sound.load(fileUrl(path));
          } catch (e) {
            const bytes = await fs.readFile(path);
            snd = await Sound.load(bytes);
          }
          if (token !== playToken) {
            snd.dispose();
            return;
          }
          rememberSound(item.id, snd);
        }
        snd.play();
        endTimer = setTimeout(() => {
          endTimer = null;
          if (token === playToken && activeId() === item.id) activeId.set(null);
        }, Math.max(150, item.duration * 1000 + 150));
      } else {
        let src: string;
        if (item.size > 8 * 1024 * 1024) {
          src = item.audioUrl;
        } else {
          src = fileUrl(await ensureLocalFile(item));
        }
        if (token !== playToken) return;
        const player = new AudioPlayer(src, { volume: 1 });
        activePlayer = player;
        player.on("end", () => {
          if (activePlayer === player) {
            activePlayer = null;
            try {
              player.dispose();
            } catch (e) {
              /* ignora */
            }
          }
          if (token === playToken) activeId.set(null);
        });
        player.on("error", () => {
          if (activePlayer === player) {
            activePlayer = null;
            try {
              player.dispose();
            } catch (e) {
              /* ignora */
            }
          }
          if (token === playToken) {
            activeId.set(null);
            toast("Não foi possível tocar este som.");
          }
        });
        await player.play();
        if (token !== playToken) {
          try {
            player.pause();
            player.dispose();
          } catch (e) {
            /* ignora */
          }
          if (activePlayer === player) activePlayer = null;
          return;
        }
      }
    } catch (err) {
      if (token !== playToken) return;
      activeId.set(null);
      const message = String((err as any)?.message || err);
      toast(message === "TOO_LARGE" ? "Arquivo grande demais para baixar." : "Não foi possível tocar este som.");
    }
  }

  /* ---------- ações ---------- */

  function toggleFavorite(id: string) {
    let nextFav = false;
    const next = sounds().map((it) => {
      if (it.id !== id) return it;
      nextFav = !it.favorite;
      return { ...it, favorite: nextFav };
    });
    sounds.set(next);
    SoundboardDb.setFavorite(id, nextFav)
      .then(() => refreshStats())
      .catch(() => toast("Não foi possível salvar o favorito."));
    toast(nextFav ? "Adicionado aos favoritos." : "Removido dos favoritos.");
  }

  async function removeSound(item: SoundItem) {
    try {
      if (activeId() === item.id) stopPlayback();
      await SoundboardDb.deleteSound(item.id);
      await reloadList();
      toast(item.builtin ? "Botão removido. Use “Restaurar” para trazê-lo de volta." : "Som removido.");
    } catch (e) {
      toast("Não foi possível remover este som.");
    }
  }

  async function shareSound(item: SoundItem) {
    try {
      let path: string;
      if (item.localPath) {
        path = item.localPath;
      } else if (item.size > 8 * 1024 * 1024) {
        toast("Arquivo grande demais para compartilhar neste MVP.");
        return;
      } else {
        path = await ensureLocalFile(item);
      }
      await Share.show({ title: item.title, files: [path] });
    } catch (e) {
      toast("Não foi possível compartilhar o áudio.");
    }
  }

  async function restoreDefaults() {
    try {
      await SoundboardDb.restoreBuiltins();
      await reloadList();
      toast("Sons padrão restaurados.");
    } catch (e) {
      toast("Não foi possível restaurar os padrões.");
    }
  }

  function openEdit(item: SoundItem) {
    editingId.set(item.id);
    formTitle.set(item.title);
    formTags.set(item.tags.join(", "));
    pickedFile.set(null);
    pickedName.set("");
    formError.set("");
    sheetMode.set("edit");
  }

  function openAdd() {
    editingId.set(null);
    formTitle.set("");
    formTags.set("");
    pickedFile.set(null);
    pickedName.set("");
    formError.set("");
    sheetMode.set("add");
  }

  function closeSheet() {
    if (busy()) return;
    sheetMode.set(null);
    editingId.set(null);
    pickedFile.set(null);
    formError.set("");
  }

  async function pickAudio() {
    try {
      const files = await Picker.pickFiles({
        multiple: false,
        filters: [{ name: "Áudio", extensions: ["mp3", "mpga", "wav", "m4a", "aac", "ogg", "oga", "flac", "opus", "webm"] }],
        maxSize: 8 * 1024 * 1024,
      });
      const picked = files[0];
      if (!picked) return;
      if (!picked.file) {
        formError.set("Arquivo grande demais (máx. 8 MB) ou não foi possível ler.");
        return;
      }
      pickedFile.set(picked.file);
      pickedName.set(picked.name);
      formError.set("");
    } catch (e) {
      formError.set("Não foi possível abrir o seletor de arquivos.");
    }
  }

  async function saveForm() {
    if (busy()) return;
    formError.set("");
    const title = formTitle().trim();
    if (!title) {
      formError.set("Dê um título ao som.");
      return;
    }
    const typed = formTags().split(",").map((t) => norm(t)).filter(Boolean);
    const tags = [...new Set(typed.length ? typed : titleTokens(title))];
    busy.set(true);
    try {
      if (sheetMode() === "edit") {
        const id = editingId();
        if (!id) return;
        await SoundboardDb.updateSound(id, title.slice(0, 60), JSON.stringify(tags));
        await reloadList();
        busy.set(false);
        sheetMode.set(null);
        editingId.set(null);
        toast("Dados atualizados.");
      } else {
        const file = pickedFile();
        if (!file) {
          formError.set("Escolha um arquivo de áudio.");
          return;
        }
        if (file.size > 8 * 1024 * 1024) {
          formError.set("Arquivo muito grande (máx. 8 MB).");
          return;
        }
        const id = "custom-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
        const extMatch = /\.([a-zA-Z0-9]{1,5})$/.exec(pickedName());
        const ext = extMatch ? "." + extMatch[1].toLowerCase() : ".mp3";
        const path = `${CUSTOM_DIR}/${id}${ext}`;
        const bytes = await file.bytes();
        await fs.writeFile(path, bytes);
        await SoundboardDb.addCustom(id, title.slice(0, 60), JSON.stringify(tags), pickedName(), path, bytes.length);
        await reloadList();
        busy.set(false);
        sheetMode.set(null);
        pickedFile.set(null);
        toast("Botão adicionado.");
      }
    } catch (e) {
      busy.set(false);
      formError.set("Não foi possível salvar: " + String((e as any)?.message || e));
    } finally {
      busy.set(false);
    }
  }

  /* ---------- início ---------- */

  effect(() => {
    (async () => {
      try {
        if (!DATA_DIR) throw new Error("sem diretório de dados");
        await fs.mkdir(AUDIO_DIR, { recursive: true });
        await fs.mkdir(CUSTOM_DIR, { recursive: true });
        const json = await SoundboardDb.init(DATA_DIR);
        sounds.set(sortSounds(JSON.parse(json) as SoundItem[]));
        await refreshStats();
        ready.set(true);
      } catch (err) {
        initError.set(String((err as any)?.message || err));
      }
    })();
    cleanup(() => {
      playToken++;
      if (endTimer) clearTimeout(endTimer);
      if (toastTimer) clearTimeout(toastTimer);
      if (activePlayer) {
        try {
          activePlayer.pause();
          activePlayer.dispose();
        } catch (e) {
          /* ignora */
        }
        activePlayer = null;
      }
      for (const snd of soundCache.values()) {
        try {
          snd.dispose();
        } catch (e) {
          /* ignora */
        }
      }
      soundCache.clear();
    });
  });

  /* ---------- UI ---------- */

  return (
    <View
      class="flex-1 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
      style={{
        flexDirection: "column",
        backgroundColor: "#0b0d13",
        backgroundImage:
          "radial-gradient(circle at 85% 0%, rgba(139,123,255,0.16), rgba(0,0,0,0) 55%), radial-gradient(circle at 0% 100%, rgba(255,92,154,0.10), rgba(0,0,0,0) 50%)",
      }}
    >
      {/* topo */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 8,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Image src={logo} style={{ width: 32, height: 32, borderRadius: 9 }} />
          <Text style={{ fontSize: 18, fontWeight: "700", color: TEXT }}>SoundBoard</Text>
        </View>
        <View
          onPress={openAdd}
          activeStyle={{ opacity: 0.85 }}
          hitSlop={6}
          style={{
            height: 36,
            paddingHorizontal: 12,
            borderRadius: 10,
            backgroundColor: ACCENT,
            backgroundImage: "linear-gradient(135deg, #8b7bff, #ff5c9a)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "700", color: "#ffffff" }}>+ Adicionar</Text>
        </View>
      </View>

      {/* busca + chips */}
      <View style={{ paddingHorizontal: 16 }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            height: 44,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: "rgba(255,255,255,0.08)",
            backgroundColor: "#171b26",
            paddingHorizontal: 12,
          }}
        >
          <Text style={{ fontSize: 14, color: MUTED, marginRight: 8 }}>🔍</Text>
          <Input
            value={query()}
            onChange={({ value }) => query.set(value)}
            placeholder="Buscar por tag (ex.: grito, meme)"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={{
              flex: 1,
              height: 42,
              fontSize: 15,
              color: TEXT,
              backgroundColor: "transparent",
              paddingHorizontal: 0,
              paddingVertical: 0,
              placeholderColor: "#6f7889",
              caretColor: ACCENT,
            }}
          />
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 10, paddingBottom: 2 }}>
          <View
            onPress={() => favoritesOnly.set(!favoritesOnly())}
            activeStyle={{ opacity: 0.7 }}
            hitSlop={4}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: favoritesOnly() ? "rgba(255,92,154,0.62)" : "rgba(255,255,255,0.08)",
              backgroundColor: favoritesOnly() ? "rgba(255,92,154,0.18)" : "rgba(255,255,255,0.04)",
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: favoritesOnly() ? "#ffd3e3" : "#ffb8d1" }}>
              ♥ Favoritos{stats().favorites > 0 ? ` ${stats().favorites}` : ""}
            </Text>
          </View>
          <Each of={SUGGESTIONS}>
            {(tag) => (
              <View
                onPress={() => query.set(norm(query()) === norm(tag()) ? "" : tag())}
                activeStyle={{ opacity: 0.7 }}
                hitSlop={4}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: norm(query()) === norm(tag()) ? "rgba(139,123,255,0.65)" : "rgba(255,255,255,0.08)",
                  backgroundColor: norm(query()) === norm(tag()) ? "rgba(139,123,255,0.20)" : "rgba(255,255,255,0.04)",
                }}
              >
                <Text style={{ fontSize: 12, color: norm(query()) === norm(tag()) ? "#ded9ff" : MUTED }}>
                  {tag() === "medo e delirio" ? "🎙 Medo e Delírio" : `#${tag()}`}
                </Text>
              </View>
            )}
          </Each>
        </View>

        {/* contagem + restaurar + tocando */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingTop: 2,
            paddingBottom: 6,
            minHeight: 24,
          }}
        >
          <Text style={{ fontSize: 12, color: MUTED, flexShrink: 0 }}>{countText()}</Text>
          <If when={stats().hidden > 0 || stats().edited > 0}>
            {() => (
              <View onPress={restoreDefaults} activeStyle={{ opacity: 0.6 }} hitSlop={6} style={{ flexShrink: 0 }}>
                <Text style={{ fontSize: 11, color: ACCENT }}>⟲ Restaurar</Text>
              </View>
            )}
          </If>
          <View style={{ flex: 1 }} />
          <Text
            style={{
              fontSize: 12,
              color: "#b9aaff",
              flexShrink: 1,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {nowPlaying()}
          </Text>
        </View>
      </View>

      {/* conteúdo: carregando / vazio / lista */}
      <If
        when={!ready()}
        else={
          <If
            when={filtered().length === 0}
            else={
              <List
                each={filtered()}
                numColumns={columns()}
                estimatedItemSize={184}
                keyExtractor={(it) => it.id}
                style={{ flex: 1 }}
                contentStyle={{ paddingHorizontal: 10, paddingBottom: 16, columnGap: 6, rowGap: 0 }}
              >
                {(item) => (
                  <View style={{ height: 184, alignItems: "center", paddingTop: 6, paddingHorizontal: 2 }}>
                    <View
                      style={{
                        width: 92,
                        height: 92,
                        borderRadius: 46,
                        alignItems: "center",
                        justifyContent: "center",
                        borderWidth: 2,
                        borderColor: activeId() === item().id ? item().color : "transparent",
                      }}
                    >
                      <View
                        onPress={() => togglePlay(item())}
                        activeStyle={{ opacity: 0.86 }}
                        hitSlop={4}
                        style={{
                          width: 82,
                          height: 82,
                          borderRadius: 41,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: item().color,
                          backgroundImage: `radial-gradient(circle at 34% 26%, rgba(255,255,255,0.5) 0%, rgba(255,255,255,0) 40%), radial-gradient(circle at 50% 58%, ${item().color} 0%, ${item().color} 50%, ${shade(item().color, -0.32)} 100%)`,
                          boxShadow:
                            "0 8px 14px rgba(0,0,0,0.45), inset 0 -6px 10px rgba(0,0,0,0.35), inset 0 4px 8px rgba(255,255,255,0.22)",
                        }}
                      >
                        <Text
                          style={{
                            fontSize: activeId() === item().id ? 22 : 26,
                            color: iconColorFor(item().color),
                            marginLeft: activeId() === item().id ? 0 : 3,
                          }}
                        >
                          {activeId() === item().id ? "■" : "▶"}
                        </Text>
                      </View>
                    </View>

                    <Text
                      style={{
                        marginTop: 4,
                        height: 32,
                        width: "100%",
                        fontSize: 12,
                        lineHeight: 16,
                        fontWeight: "600",
                        color: activeId() === item().id ? "#ffffff" : "#e8ebf2",
                        textAlign: "center",
                        numberOfLines: 2,
                        textOverflow: "ellipsis",
                        paddingHorizontal: 2,
                      }}
                    >
                      {item().title}
                    </Text>
                    <Text
                      style={{
                        marginTop: 2,
                        height: 14,
                        width: "100%",
                        fontSize: 10,
                        lineHeight: 14,
                        color: "#6f7889",
                        textAlign: "center",
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {item().tags.slice(0, 4).join(" · ")}
                    </Text>

                    <View
                      style={{
                        marginTop: 2,
                        height: 26,
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <View
                        onPress={() => toggleFavorite(item().id)}
                        activeStyle={{ opacity: 0.6 }}
                        hitSlop={4}
                        style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                      >
                        <Text style={{ fontSize: 16, color: item().favorite ? "#ff5c9a" : MUTED }}>
                          {item().favorite ? "♥" : "♡"}
                        </Text>
                      </View>
                      <View
                        onPress={() => shareSound(item())}
                        activeStyle={{ opacity: 0.6 }}
                        style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                      >
                        <Text style={{ fontSize: 15, color: MUTED }}>↗</Text>
                      </View>
                      <View
                        onPress={() => openEdit(item())}
                        activeStyle={{ opacity: 0.6 }}
                        style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                      >
                        <Text style={{ fontSize: 15, color: MUTED }}>✎</Text>
                      </View>
                      <View
                        onPress={() => removeSound(item())}
                        activeStyle={{ opacity: 0.6 }}
                        style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                      >
                        <Text style={{ fontSize: 14, color: MUTED }}>✕</Text>
                      </View>
                    </View>
                  </View>
                )}
              </List>
            }
          >
            {() => (
              <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24, paddingBottom: 40 }}>
                <Text style={{ fontSize: 32, marginBottom: 8 }}>{emptyIcon()}</Text>
                <Text style={{ fontSize: 16, fontWeight: "600", color: TEXT, textAlign: "center" }}>{emptyTitle()}</Text>
                <Text style={{ marginTop: 4, fontSize: 13, color: MUTED, textAlign: "center" }}>{emptySub()}</Text>
              </View>
            )}
          </If>
        }
      >
        {() => (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 24 }}>
            <Text style={{ fontSize: 15, color: MUTED }}>{initError() ? `Erro ao abrir o banco: ${initError()}` : "Carregando catálogo…"}</Text>
          </View>
        )}
      </If>

      {/* formulário de editar/adicionar */}
      <If when={sheetMode() !== null}>
        {() => (
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: 0,
              bottom: 0,
              alignItems: "center",
              justifyContent: "flex-start",
              paddingHorizontal: 16,
              paddingTop: 96,
            }}
          >
            <View
              onPress={closeSheet}
              style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0, backgroundColor: "rgba(0,0,0,0.66)" }}
            />
            <View
              style={{
                width: "100%",
                maxWidth: 430,
                borderRadius: 18,
                backgroundColor: "#12151e",
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.10)",
                padding: 20,
                gap: 12,
              }}
            >
              <Text style={{ fontSize: 18, fontWeight: "700", color: TEXT }}>
                {sheetMode() === "edit" ? "Editar botão" : "Adicionar botão"}
              </Text>
              <Text style={{ fontSize: 12, color: MUTED }}>
                {sheetMode() === "edit"
                  ? "Altere o título e as tags. As tags são o que a busca procura."
                  : "Escolha um áudio (até 8 MB), dê um título e tags."}
              </Text>

              <Text style={{ fontSize: 12, fontWeight: "600", color: "#cdd3df" }}>Título</Text>
              <Input
                value={formTitle()}
                onChange={({ value }) => formTitle.set(value)}
                placeholder="Ex.: Minha risada"
                style={{
                  height: 42,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: "rgba(255,255,255,0.08)",
                  backgroundColor: "#0e1118",
                  paddingHorizontal: 12,
                  fontSize: 14,
                  color: TEXT,
                  placeholderColor: "#6f7889",
                  caretColor: ACCENT,
                }}
              />

              <Text style={{ fontSize: 12, fontWeight: "600", color: "#cdd3df" }}>Tags (separadas por vírgula)</Text>
              <Input
                value={formTags()}
                onChange={({ value }) => formTags.set(value)}
                placeholder="Ex.: risada, meme, whatsapp"
                autoCapitalize="none"
                autoCorrect={false}
                style={{
                  height: 42,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: "rgba(255,255,255,0.08)",
                  backgroundColor: "#0e1118",
                  paddingHorizontal: 12,
                  fontSize: 14,
                  color: TEXT,
                  placeholderColor: "#6f7889",
                  caretColor: ACCENT,
                }}
              />
              <Text style={{ fontSize: 11, color: MUTED }}>
                Se deixar as tags em branco, as palavras do título viram tags.
              </Text>

              <If when={sheetMode() === "add"}>
                {() => (
                  <View style={{ gap: 8 }}>
                    <View
                      onPress={pickAudio}
                      activeStyle={{ opacity: 0.7 }}
                      hitSlop={4}
                      style={{
                        alignSelf: "flex-start",
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: "rgba(255,255,255,0.12)",
                        backgroundColor: "rgba(255,255,255,0.05)",
                      }}
                    >
                      <Text style={{ fontSize: 13, color: TEXT }}>Escolher áudio</Text>
                    </View>
                    <Text style={{ fontSize: 12, color: pickedName() ? "#b9aaff" : MUTED }}>
                      {pickedName() || "Nenhum arquivo escolhido"}
                    </Text>
                  </View>
                )}
              </If>

              <If when={formError() !== ""}>
                {() => <Text style={{ fontSize: 12, color: "#ff8b8b" }}>{formError()}</Text>}
              </If>

              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <View
                  onPress={closeSheet}
                  activeStyle={{ opacity: 0.7 }}
                  hitSlop={4}
                  style={{
                    height: 38,
                    paddingHorizontal: 14,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: "rgba(255,255,255,0.10)",
                    backgroundColor: "rgba(255,255,255,0.04)",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "600", color: TEXT }}>Cancelar</Text>
                </View>
                <View
                  onPress={saveForm}
                  activeStyle={{ opacity: 0.8 }}
                  hitSlop={4}
                  style={{
                    height: 38,
                    paddingHorizontal: 16,
                    borderRadius: 10,
                    backgroundImage: "linear-gradient(135deg, #8b7bff, #ff5c9a)",
                    backgroundColor: ACCENT,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "700", color: "#ffffff" }}>
                    {busy() ? "Salvando…" : sheetMode() === "edit" ? "Salvar" : "Adicionar"}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        )}
      </If>

      {/* aviso rápido */}
      <If when={toastMsg() !== ""}>
        {() => (
          <View style={{ position: "absolute", left: 24, right: 24, bottom: 20, alignItems: "center" }}>
            <View
              style={{
                backgroundColor: "#1d2230",
                borderRadius: 12,
                borderWidth: 1,
                borderColor: "rgba(255,255,255,0.08)",
                paddingHorizontal: 14,
                paddingVertical: 11,
              }}
            >
              <Text style={{ fontSize: 13, color: TEXT }}>{toastMsg()}</Text>
            </View>
          </View>
        )}
      </If>
    </View>
  );
}

mount(App);
