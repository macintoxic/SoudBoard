import {
  cleanup,
  computed,
  effect,
  Image,
  List,
  mount,
  setColorScheme,
  signal,
  Sound,
  Storage,
  Text,
  View,
  windowSize,
} from "nsh";
import { Input } from "nsh/base";
import logo from "./icon.png";
import { CATALOG, SUGGESTED_TAGS, type SoundItem } from "./src/catalog";

/* MVP nativo do SoundBoard em NSH (TSX). Tema escuro e botões coloridos como no PWA. */
setColorScheme("dark");

const FAV_KEY = "soundboard.favorites.mvp.v1";
const ACCENT = "#8b7bff";
const MUTED = "#8d96a8";
const TEXT = "#f2f4f8";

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

function hexToRgb(hex: string): [number, number, number] {
  let h = String(hex || "#FF4D6D").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [parseInt(h.slice(0, 2), 16) || 0, parseInt(h.slice(2, 4), 16) || 0, parseInt(h.slice(4, 6), 16) || 0];
}

function shade(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const next = amount < 0 ? v * (1 + amount) : v + (255 - v) * amount;
    return Math.max(0, Math.min(255, Math.round(next)));
  });
  return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function iconColorFor(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.55 ? "#14161c" : "#ffffff";
}

const BY_ID = new Map<string, SoundItem>(CATALOG.map((s): [string, SoundItem] => [s.id, s]));
const SUGGESTIONS = SUGGESTED_TAGS.filter((tag) => CATALOG.some((it) => it.tags.some((t) => norm(t).includes(tag))));

function App() {
  const query = signal("");
  const favoritesOnly = signal(false);
  const favorites = signal<ReadonlySet<string>>(new Set<string>());
  const activeId = signal<string | null>(null);
  const toastMsg = signal("");

  const filtered = computed(() => {
    const tokens = norm(query()).split(/\s+/).filter(Boolean);
    const onlyFav = favoritesOnly();
    const favs = favorites();
    return CATALOG.filter((it) => {
      if (onlyFav && !favs.has(it.id)) return false;
      return tokens.every((tok) => it.tags.some((tag) => norm(tag).includes(tok)));
    });
  });

  const columns = computed(() => {
    const w = windowSize().width;
    return w >= 720 ? 6 : w >= 540 ? 4 : 3;
  });

  const favCount = computed(() => {
    const favs = favorites();
    let n = 0;
    for (const it of CATALOG) if (favs.has(it.id)) n++;
    return n;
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
    const item = id ? BY_ID.get(id) : null;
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
    return query().trim() ? "Tente buscar por outra tag." : "Adicione sons na próxima etapa do app.";
  });

  /* ---------- favoritos (persistidos no Storage do NSH) ---------- */

  function toast(message: string) {
    toastMsg.set(message);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg.set("");
      toastTimer = null;
    }, 2400);
  }

  function toggleFav(id: string) {
    const next = new Set<string>(favorites());
    const added = !next.has(id);
    if (added) next.add(id);
    else next.delete(id);
    favorites.set(next);
    Storage.setItem(FAV_KEY, JSON.stringify([...next])).catch(() => {});
    toast(added ? "Adicionado aos favoritos." : "Removido dos favoritos.");
  }

  Storage.getItem(FAV_KEY)
    .then((raw) => {
      if (!raw) return;
      try {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          favorites.set(new Set(arr.filter((x) => typeof x === "string")));
        }
      } catch (e) {
        /* valor inválido: ignora */
      }
    })
    .catch(() => {});

  /* ---------- áudio (Sound: clipes curtos <= 5s) ---------- */

  const soundPromises = new Map<string, Promise<Sound>>();
  const loadedSounds = new Map<string, Sound>();
  let playToken = 0;
  let endTimer: any = null;
  let toastTimer: any = null;

  function getSound(item: SoundItem): Promise<Sound> {
    let promise = soundPromises.get(item.id);
    if (!promise) {
      promise = Sound.load(item.src).then((snd) => {
        loadedSounds.set(item.id, snd);
        return snd;
      });
      soundPromises.set(item.id, promise);
    }
    return promise;
  }

  function stopPlayback() {
    playToken++;
    if (endTimer) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    const id = activeId();
    if (id) {
      const snd = loadedSounds.get(id);
      if (snd) snd.stop();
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
      const snd = await getSound(item);
      if (token !== playToken) return;
      snd.play();
      endTimer = setTimeout(() => {
        endTimer = null;
        if (activeId() === item.id) activeId.set(null);
      }, Math.max(150, item.duration * 1000 + 150));
    } catch (err) {
      if (token !== playToken) return;
      activeId.set(null);
      toast("Não foi possível tocar este som.");
    }
  }

  /* pré-carrega os clipes curtos em segundo plano */
  effect(() => {
    let disposed = false;
    (async () => {
      for (const item of CATALOG) {
        if (disposed) return;
        try {
          await getSound(item);
        } catch (err) {
          /* tenta de novo quando o usuário tocar */
        }
      }
    })();
    cleanup(() => {
      disposed = true;
      playToken++;
      if (endTimer) clearTimeout(endTimer);
      if (toastTimer) clearTimeout(toastTimer);
      for (const snd of loadedSounds.values()) {
        try {
          snd.dispose();
        } catch (e) {
          /* ignore */
        }
      }
      loadedSounds.clear();
      soundPromises.clear();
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
          onPress={() => toast("Adicionar som: entra na próxima etapa do app nativo.")}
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
              ♥ Favoritos{favCount() > 0 ? ` ${favCount()}` : ""}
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
                <Text style={{ fontSize: 12, color: norm(query()) === norm(tag()) ? "#ded9ff" : MUTED }}>#{tag()}</Text>
              </View>
            )}
          </Each>
        </View>

        {/* contagem + tocando */}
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

      {/* lista virtualizada nativa */}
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
                    onPress={() => toggleFav(item().id)}
                    activeStyle={{ opacity: 0.6 }}
                    hitSlop={4}
                    style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: 16, color: favorites().has(item().id) ? "#ff5c9a" : MUTED }}>
                      {favorites().has(item().id) ? "♥" : "♡"}
                    </Text>
                  </View>
                  <View
                    onPress={() => toast("Compartilhar: entra na próxima etapa (nsh-extra Share).")}
                    activeStyle={{ opacity: 0.6 }}
                    style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: 15, color: MUTED }}>↗</Text>
                  </View>
                  <View
                    onPress={() => toast("Editar título e tags: entra na próxima etapa.")}
                    activeStyle={{ opacity: 0.6 }}
                    style={{ width: 27, height: 26, alignItems: "center", justifyContent: "center" }}
                  >
                    <Text style={{ fontSize: 15, color: MUTED }}>✎</Text>
                  </View>
                  <View
                    onPress={() => toast("Remover botão: entra na próxima etapa.")}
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
