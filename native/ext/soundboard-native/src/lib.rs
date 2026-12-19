//! Banco SQLite do SoundBoard para o app nativo NSH.
//!
//! Guarda o catálogo (Myinstants Brasil + Medo e Delírio em Brasília), favoritos,
//! título/tags editados, sons removidos e sons adicionados pelo usuário. O áudio em si
//! fica em arquivos (cache em `audio/` e sons do usuário em `custom/`), não como BLOB.

use std::fs;
use std::path::PathBuf;
use std::sync::{LazyLock, OnceLock};

use nsh_core::prelude::*;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedSound {
    id: String,
    title: String,
    tags: Vec<String>,
    color: String,
    duration: f64,
    size: i64,
    source: String,
    collection: String,
    author: Option<String>,
    #[serde(rename = "type")]
    sound_type: Option<String>,
    media_kind: String,
    audio_url: String,
    file_name: String,
}

static SEED: LazyLock<Vec<SeedSound>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../assets/catalog.json")).expect("catálogo nativo inválido")
});

static DATA_DIR: OnceLock<PathBuf> = OnceLock::new();

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SoundOut {
    id: String,
    title: String,
    tags: Vec<String>,
    color: String,
    duration: f64,
    size: i64,
    source: String,
    collection: String,
    author: Option<String>,
    #[serde(rename = "type")]
    sound_type: Option<String>,
    media_kind: String,
    audio_url: String,
    file_name: String,
    builtin: bool,
    favorite: bool,
    local_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Stats {
    total: i64,
    hidden: i64,
    edited: i64,
    custom: i64,
    favorites: i64,
}

fn data_dir() -> Result<PathBuf, String> {
    DATA_DIR
        .get()
        .cloned()
        .ok_or_else(|| "banco não inicializado".to_string())
}

fn open() -> Result<Connection, String> {
    let conn = Connection::open(data_dir()?.join("soundboard.db")).map_err(|e| e.to_string())?;
    conn.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;")
        .map_err(|e| e.to_string())?;
    ensure_schema(&conn)?;
    Ok(conn)
}

fn ensure_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS sounds (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            tags TEXT NOT NULL,
            color TEXT NOT NULL,
            duration REAL NOT NULL,
            size INTEGER NOT NULL,
            source TEXT NOT NULL,
            collection TEXT NOT NULL,
            author TEXT,
            type TEXT,
            media_kind TEXT NOT NULL,
            audio_url TEXT NOT NULL,
            file_name TEXT NOT NULL,
            builtin INTEGER NOT NULL DEFAULT 1,
            hidden INTEGER NOT NULL DEFAULT 0,
            favorite INTEGER NOT NULL DEFAULT 0,
            original_title TEXT NOT NULL,
            original_tags TEXT NOT NULL,
            local_path TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sounds_hidden ON sounds(hidden);
        CREATE INDEX IF NOT EXISTS idx_sounds_source ON sounds(source);",
    )
    .map_err(|e| e.to_string())
}

fn seed_db(conn: &mut Connection) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO sounds
                 (id, title, tags, color, duration, size, source, collection, author, type,
                  media_kind, audio_url, file_name, builtin, hidden, favorite,
                  original_title, original_tags, local_path)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 1, 0, 0, ?2, ?3, NULL)
                 ON CONFLICT(id) DO UPDATE SET
                   color = excluded.color,
                   duration = excluded.duration,
                   size = excluded.size,
                   source = excluded.source,
                   collection = excluded.collection,
                   author = excluded.author,
                   type = excluded.type,
                   media_kind = excluded.media_kind,
                   audio_url = excluded.audio_url,
                   file_name = excluded.file_name,
                   original_title = excluded.original_title,
                   original_tags = excluded.original_tags,
                   builtin = 1",
            )
            .map_err(|e| e.to_string())?;
        for s in SEED.iter() {
            let tags = serde_json::to_string(&s.tags).map_err(|e| e.to_string())?;
            stmt.execute(params![
                &s.id,
                &s.title,
                &tags,
                &s.color,
                s.duration,
                s.size,
                &s.source,
                &s.collection,
                &s.author,
                &s.sound_type,
                &s.media_kind,
                &s.audio_url,
                &s.file_name,
            ])
            .map_err(|e| format!("seed {}: {e}", s.id))?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

fn list_sounds(conn: &Connection) -> Result<String, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, title, tags, color, duration, size, source, collection, author, type,
                    media_kind, audio_url, file_name, builtin, favorite, local_path
             FROM sounds WHERE hidden = 0",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let tags_json: String = row.get(2)?;
            let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
            Ok(SoundOut {
                id: row.get(0)?,
                title: row.get(1)?,
                tags,
                color: row.get(3)?,
                duration: row.get(4)?,
                size: row.get(5)?,
                source: row.get(6)?,
                collection: row.get(7)?,
                author: row.get(8)?,
                sound_type: row.get(9)?,
                media_kind: row.get(10)?,
                audio_url: row.get(11)?,
                file_name: row.get(12)?,
                builtin: row.get::<_, i64>(13)? != 0,
                favorite: row.get::<_, i64>(14)? != 0,
                local_path: row.get(15)?,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    serde_json::to_string(&out).map_err(|e| e.to_string())
}

fn stats(conn: &Connection) -> Result<String, String> {
    let count = |sql: &str| -> Result<i64, String> {
        conn.query_row(sql, [], |r| r.get(0)).map_err(|e| e.to_string())
    };
    let total = count("SELECT COUNT(*) FROM sounds")?;
    let hidden = count("SELECT COUNT(*) FROM sounds WHERE builtin = 1 AND hidden = 1")?;
    let edited = count(
        "SELECT COUNT(*) FROM sounds WHERE builtin = 1 AND hidden = 0 AND (title <> original_title OR tags <> original_tags)",
    )?;
    let custom = count("SELECT COUNT(*) FROM sounds WHERE builtin = 0")?;
    let favorites = count("SELECT COUNT(*) FROM sounds WHERE favorite = 1 AND hidden = 0")?;
    serde_json::to_string(&Stats {
        total,
        hidden,
        edited,
        custom,
        favorites,
    })
    .map_err(|e| e.to_string())
}

fn clean_tags(json: &str) -> Result<String, String> {
    let tags: Vec<String> = serde_json::from_str(json).map_err(|e| format!("tags inválidas: {e}"))?;
    serde_json::to_string(&tags).map_err(|e| e.to_string())
}

async fn in_thread<F>(f: F) -> Result<String, String>
where
    F: FnOnce() -> Result<String, String> + Send + 'static,
{
    match blocking(f).await {
        Ok(inner) => inner,
        Err(err) => Err(err.to_string()),
    }
}

/// Banco SQLite do SoundBoard: catálogo, favoritos, edições e sons adicionados.
#[module]
pub struct SoundboardDb;

#[module]
impl SoundboardDb {
    /// Abre/cria o banco em `dataDir`, aplica o catálogo embutido e devolve a lista de sons em JSON.
    pub async fn init(data_dir: String) -> Result<String, String> {
        in_thread(move || -> Result<String, String> {
            let dir = PathBuf::from(&data_dir);
            fs::create_dir_all(dir.join("audio")).map_err(|e| e.to_string())?;
            fs::create_dir_all(dir.join("custom")).map_err(|e| e.to_string())?;
            let _ = DATA_DIR.set(dir);
            let mut conn = open()?;
            seed_db(&mut conn)?;
            list_sounds(&conn)
        })
        .await
    }

    /// Lista os sons visíveis (não removidos) em JSON.
    pub async fn list() -> Result<String, String> {
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            list_sounds(&conn)
        })
        .await
    }

    /// Estatísticas do banco em JSON: total, hidden, edited, custom, favorites.
    pub async fn stats() -> Result<String, String> {
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            stats(&conn)
        })
        .await
    }

    /// Marca/desmarca um som como favorito.
    pub async fn set_favorite(id: String, favorite: bool) -> Result<String, String> {
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            conn.execute(
                "UPDATE sounds SET favorite = ?1 WHERE id = ?2",
                params![favorite as i64, id],
            )
            .map_err(|e| e.to_string())?;
            Ok(String::new())
        })
        .await
    }

    /// Atualiza título e tags (JSON array) de um som.
    pub async fn update_sound(id: String, title: String, tags_json: String) -> Result<String, String> {
        let tags = clean_tags(&tags_json)?;
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            conn.execute(
                "UPDATE sounds SET title = ?1, tags = ?2 WHERE id = ?3",
                params![title, tags, id],
            )
            .map_err(|e| e.to_string())?;
            Ok(String::new())
        })
        .await
    }

    /// Remove um botão: sons padrão são escondidos; sons adicionados são apagados (com o arquivo local).
    pub async fn delete_sound(id: String) -> Result<String, String> {
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            let row: Option<(i64, Option<String>)> = conn
                .query_row(
                    "SELECT builtin, local_path FROM sounds WHERE id = ?1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let Some((builtin, local_path)) = row else {
                return Ok(String::new());
            };
            if builtin != 0 {
                conn.execute("UPDATE sounds SET hidden = 1 WHERE id = ?1", params![id])
                    .map_err(|e| e.to_string())?;
            } else {
                conn.execute("DELETE FROM sounds WHERE id = ?1", params![id])
                    .map_err(|e| e.to_string())?;
                if let (Some(dir), Some(p)) = (DATA_DIR.get(), local_path) {
                    let path = PathBuf::from(p);
                    if path.starts_with(dir) {
                        let _ = fs::remove_file(path);
                    }
                }
            }
            Ok(String::new())
        })
        .await
    }

    /// Restaura título/tags originais e a visibilidade dos sons padrão (mantém favoritos e sons adicionados).
    pub async fn restore_builtins() -> Result<String, String> {
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            conn.execute(
                "UPDATE sounds SET title = original_title, tags = original_tags, hidden = 0 WHERE builtin = 1",
                [],
            )
            .map_err(|e| e.to_string())?;
            Ok(String::new())
        })
        .await
    }

    /// Registra um som adicionado pelo usuário (o arquivo local já foi gravado pelo app).
    pub async fn add_custom(
        id: String,
        title: String,
        tags_json: String,
        file_name: String,
        local_path: String,
        size: i64,
    ) -> Result<String, String> {
        let tags = clean_tags(&tags_json)?;
        in_thread(move || -> Result<String, String> {
            let conn = open()?;
            conn.execute(
                "INSERT INTO sounds
                 (id, title, tags, color, duration, size, source, collection, author, type,
                  media_kind, audio_url, file_name, builtin, hidden, favorite,
                  original_title, original_tags, local_path)
                 VALUES (?1, ?2, ?3, '#8B7BFF', 0, ?4, 'custom', 'Meus sons', NULL, 'CUSTOM',
                         'player', ?5, ?6, 0, 0, 0, ?2, ?3, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                   title = excluded.title,
                   tags = excluded.tags,
                   local_path = excluded.local_path,
                   audio_url = excluded.audio_url,
                   file_name = excluded.file_name,
                   size = excluded.size",
                params![id, title, tags, size, local_path, file_name],
            )
            .map_err(|e| e.to_string())?;
            Ok(String::new())
        })
        .await
    }
}

#[native_module("soundboard-native")]
fn native(registry: &mut Registry) {
    registry.module::<SoundboardDb>();
}
