use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

pub const DB_VERSION: &str = "2";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserListRecord {
    pub id: String,
    pub name: String,
    pub source: Option<String>,
    pub source_list_id: Option<String>,
    pub position: i64,
    pub location_update_time: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicInfoRecord {
    pub id: String,
    pub name: String,
    pub singer: String,
    pub source: String,
    pub interval: Option<String>,
    pub meta: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricInfoRecord {
    pub lyric: String,
    pub tlyric: Option<String>,
    pub rlyric: Option<String>,
    pub lxlyric: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTaskRecord {
    pub id: String,
    pub is_complate: bool,
    pub status: String,
    pub status_text: String,
    pub progress_downloaded: i64,
    pub progress_total: i64,
    pub url: Option<String>,
    pub quality: String,
    pub ext: String,
    pub file_name: String,
    pub file_path: String,
    pub music_info: Value,
    pub position: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DislikeRuleRecord {
    pub r#type: String,
    pub content: String,
    pub meta: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyImportReport {
    pub lists_imported: usize,
    pub musics_imported: usize,
    pub lyrics_imported: usize,
    pub dislikes_imported: usize,
    pub user_apis_imported: usize,
    pub source_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub url_count: usize,
    pub lyric_count: usize,
    pub other_source_count: usize,
    pub db_size_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRestoreReport {
    pub lists_restored: usize,
    pub musics_restored: usize,
    pub skipped_local: usize,
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn =
            Connection::open(path).map_err(|e| format!("Failed to open SQLite {:?}: {}", path, e))?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;

            CREATE TABLE IF NOT EXISTS "db_info" (
                "id" INTEGER NOT NULL UNIQUE,
                "field_name" TEXT,
                "field_value" TEXT,
                PRIMARY KEY("id" AUTOINCREMENT)
            );

            CREATE TABLE IF NOT EXISTS "my_list" (
                "id" TEXT NOT NULL,
                "name" TEXT NOT NULL,
                "source" TEXT,
                "sourceListId" TEXT,
                "position" INTEGER NOT NULL,
                "locationUpdateTime" INTEGER,
                PRIMARY KEY("id")
            );

            CREATE TABLE IF NOT EXISTS "my_list_music_info" (
                "id" TEXT NOT NULL,
                "listId" TEXT NOT NULL,
                "name" TEXT NOT NULL,
                "singer" TEXT NOT NULL,
                "source" TEXT NOT NULL,
                "interval" TEXT,
                "meta" TEXT NOT NULL,
                UNIQUE("id","listId")
            );
            CREATE INDEX IF NOT EXISTS "index_my_list_music_info" ON "my_list_music_info" (
                "id",
                "listId"
            );
            CREATE INDEX IF NOT EXISTS "index_music_by_list" ON "my_list_music_info" ("listId");

            CREATE TABLE IF NOT EXISTS "my_list_music_info_order" (
                "listId" TEXT NOT NULL,
                "musicInfoId" TEXT NOT NULL,
                "order" INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "index_my_list_music_info_order" ON "my_list_music_info_order" (
                "listId",
                "musicInfoId"
            );

            CREATE TABLE IF NOT EXISTS "music_info_other_source" (
                "source_id" TEXT NOT NULL,
                "id" TEXT NOT NULL,
                "source" TEXT NOT NULL,
                "name" TEXT NOT NULL,
                "singer" TEXT NOT NULL,
                "meta" TEXT NOT NULL,
                "order" INTEGER NOT NULL,
                UNIQUE("source_id","id")
            );
            CREATE INDEX IF NOT EXISTS "index_music_info_other_source" ON "music_info_other_source" (
                "source_id",
                "id"
            );

            CREATE TABLE IF NOT EXISTS "lyric" (
                "id" TEXT NOT NULL,
                "source" TEXT NOT NULL,
                "type" TEXT NOT NULL,
                "text" TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "index_lyric_id" ON "lyric" ("id");

            CREATE TABLE IF NOT EXISTS "music_url" (
                "id" TEXT NOT NULL,
                "url" TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "index_music_url_id" ON "music_url" ("id");

            CREATE TABLE IF NOT EXISTS "download_list" (
                "id" TEXT NOT NULL,
                "isComplate" INTEGER NOT NULL,
                "status" TEXT NOT NULL,
                "statusText" TEXT NOT NULL,
                "progress_downloaded" INTEGER NOT NULL,
                "progress_total" INTEGER NOT NULL,
                "url" TEXT,
                "quality" TEXT NOT NULL,
                "ext" TEXT NOT NULL,
                "fileName" TEXT NOT NULL,
                "filePath" TEXT NOT NULL,
                "musicInfo" TEXT NOT NULL,
                "position" INTEGER NOT NULL,
                PRIMARY KEY("id")
            );

            CREATE TABLE IF NOT EXISTS "dislike_list" (
                "type" TEXT NOT NULL,
                "content" TEXT NOT NULL,
                "meta" TEXT
            );
            "#,
        )
        .map_err(|e| format!("Failed to initialize DB schema: {}", e))?;

        let existing_version: Option<String> = conn
            .query_row(
                "SELECT field_value FROM db_info WHERE field_name = 'version' LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if existing_version.is_none() {
            conn.execute(
                "INSERT INTO db_info (field_name, field_value) VALUES ('version', ?1)",
                params![DB_VERSION],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    // ==================== User Lists ====================

    fn get_user_lists_with_conn(conn: &Connection) -> Result<Vec<UserListRecord>, String> {
        let mut stmt = conn
            .prepare(
                "SELECT id, name, source, sourceListId, position, locationUpdateTime
                 FROM my_list ORDER BY position ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(UserListRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    source: row.get(2)?,
                    source_list_id: row.get(3)?,
                    position: row.get(4)?,
                    location_update_time: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn get_user_lists(&self) -> Result<Vec<UserListRecord>, String> {
        let conn = self.conn.lock().unwrap();
        Self::get_user_lists_with_conn(&conn)
    }

    pub fn create_user_list(&self, list: &UserListRecord) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let next_pos: i64 = if list.position >= 0 {
            list.position
        } else {
            conn.query_row(
                "SELECT COALESCE(MAX(position), -1) + 1 FROM my_list",
                [],
                |r| r.get(0),
            )
            .unwrap_or(0)
        };
        conn.execute(
            "INSERT OR REPLACE INTO my_list (id, name, source, sourceListId, position, locationUpdateTime)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                list.id,
                list.name,
                list.source,
                list.source_list_id,
                next_pos,
                list.location_update_time
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn rename_user_list(&self, id: &str, name: &str) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE my_list SET name = ?1 WHERE id = ?2",
            params![name, id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_user_list(&self, id: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM my_list WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM my_list_music_info WHERE listId = ?1", params![id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM my_list_music_info_order WHERE listId = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== List Musics ====================

    fn get_list_musics_with_conn(
        conn: &Connection,
        list_id: &str,
    ) -> Result<Vec<MusicInfoRecord>, String> {
        Self::read_list_rows(conn, list_id, -1, 0)
    }

    fn read_list_rows(
        conn: &Connection,
        list_id: &str,
        limit: i64,
        offset: u32,
    ) -> Result<Vec<MusicInfoRecord>, String> {
        let mut stmt = conn
            .prepare(
                "SELECT m.id, m.name, m.singer, m.source, m.interval, m.meta
                 FROM my_list_music_info m
                 LEFT JOIN my_list_music_info_order o
                   ON m.listId = o.listId AND m.id = o.musicInfoId
                 WHERE m.listId = ?1
                 ORDER BY COALESCE(o.\"order\", 999999999) ASC, m.rowid ASC
                 LIMIT ?2 OFFSET ?3",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![list_id, limit, offset], |row| {
                let meta_str: String = row.get(5)?;
                let meta: Value = serde_json::from_str(&meta_str)
                    .unwrap_or_else(|_| Value::Object(Default::default()));
                Ok(MusicInfoRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    singer: row.get(2)?,
                    source: row.get(3)?,
                    interval: row.get(4)?,
                    meta,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn get_list_musics(
        &self,
        list_id: &str,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<MusicInfoRecord>, String> {
        let conn = self.conn.lock().unwrap();
        Self::read_list_rows(&conn, list_id, limit.clamp(1, 100) as i64, offset)
    }

    pub fn get_list_covers(&self, list_id: &str) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT DISTINCT pic FROM (
               SELECT CASE WHEN json_valid(m.meta) THEN json_extract(m.meta, '$.picUrl') END AS pic
               FROM my_list_music_info m
               LEFT JOIN my_list_music_info_order o ON m.listId = o.listId AND m.id = o.musicInfoId
               WHERE m.listId = ?1 ORDER BY COALESCE(o.\"order\", 999999999), m.rowid
             ) WHERE typeof(pic) = 'text' AND pic <> '' LIMIT 4",
        ).map_err(|err| err.to_string())?;
        let rows = stmt.query_map([list_id], |row| row.get(0)).map_err(|err| err.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|err| err.to_string())
    }

    pub fn get_love_ids(&self) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT id FROM my_list_music_info WHERE listId = 'love'")
            .map_err(|err| err.to_string())?;
        let rows = stmt.query_map([], |row| row.get(0)).map_err(|err| err.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|err| err.to_string())
    }

    pub fn get_list_music_counts(&self) -> Result<HashMap<String, usize>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT listId, COUNT(*) FROM my_list_music_info GROUP BY listId")
            .map_err(|e| e.to_string())?;
        let mut map = HashMap::new();
        let rows = stmt
            .query_map([], |row| {
                let id: String = row.get(0)?;
                let count: i64 = row.get(1)?;
                Ok((id, count as usize))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (id, count) = r.map_err(|e| e.to_string())?;
            map.insert(id, count);
        }
        Ok(map)
    }

    pub fn add_list_musics(
        &self,
        list_id: &str,
        musics: &[MusicInfoRecord],
        add_to_top: bool,
    ) -> Result<(), String> {
        if musics.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        // Read current ordered IDs so we preserve deterministic LX ordering
        let mut current_ids: Vec<String> = {
            let mut stmt = tx
                .prepare(
                    "SELECT m.id FROM my_list_music_info m
                     LEFT JOIN my_list_music_info_order o
                       ON m.listId = o.listId AND m.id = o.musicInfoId
                     WHERE m.listId = ?1
                     ORDER BY COALESCE(o.\"order\", 999999999) ASC, m.rowid ASC",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![list_id], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?
        };

        let mut existing_set: std::collections::HashSet<String> =
            current_ids.iter().cloned().collect();
        let mut newly_added = Vec::new();

        for music in musics {
            let meta_str = serde_json::to_string(&music.meta).unwrap_or_else(|_| "{}".to_string());
            tx.execute(
                "INSERT OR IGNORE INTO my_list_music_info (id, listId, name, singer, source, interval, meta)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    music.id,
                    list_id,
                    music.name,
                    music.singer,
                    music.source,
                    music.interval,
                    meta_str
                ],
            )
            .map_err(|e| e.to_string())?;

            if existing_set.insert(music.id.clone()) {
                newly_added.push(music.id.clone());
            }
        }

        if !newly_added.is_empty() {
            if add_to_top {
                newly_added.extend(current_ids);
                current_ids = newly_added;
            } else {
                current_ids.extend(newly_added);
            }

            tx.execute(
                "DELETE FROM my_list_music_info_order WHERE listId = ?1",
                params![list_id],
            )
            .map_err(|e| e.to_string())?;

            let mut insert_order = tx
                .prepare(
                    "INSERT INTO my_list_music_info_order (listId, musicInfoId, \"order\")
                     VALUES (?1, ?2, ?3)",
                )
                .map_err(|e| e.to_string())?;
            for (idx, mid) in current_ids.iter().enumerate() {
                insert_order
                    .execute(params![list_id, mid, idx as i64])
                    .map_err(|e| e.to_string())?;
            }
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn remove_list_musics(&self, list_id: &str, ids: &[String]) -> Result<(), String> {
        if ids.is_empty() {
            return Ok(());
        }
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for id in ids {
            tx.execute(
                "DELETE FROM my_list_music_info WHERE listId = ?1 AND id = ?2",
                params![list_id, id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "DELETE FROM my_list_music_info_order WHERE listId = ?1 AND musicInfoId = ?2",
                params![list_id, id],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_list_musics(&self, list_id: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM my_list_music_info WHERE listId = ?1",
            params![list_id],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM my_list_music_info_order WHERE listId = ?1",
            params![list_id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== URL Cache ====================

    pub fn get_music_url(&self, id: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().unwrap();
        conn.query_row(
            "SELECT url FROM music_url WHERE id = ?1 LIMIT 1",
            params![id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn save_music_url(&self, id: &str, url: &str) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM music_url WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO music_url (id, url) VALUES (?1, ?2)",
            params![id, url],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_music_urls(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM music_url", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== Lyric Cache (Base64 compatible with LX) ====================

    pub fn get_lyric(&self, id: &str) -> Result<Option<LyricInfoRecord>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT type, text FROM lyric WHERE id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![id], |row| {
                let kind: String = row.get(0)?;
                let raw_text: String = row.get(1)?;
                Ok((kind, raw_text))
            })
            .map_err(|e| e.to_string())?;

        let mut lyric: Option<String> = None;
        let mut tlyric: Option<String> = None;
        let mut rlyric: Option<String> = None;
        let mut lxlyric: Option<String> = None;
        let mut found = false;

        for row in rows {
            let (kind, raw_text) = row.map_err(|e| e.to_string())?;
            found = true;
            let decoded = decode_lx_lyric_text(&raw_text);
            match kind.as_str() {
                "lyric" => lyric = Some(decoded),
                "tlyric" => tlyric = Some(decoded),
                "rlyric" => rlyric = Some(decoded),
                "lxlyric" => lxlyric = Some(decoded),
                _ => {}
            }
        }

        if !found {
            return Ok(None);
        }

        Ok(Some(LyricInfoRecord {
            lyric: lyric.unwrap_or_default(),
            tlyric,
            rlyric,
            lxlyric,
        }))
    }

    pub fn save_lyric(&self, id: &str, source: &str, info: &LyricInfoRecord) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM lyric WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;

        let entries: Vec<(&str, &str)> = [
            Some(("lyric", info.lyric.as_str())),
            info.tlyric
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|s| ("tlyric", s)),
            info.rlyric
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|s| ("rlyric", s)),
            info.lxlyric
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|s| ("lxlyric", s)),
        ]
        .into_iter()
        .flatten()
        .collect();

        for (kind, text) in entries {
            let encoded = BASE64.encode(text.as_bytes());
            tx.execute(
                "INSERT INTO lyric (id, source, type, text) VALUES (?1, ?2, ?3, ?4)",
                params![id, source, kind, encoded],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn clear_lyrics(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute("DELETE FROM lyric", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== Other Source Cache ====================

    pub fn get_other_source(&self, source_id: &str) -> Result<Vec<MusicInfoRecord>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT id, name, singer, source, meta
                 FROM music_info_other_source
                 WHERE source_id = ?1
                 ORDER BY \"order\" ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![source_id], |row| {
                let meta_str: String = row.get(4)?;
                let meta: Value = serde_json::from_str(&meta_str).unwrap_or_else(|_| Value::Object(Default::default()));
                Ok(MusicInfoRecord {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    singer: row.get(2)?,
                    source: row.get(3)?,
                    interval: meta.get("interval").and_then(|v| v.as_str()).map(|s| s.to_string()),
                    meta,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn save_other_source(
        &self,
        source_id: &str,
        musics: &[MusicInfoRecord],
    ) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM music_info_other_source WHERE source_id = ?1",
            params![source_id],
        )
        .map_err(|e| e.to_string())?;
        for (idx, m) in musics.iter().enumerate() {
            let mut meta_val = m.meta.clone();
            if let Some(ref interval) = m.interval {
                if !interval.is_empty() {
                    if let Some(obj) = meta_val.as_object_mut() {
                        obj.entry("interval".to_string())
                            .or_insert_with(|| Value::String(interval.clone()));
                    }
                }
            }
            let meta_str = serde_json::to_string(&meta_val).unwrap_or_else(|_| "{}".to_string());
            tx.execute(
                "INSERT OR REPLACE INTO music_info_other_source
                 (source_id, id, source, name, singer, meta, \"order\")
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![source_id, m.id, m.source, m.name, m.singer, meta_str, idx as i64],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== Download List ====================

    pub fn get_download_list(&self) -> Result<Vec<DownloadTaskRecord>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare(
                "SELECT id, isComplate, status, statusText, progress_downloaded, progress_total,
                        url, quality, ext, fileName, filePath, musicInfo, position
                 FROM download_list ORDER BY position ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let is_complete_i: i64 = row.get(1)?;
                let music_str: String = row.get(11)?;
                let music_info: Value =
                    serde_json::from_str(&music_str).unwrap_or_else(|_| Value::Object(Default::default()));
                Ok(DownloadTaskRecord {
                    id: row.get(0)?,
                    is_complate: is_complete_i != 0,
                    status: row.get(2)?,
                    status_text: row.get(3)?,
                    progress_downloaded: row.get(4)?,
                    progress_total: row.get(5)?,
                    url: row.get(6)?,
                    quality: row.get(7)?,
                    ext: row.get(8)?,
                    file_name: row.get(9)?,
                    file_path: row.get(10)?,
                    music_info,
                    position: row.get(12)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn upsert_download_task(&self, task: &DownloadTaskRecord) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        let music_str =
            serde_json::to_string(&task.music_info).unwrap_or_else(|_| "{}".to_string());
        conn.execute(
            "INSERT OR REPLACE INTO download_list
             (id, isComplate, status, statusText, progress_downloaded, progress_total,
              url, quality, ext, fileName, filePath, musicInfo, position)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                task.id,
                if task.is_complate { 1 } else { 0 },
                task.status,
                task.status_text,
                task.progress_downloaded,
                task.progress_total,
                task.url,
                task.quality,
                task.ext,
                task.file_name,
                task.file_path,
                music_str,
                task.position
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn remove_download_tasks(&self, ids: &[String]) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for id in ids {
            tx.execute("DELETE FROM download_list WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn pause_unfinished_downloads(&self) -> Result<(), String> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE download_list
             SET status = 'pause', statusText = '已暂停'
             WHERE isComplate = 0 AND status IN ('run', 'waiting')",
            [],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== Dislike List ====================

    pub fn get_dislike_list(&self) -> Result<Vec<DislikeRuleRecord>, String> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn
            .prepare("SELECT type, content, meta FROM dislike_list")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(DislikeRuleRecord {
                    r#type: row.get(0)?,
                    content: row.get(1)?,
                    meta: row.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
    }

    pub fn save_dislike_list(&self, rules: &[DislikeRuleRecord]) -> Result<(), String> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM dislike_list", [])
            .map_err(|e| e.to_string())?;
        for r in rules {
            tx.execute(
                "INSERT INTO dislike_list (type, content, meta) VALUES (?1, ?2, ?3)",
                params![r.r#type, r.content, r.meta],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== Legacy LX Music DB Importer ====================

    pub fn import_legacy_db(&self, legacy_db_path: &Path) -> Result<(usize, usize, usize, usize), String> {
        if !legacy_db_path.exists() {
            return Ok((0, 0, 0, 0));
        }

        let src = Connection::open_with_flags(
            legacy_db_path,
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .map_err(|e| format!("Failed to open legacy DB {:?}: {}", legacy_db_path, e))?;

        let mut lists_imported = 0usize;
        let mut musics_imported = 0usize;
        let mut lyrics_imported = 0usize;
        let mut dislikes_imported = 0usize;

        let mut dst = self.conn.lock().unwrap();
        let tx = dst.transaction().map_err(|e| e.to_string())?;

        // 1. User playlists
        if let Ok(mut stmt) = src.prepare(
            "SELECT id, name, source, sourceListId, position, locationUpdateTime FROM my_list",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                ))
            }) {
                for row in rows.flatten() {
                    let changed = tx
                        .execute(
                            "INSERT OR IGNORE INTO my_list (id, name, source, sourceListId, position, locationUpdateTime)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                            params![row.0, row.1, row.2, row.3, row.4, row.5],
                        )
                        .unwrap_or(0);
                    lists_imported += changed;
                }
            }
        }

        // 2. Playlist songs + ordering
        if let Ok(mut stmt) = src.prepare(
            "SELECT id, listId, name, singer, source, interval, meta FROM my_list_music_info",
        ) {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                ))
            }) {
                for row in rows.flatten() {
                    let changed = tx
                        .execute(
                            "INSERT OR IGNORE INTO my_list_music_info (id, listId, name, singer, source, interval, meta)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                            params![row.0, row.1, row.2, row.3, row.4, row.5, row.6],
                        )
                        .unwrap_or(0);
                    musics_imported += changed;
                }
            }
        }

        if let Ok(mut stmt) =
            src.prepare("SELECT listId, musicInfoId, \"order\" FROM my_list_music_info_order")
        {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            }) {
                for row in rows.flatten() {
                    let exists: i64 = tx
                        .query_row(
                            "SELECT COUNT(*) FROM my_list_music_info_order WHERE listId = ?1 AND musicInfoId = ?2",
                            params![row.0, row.1],
                            |r| r.get(0),
                        )
                        .unwrap_or(0);
                    if exists == 0 {
                        let _ = tx.execute(
                            "INSERT INTO my_list_music_info_order (listId, musicInfoId, \"order\")
                             VALUES (?1, ?2, ?3)",
                            params![row.0, row.1, row.2],
                        );
                    }
                }
            }
        }

        // 3. Cached lyrics
        if let Ok(mut stmt) = src.prepare("SELECT id, source, type, text FROM lyric") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                ))
            }) {
                for row in rows.flatten() {
                    let exists: i64 = tx
                        .query_row(
                            "SELECT COUNT(*) FROM lyric WHERE id = ?1 AND type = ?2",
                            params![row.0, row.2],
                            |r| r.get(0),
                        )
                        .unwrap_or(0);
                    if exists == 0 {
                        if tx
                            .execute(
                                "INSERT INTO lyric (id, source, type, text) VALUES (?1, ?2, ?3, ?4)",
                                params![row.0, row.1, row.2, row.3],
                            )
                            .is_ok()
                        {
                            lyrics_imported += 1;
                        }
                    }
                }
            }
        }

        // 4. Dislike rules
        if let Ok(mut stmt) = src.prepare("SELECT type, content, meta FROM dislike_list") {
            if let Ok(rows) = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            }) {
                for row in rows.flatten() {
                    let exists: i64 = tx
                        .query_row(
                            "SELECT COUNT(*) FROM dislike_list WHERE type = ?1 AND content = ?2",
                            params![row.0, row.1],
                            |r| r.get(0),
                        )
                        .unwrap_or(0);
                    if exists == 0 {
                        if tx
                            .execute(
                                "INSERT INTO dislike_list (type, content, meta) VALUES (?1, ?2, ?3)",
                                params![row.0, row.1, row.2],
                            )
                            .is_ok()
                        {
                            dislikes_imported += 1;
                        }
                    }
                }
            }
        }

        tx.commit().map_err(|e| e.to_string())?;
        Ok((lists_imported, musics_imported, lyrics_imported, dislikes_imported))
    }

    // ==================== Cache Stats & Playlist Backup/Restore ====================

    pub fn get_cache_stats(&self, db_path: &Path) -> Result<CacheStats, String> {
        let conn = self.conn.lock().unwrap();
        let url_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM music_url", [], |r| r.get(0))
            .unwrap_or(0);
        let lyric_count: i64 = conn
            .query_row("SELECT COUNT(DISTINCT id) FROM lyric", [], |r| r.get(0))
            .unwrap_or(0);
        let other_source_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM music_info_other_source", [], |r| {
                r.get(0)
            })
            .unwrap_or(0);
        let mut wal_path = db_path.as_os_str().to_os_string();
        wal_path.push("-wal");
        let mut shm_path = db_path.as_os_str().to_os_string();
        shm_path.push("-shm");
        let db_size_bytes = std::fs::metadata(db_path).map(|m| m.len()).unwrap_or(0)
            + std::fs::metadata(Path::new(&wal_path))
                .map(|m| m.len())
                .unwrap_or(0)
            + std::fs::metadata(Path::new(&shm_path))
                .map(|m| m.len())
                .unwrap_or(0);
        Ok(CacheStats {
            url_count: url_count.max(0) as usize,
            lyric_count: lyric_count.max(0) as usize,
            other_source_count: other_source_count.max(0) as usize,
            db_size_bytes,
        })
    }

    pub fn export_playlists_backup(&self) -> Result<(Value, usize), String> {
        let conn = self.conn.lock().unwrap();
        let default_list = Self::get_list_musics_with_conn(&conn, "default")?;
        let love_list = Self::get_list_musics_with_conn(&conn, "love")?;
        let user_lists = Self::get_user_lists_with_conn(&conn)?;
        let mut total_musics = default_list.len() + love_list.len();
        let mut serialized_lists = Vec::with_capacity(user_lists.len());
        for list in user_lists {
            let musics = Self::get_list_musics_with_conn(&conn, &list.id)?;
            total_musics += musics.len();
            serialized_lists.push(serde_json::json!({
                "id": list.id,
                "name": list.name,
                "source": list.source,
                "sourceListId": list.source_list_id,
                "position": list.position,
                "locationUpdateTime": list.location_update_time,
                "musics": musics,
            }));
        }
        drop(conn);
        let exported_at = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let payload = serde_json::json!({
            "version": 1,
            "type": "lx-music-tauri-backup",
            "exportedAt": exported_at,
            "defaultList": default_list,
            "loveList": love_list,
            "userLists": serialized_lists,
        });
        Ok((payload, total_musics))
    }

    pub fn validate_playlists_backup(&self, data: &Value) -> Result<(), String> {
        let backup_type = data.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if backup_type == "lx-music-tauri-settings-backup"
            || ((data.get("settings").is_some() || data.get("setting").is_some())
                && data.get("defaultList").is_none()
                && data.get("loveList").is_none()
                && data.get("userLists").is_none()
                && data.get("musicSheets").is_none())
        {
            return Err("该文件是设置备份，请在「设置备份」中导入".to_string());
        }

        if data.get("defaultList").is_some()
            || data.get("loveList").is_some()
            || data.get("userLists").is_some()
        {
            for key in ["defaultList", "loveList"] {
                if let Some(value) = data.get(key) {
                    serde_json::from_value::<Vec<MusicInfoRecord>>(value.clone())
                        .map_err(|e| format!("备份文件 {} 字段格式无效: {}", key, e))?;
                }
            }
            if let Some(lists) = data.get("userLists") {
                let lists = lists
                    .as_array()
                    .ok_or_else(|| "备份文件 userLists 必须为数组".to_string())?;
                for item in lists {
                    let Some(_id) = item.get("id").and_then(Value::as_str).filter(|id| !id.is_empty()) else {
                        continue;
                    };
                    if let Some(musics) = item.get("musics") {
                        let name = item
                            .get("name")
                            .and_then(Value::as_str)
                            .unwrap_or("导入歌单");
                        serde_json::from_value::<Vec<MusicInfoRecord>>(musics.clone())
                            .map_err(|e| format!("歌单「{}」歌曲列表格式无效: {}", name, e))?;
                    }
                }
            }
            return Ok(());
        }

        if data.get("musicSheets").and_then(Value::as_array).is_some() {
            return Ok(());
        }

        Err("无法识别的备份文件格式（支持 Enjo Music / LX Music 与 MusicFreeDesktop JSON 备份）".into())
    }

    pub fn import_playlists_backup(
        &self,
        data: &Value,
        overwrite: bool,
    ) -> Result<BackupRestoreReport, String> {
        struct StagedList {
            record: UserListRecord,
            musics: Vec<MusicInfoRecord>,
        }

        let mut staged_default: Vec<MusicInfoRecord> = Vec::new();
        let mut staged_love: Vec<MusicInfoRecord> = Vec::new();
        let mut staged_user_lists: Vec<StagedList> = Vec::new();
        let mut skipped_local = 0usize;

        let filter_valid_musics =
            |items: Vec<MusicInfoRecord>, skipped: &mut usize| -> Vec<MusicInfoRecord> {
                let mut valid = Vec::with_capacity(items.len());
                for item in items {
                    if item.source == "local" {
                        let exists = item
                            .meta
                            .get("filePath")
                            .and_then(|v| v.as_str())
                            .map(|p| Path::new(p).exists())
                            .unwrap_or(false);
                        if !exists {
                            *skipped += 1;
                            continue;
                        }
                    }
                    valid.push(item);
                }
                valid
            };

        // Stage 1: Parse and validate the entire backup payload BEFORE mutating SQLite
        let backup_type = data.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if backup_type == "lx-music-tauri-settings-backup"
            || ((data.get("settings").is_some() || data.get("setting").is_some())
                && data.get("defaultList").is_none()
                && data.get("loveList").is_none()
                && data.get("userLists").is_none()
                && data.get("musicSheets").is_none())
        {
            return Err("该文件是设置备份，请在「设置备份」中导入".to_string());
        }

        if data.get("defaultList").is_some()
            || data.get("loveList").is_some()
            || data.get("userLists").is_some()
        {
            if let Some(arr) = data.get("defaultList") {
                let items = serde_json::from_value::<Vec<MusicInfoRecord>>(arr.clone())
                    .map_err(|e| format!("备份文件 defaultList 字段格式无效: {}", e))?;
                staged_default = filter_valid_musics(items, &mut skipped_local);
            }
            if let Some(arr) = data.get("loveList") {
                let items = serde_json::from_value::<Vec<MusicInfoRecord>>(arr.clone())
                    .map_err(|e| format!("备份文件 loveList 字段格式无效: {}", e))?;
                staged_love = filter_valid_musics(items, &mut skipped_local);
            }
            if let Some(lists_val) = data.get("userLists") {
                let lists = lists_val
                    .as_array()
                    .ok_or_else(|| "备份文件 userLists 必须为数组".to_string())?;
                for (idx, item) in lists.iter().enumerate() {
                    let Some(id) = item.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                        continue;
                    };
                    let name = item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("导入歌单")
                        .to_string();
                    let musics = if let Some(musics_val) = item.get("musics") {
                        let parsed =
                            serde_json::from_value::<Vec<MusicInfoRecord>>(musics_val.clone())
                                .map_err(|e| format!("歌单「{}」歌曲列表格式无效: {}", name, e))?;
                        filter_valid_musics(parsed, &mut skipped_local)
                    } else {
                        Vec::new()
                    };
                    if id == "default" {
                        staged_default.extend(musics);
                        continue;
                    }
                    if id == "love" {
                        staged_love.extend(musics);
                        continue;
                    }
                    staged_user_lists.push(StagedList {
                        record: UserListRecord {
                            id: id.to_string(),
                            name,
                            source: item
                                .get("source")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            source_list_id: item
                                .get("sourceListId")
                                .and_then(|v| v.as_str())
                                .map(|s| s.to_string()),
                            position: idx as i64,
                            location_update_time: item
                                .get("locationUpdateTime")
                                .and_then(|v| v.as_i64()),
                        },
                        musics,
                    });
                }
            }
        } else if let Some(sheets) = data.get("musicSheets").and_then(|v| v.as_array()) {
            // Format B: MusicFreeDesktop backup (`musicSheets`)
            for (idx, sheet) in sheets.iter().enumerate() {
                let raw_id = sheet
                    .get("id")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let title = sheet
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("导入歌单");

                let mut converted = Vec::new();
                if let Some(tracks) = sheet.get("musicList").and_then(|v| v.as_array()) {
                    for t in tracks {
                        let sid = t
                            .get("id")
                            .and_then(|v| {
                                v.as_str()
                                    .map(|s| s.to_string())
                                    .or_else(|| v.as_i64().map(|n| n.to_string()))
                            })
                            .unwrap_or_default();
                        let name = t
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or("未知歌曲")
                            .to_string();
                        if sid.is_empty() && name == "未知歌曲" {
                            continue;
                        }
                        let singer = t
                            .get("artist")
                            .and_then(|v| v.as_str())
                            .unwrap_or("未知歌手")
                            .to_string();
                        let source = t
                            .get("platform")
                            .and_then(|v| v.as_str())
                            .unwrap_or("kw")
                            .to_string();
                        let album = t.get("album").and_then(|v| v.as_str()).unwrap_or("");
                        let pic = t.get("artwork").and_then(|v| v.as_str()).unwrap_or("");
                        converted.push(MusicInfoRecord {
                            id: format!("{}_{}", source, sid),
                            name,
                            singer,
                            source,
                            interval: None,
                            meta: serde_json::json!({
                                "songId": sid,
                                "albumName": album,
                                "picUrl": pic,
                            }),
                        });
                    }
                }
                let valid = filter_valid_musics(converted, &mut skipped_local);
                if raw_id == "favorite" {
                    staged_love.extend(valid);
                } else {
                    let lid = if raw_id.is_empty() {
                        format!("userlist_mf_{}", idx)
                    } else {
                        format!("userlist_mf_{}", raw_id)
                    };
                    staged_user_lists.push(StagedList {
                        record: UserListRecord {
                            id: lid,
                            name: title.to_string(),
                            source: None,
                            source_list_id: None,
                            position: idx as i64,
                            location_update_time: None,
                        },
                        musics: valid,
                    });
                }
            }
        } else {
            return Err(
                "无法识别的备份文件格式（支持 Enjo Music / LX Music 与 MusicFreeDesktop JSON 备份）"
                    .into(),
            );
        }

        // Stage 2: Execute entire restore atomically in a single SQLite transaction
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction().map_err(|e| e.to_string())?;

        if overwrite {
            tx.execute("DELETE FROM my_list", [])
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM my_list_music_info", [])
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM my_list_music_info_order", [])
                .map_err(|e| e.to_string())?;
        }

        let mut existing_list_ids: std::collections::HashSet<String> = {
            let mut stmt = tx
                .prepare("SELECT id FROM my_list")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<Result<std::collections::HashSet<_>, _>>()
                .map_err(|e| e.to_string())?
        };
        let mut next_pos: i64 = tx
            .query_row("SELECT COALESCE(MAX(position) + 1, 0) FROM my_list", [], |r| {
                r.get(0)
            })
            .unwrap_or(0);

        let insert_list_musics = |tx: &rusqlite::Transaction<'_>,
                                  list_id: &str,
                                  musics: &[MusicInfoRecord]|
         -> Result<usize, String> {
            if musics.is_empty() {
                return Ok(0);
            }
            let mut current_ids: Vec<String> = {
                let mut stmt = tx
                    .prepare(
                        "SELECT m.id FROM my_list_music_info m
                         LEFT JOIN my_list_music_info_order o
                           ON m.listId = o.listId AND m.id = o.musicInfoId
                         WHERE m.listId = ?1
                         ORDER BY COALESCE(o.\"order\", 999999999) ASC, m.rowid ASC",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![list_id], |r| r.get::<_, String>(0))
                    .map_err(|e| e.to_string())?;
                rows.collect::<Result<Vec<_>, _>>()
                    .map_err(|e| e.to_string())?
            };
            let mut existing_set: std::collections::HashSet<String> =
                current_ids.iter().cloned().collect();
            let mut added_count = 0usize;
            for music in musics {
                let meta_str =
                    serde_json::to_string(&music.meta).unwrap_or_else(|_| "{}".to_string());
                tx.execute(
                    "INSERT OR IGNORE INTO my_list_music_info (id, listId, name, singer, source, interval, meta)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        music.id,
                        list_id,
                        music.name,
                        music.singer,
                        music.source,
                        music.interval,
                        meta_str,
                    ],
                )
                .map_err(|e| e.to_string())?;
                if existing_set.insert(music.id.clone()) {
                    current_ids.push(music.id.clone());
                    added_count += 1;
                }
            }
            tx.execute(
                "DELETE FROM my_list_music_info_order WHERE listId = ?1",
                params![list_id],
            )
            .map_err(|e| e.to_string())?;
            for (idx, mid) in current_ids.iter().enumerate() {
                tx.execute(
                    "INSERT INTO my_list_music_info_order (listId, musicInfoId, \"order\") VALUES (?1, ?2, ?3)",
                    params![list_id, mid, idx as i64],
                )
                .map_err(|e| e.to_string())?;
            }
            Ok(added_count)
        };

        let mut lists_restored = 0usize;
        let mut musics_restored = 0usize;

        if !staged_default.is_empty() {
            musics_restored += insert_list_musics(&tx, "default", &staged_default)?;
        }
        if !staged_love.is_empty() {
            musics_restored += insert_list_musics(&tx, "love", &staged_love)?;
        }

        for list in staged_user_lists {
            let is_new = existing_list_ids.insert(list.record.id.clone());
            if is_new {
                tx.execute(
                    "INSERT INTO my_list (id, name, source, sourceListId, position, locationUpdateTime)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        list.record.id,
                        list.record.name,
                        list.record.source,
                        list.record.source_list_id,
                        next_pos,
                        list.record.location_update_time,
                    ],
                )
                .map_err(|e| e.to_string())?;
                next_pos += 1;
            }
            let added = insert_list_musics(&tx, &list.record.id, &list.musics)?;
            if is_new || added > 0 {
                lists_restored += 1;
            }
            musics_restored += added;
        }

        tx.commit().map_err(|e| e.to_string())?;

        Ok(BackupRestoreReport {
            lists_restored,
            musics_restored,
            skipped_local,
        })
    }
}

fn decode_lx_lyric_text(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }
    let trimmed = raw.trim();
    if trimmed.contains('[') || trimmed.chars().any(|c| c.is_whitespace()) {
        return raw.to_string();
    }
    if let Ok(bytes) = BASE64.decode(trimmed) {
        if let Ok(text) = String::from_utf8(bytes) {
            if text
                .chars()
                .all(|c| !c.is_control() || matches!(c, '\r' | '\n' | '\t'))
            {
                return text;
            }
        }
    }
    raw.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn test_lx_v2_schema_and_crud() {
        let db = Database::open_in_memory().unwrap();
        let list = UserListRecord {
            id: "userlist_1".into(),
            name: "My Favorites".into(),
            source: None,
            source_list_id: None,
            position: 0,
            location_update_time: None,
        };
        db.create_user_list(&list).unwrap();
        assert_eq!(db.get_user_lists().unwrap().len(), 1);

        let song1 = MusicInfoRecord {
            id: "kw_1001".into(),
            name: "Song A".into(),
            singer: "Artist A".into(),
            source: "kw".into(),
            interval: Some("03:45".into()),
            meta: json!({ "songId": "1001", "albumName": "Album 1" }),
        };
        let song2 = MusicInfoRecord {
            id: "wy_2002".into(),
            name: "Song B".into(),
            singer: "Artist B".into(),
            source: "wy".into(),
            interval: Some("04:10".into()),
            meta: json!({ "songId": "2002" }),
        };
        db.add_list_musics("default", &[song1.clone()], false).unwrap();
        db.add_list_musics("default", &[song2.clone()], true).unwrap();

        let musics = db.get_list_musics("default", 0, 100).unwrap();
        assert_eq!(musics.len(), 2);
        assert_eq!(musics[0].id, "wy_2002");
        assert_eq!(musics[1].id, "kw_1001");

        let lyric = LyricInfoRecord {
            lyric: "[00:00.00]Hello 世界".into(),
            tlyric: Some("[00:00.00]你好世界".into()),
            rlyric: None,
            lxlyric: None,
        };
        db.save_lyric("kw_1001", "kw", &lyric).unwrap();
        let loaded = db.get_lyric("kw_1001").unwrap().unwrap();
        assert_eq!(loaded.lyric, "[00:00.00]Hello 世界");
        assert_eq!(loaded.tlyric.as_deref(), Some("[00:00.00]你好世界"));
    }

    #[test]
    fn large_playlist_pages_preserve_order_and_limit_covers() {
        let db = Database::open_in_memory().unwrap();
        let songs: Vec<_> = (0..1001).map(|index| MusicInfoRecord {
            id: format!("track_{index}"),
            name: format!("Song {index}"),
            singer: "Test".into(),
            source: "local".into(),
            interval: None,
            meta: json!({"picUrl": format!("cover_{}", index / 2)}),
        }).collect();
        db.add_list_musics("love", &songs[1..], false).unwrap();
        db.add_list_musics("love", &songs[..1], true).unwrap();
        assert_eq!(db.get_love_ids().unwrap().len(), songs.len());
        assert_eq!(db.get_list_covers("love").unwrap(), ["cover_0", "cover_1", "cover_2", "cover_3"]);
        for offset in (0..songs.len()).step_by(100) {
            let page = db.get_list_musics("love", offset as u32, 5000).unwrap();
            assert_eq!(page.len(), 100.min(songs.len() - offset));
            for (index, song) in page.iter().enumerate() {
                assert_eq!(song.id, songs[offset + index].id);
            }
        }
        assert!(db.get_list_musics("love", 1001, 100).unwrap().is_empty());
    }

    #[test]
    fn invalid_playlist_backup_fails_preflight_without_mutation() {
        let db = Database::open_in_memory().unwrap();
        let before = db.get_user_lists().unwrap();
        let invalid = json!({
            "type": "lx-music-tauri-backup",
            "defaultList": "not-an-array",
        });

        assert!(db.validate_playlists_backup(&invalid).is_err());
        assert_eq!(db.get_user_lists().unwrap().len(), before.len());
    }
}
