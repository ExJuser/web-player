import { mkdir, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readJsonFile } from "./jsonFiles.mjs";

const schemaVersion = 9;
const playerStoreVersion = 6;
const photoAlbumStoreVersion = 1;
// 影片处理任务快照保留条数：既要够看清"上一次为什么失败/什么时候跑完"，
// 又要装得下还没跑的等待队列（几十个排队任务是正常用法，按 20 条修剪会把它们删掉）。
const mediaProcessingTaskHistoryLimit = 200;

function now() {
  return Date.now();
}

function stringifyJson(value) {
  return JSON.stringify(value ?? null);
}

function parseJson(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function normalizeTagKey(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .trim();
}

function normalizeActorKey(value) {
  return String(value ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim().toLowerCase();
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function isValidActivityDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function normalizeDuplicateDetections(store) {
  const detections = {};
  for (const mode of ["all", "anime", "special"]) {
    const result = asObject(store.duplicateDetections)[mode];
    if (result && typeof result === "object" && !Array.isArray(result) && Array.isArray(result.pairs)) {
      detections[mode] = { ...result, mode };
    }
  }

  const legacy = store.duplicateDetection;
  if (legacy && typeof legacy === "object" && !Array.isArray(legacy) && Array.isArray(legacy.pairs)) {
    const mode = ["all", "anime", "special"].includes(legacy.mode)
      ? legacy.mode
      : typeof legacy.scopeKey === "string" && ["all", "anime", "special"].includes(legacy.scopeKey.split("\n")[0])
        ? legacy.scopeKey.split("\n")[0]
        : null;
    if (mode && !detections[mode]) detections[mode] = { ...legacy, mode };
  }

  return detections;
}

function allRows(statement, ...params) {
  return statement.all(...params);
}

// 本地缓存状态里的"数据库"部分：把 web-player.sqlite 里的表按用途分组，
// 每组只报行数（不猜字节数，避免给出撒谎的体积），并说明能不能清、清了怎么重建。
// 表名写死在常量里，不拼接外部输入。
export const databaseCacheGroupDefinitions = [
  {
    id: "db-meta-index",
    label: "元数据与索引",
    tables: ["meta", "media_roots", "library_metadata", "cache_entries"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "应用索引与媒体根目录记录：影片列表就靠它，不清除。",
  },
  {
    id: "db-playback",
    label: "播放数据",
    tables: ["video_progress", "video_favorites", "video_tags", "video_ratings", "video_comments", "video_stats", "watch_activity", "danmaku_selections"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "播放进度、收藏、标签、评分、评价、观看统计：持久化数据，不清除。",
  },
  {
    id: "db-player-settings",
    label: "播放器设置",
    tables: ["player_preferences", "player_settings"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "各媒体库的播放器偏好与设置：持久化数据，不清除。",
  },
  {
    id: "db-timeline-markers",
    label: "时间轴片段数据",
    tables: ["video_highlights", "video_edit_segments"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "高能片段与剪辑片段的时间轴标记：持久化数据，不清除。",
  },
  {
    id: "db-actor-organize",
    label: "演员与整理数据",
    tables: ["actors", "actor_aliases", "actor_tag_definitions", "video_actor_overrides", "video_actor_override_members", "tag_merge_decisions", "video_version_groups", "video_version_group_members", "duplicate_detections"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "演员档案、标签合并决定、版本关系与重复检测结果：持久化数据，不清除。",
  },
  {
    id: "db-subtitle-danmaku",
    label: "字幕与弹幕记录",
    tables: ["embedded_subtitles", "danmaku_preferences"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "内封字幕索引与弹幕显示偏好：持久化数据，不清除。",
  },
  {
    id: "db-photo-albums",
    label: "看图持久化数据",
    tables: ["photo_album_favorites", "photo_album_progress", "photo_album_cover_preferences", "photo_album_tags", "photo_album_preferences"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "看图收藏、进度、封面偏好与标签：持久化数据，不清除。",
  },
  {
    id: "db-media-scan-index",
    label: "媒体扫描目录索引",
    tables: ["media_scan_directories", "media_scan_entries"],
    updatedAtColumn: "updated_at",
    clearable: true,
    note: "上次扫描的目录指纹与文件清单（含库外文件清单）：清除后下次扫描重建，只影响扫描速度。",
  },
  {
    id: "db-media-scan-commits",
    label: "媒体扫描提交标记",
    tables: ["media_scan_root_commits"],
    updatedAtColumn: "committed_at",
    clearable: true,
    note: "每个媒体库最近一次成功扫描提交的 run_id：库外文件清单靠它判断新鲜度。清除后清单会显示为陈旧，重新扫描即恢复。",
  },
  {
    id: "db-media-scan-runs",
    label: "媒体扫描历史",
    tables: ["media_scan_runs"],
    updatedAtColumn: "started_at",
    clearable: true,
    note: "每次媒体库扫描的运行记录（会随时间越积越多）：清除不影响媒体库，只丢失历史排查信息。",
  },
  {
    id: "db-media-processing-tasks",
    label: "影片处理任务记录",
    tables: ["media_processing_tasks"],
    updatedAtColumn: "updated_at",
    clearable: true,
    note: "马赛克修复 / 剪辑拼接 / 高能识别的任务队列与历史快照（等待中、在跑与最近的结束记录）：清除后正在跑的任务不会中断，但排队中的任务会连身份一起丢掉、刷新页面也看不到进度与失败原因。",
  },
  {
    id: "db-media-root-scan",
    label: "媒体库扫描缓存",
    tables: ["media_root_scan_caches"],
    updatedAtColumn: "updated_at",
    clearable: true,
    note: "整库扫描结果快照：清除后首次打开媒体库需要重新扫描。",
  },
  {
    id: "db-media-probe",
    label: "兼容性探测缓存",
    tables: ["media_probe_cache"],
    updatedAtColumn: "updated_at",
    clearable: true,
    note: "播放前对文件做的兼容性探测结果：清除后按需重新探测。",
  },
  {
    id: "db-recommendation-segments",
    label: "刷片片段池",
    tables: ["recommendation_segments"],
    updatedAtColumn: "updated_at",
    clearable: true,
    note: "每部影片的推荐片段池：清除后需在刷片页重新分析全库片段。",
  },
  {
    id: "db-recommendation-feedback",
    label: "刷片曝光与反馈",
    tables: ["recommendation_feedback"],
    updatedAtColumn: "updated_at",
    clearable: false,
    note: "刷片曝光记录与喜欢/跳过反馈：推荐流的会话依据，不清除。",
  },
];

// 看图扫描缓存存的是数据库里的三张表，但清空必须走 clearPhotoAlbumScanCache()（级联删除），
// 所以它的分组定义交给外部组装。
export const photoAlbumScanCacheGroupDefinition = {
  id: "db-photo-album-scan",
  label: "看图扫描缓存",
  tables: ["photo_album_scan_roots", "photo_album_scan_albums", "photo_album_scan_images"],
  updatedAtColumn: "updated_at",
  clearable: true,
  note: "看图目录的扫描结果：清除后下次进入看图模式重新扫描。",
};

export class LocalDataSqliteStore {
  constructor({ dataRoot, librariesRoot, photoAlbumsRoot, indexPath, globalDataPath }) {
    this.dataRoot = dataRoot;
    this.librariesRoot = librariesRoot;
    this.photoAlbumsRoot = photoAlbumsRoot;
    this.indexPath = indexPath;
    this.globalDataPath = globalDataPath;
    this.databasePath = path.join(dataRoot, "web-player.sqlite");
    this.db = null;
  }

  async initialize() {
    await mkdir(this.dataRoot, { recursive: true });
    this.db = new DatabaseSync(this.databasePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -32768;
      PRAGMA mmap_size = 134217728;
    `);
    this.createSchema();
    await this.importLegacyJsonOnce();
    await this.importLegacyRecommendationsOnce();
    this.db.exec("PRAGMA optimize;");
  }

  close() {
    this.db?.close();
    this.db = null;
  }

  createSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS media_roots (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        source TEXT,
        path TEXT,
        local_path TEXT,
        basename TEXT,
        status TEXT,
        video_count INTEGER NOT NULL DEFAULT 0,
        scanned_files INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS library_metadata (
        library_id TEXT PRIMARY KEY,
        metadata_json TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS video_progress (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        "current_time" REAL NOT NULL,
        duration REAL NOT NULL,
        completed INTEGER NOT NULL,
        history_json TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS video_favorites (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS video_tags (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        tag_key TEXT NOT NULL,
        tag_label TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id, tag_key)
      );

      CREATE TABLE IF NOT EXISTS actors (
        library_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, actor_id)
      );

      CREATE TABLE IF NOT EXISTS actor_aliases (
        library_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        alias_key TEXT NOT NULL,
        alias_label TEXT NOT NULL,
        PRIMARY KEY (library_id, alias_key)
      );

      CREATE TABLE IF NOT EXISTS actor_tag_definitions (
        library_id TEXT NOT NULL,
        tag_key TEXT NOT NULL,
        tag_label TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, tag_key)
      );

      CREATE TABLE IF NOT EXISTS video_actor_overrides (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS video_actor_override_members (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id, actor_id)
      );

      CREATE TABLE IF NOT EXISTS video_ratings (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        rating REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS video_comments (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        comment_text TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS video_stats (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        total_played_seconds REAL NOT NULL,
        play_count INTEGER NOT NULL,
        duration_seconds REAL NOT NULL,
        emission_count INTEGER NOT NULL,
        last_emission_at INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS watch_activity (
        library_id TEXT NOT NULL,
        activity_date TEXT NOT NULL,
        video_id TEXT NOT NULL,
        watched_seconds REAL NOT NULL,
        play_count INTEGER NOT NULL,
        completed_count INTEGER NOT NULL,
        emission_count INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, activity_date, video_id)
      );

      CREATE TABLE IF NOT EXISTS video_highlights (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        highlight_id TEXT NOT NULL,
        start_time REAL NOT NULL,
        end_time REAL NOT NULL,
        tag_label TEXT,
        source TEXT NOT NULL DEFAULT 'manual',
        confidence REAL,
        detected_start_time REAL,
        analyzer_version INTEGER,
        adjusted_at INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id, highlight_id)
      );

      CREATE TABLE IF NOT EXISTS video_edit_segments (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        segment_id TEXT NOT NULL,
        start_time REAL NOT NULL,
        end_time REAL NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id, segment_id)
      );

      CREATE TABLE IF NOT EXISTS video_version_groups (
        library_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        source_video_id TEXT,
        confidence TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, group_id)
      );

      CREATE TABLE IF NOT EXISTS video_version_group_members (
        library_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        role TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        source TEXT NOT NULL,
        PRIMARY KEY (library_id, group_id, video_id),
        FOREIGN KEY (library_id, group_id) REFERENCES video_version_groups(library_id, group_id) ON DELETE CASCADE
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS video_version_group_members_video_idx
      ON video_version_group_members(library_id, video_id);

      CREATE TABLE IF NOT EXISTS tag_merge_decisions (
        library_id TEXT NOT NULL,
        decision_key TEXT NOT NULL,
        from_label TEXT NOT NULL,
        to_label TEXT NOT NULL,
        decision TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, decision_key)
      );

      CREATE TABLE IF NOT EXISTS embedded_subtitles (
        library_id TEXT NOT NULL,
        subtitle_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        format TEXT NOT NULL,
        track_json TEXT NOT NULL,
        PRIMARY KEY (library_id, subtitle_id)
      );

      CREATE TABLE IF NOT EXISTS danmaku_selections (
        library_id TEXT NOT NULL,
        video_id TEXT NOT NULL,
        source_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        provider TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (library_id, video_id)
      );

      CREATE TABLE IF NOT EXISTS danmaku_preferences (
        library_id TEXT PRIMARY KEY,
        preferences_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_preferences (
        library_id TEXT PRIMARY KEY,
        preferences_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS player_settings (
        library_id TEXT PRIMARY KEY,
        settings_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS duplicate_detections (
        library_id TEXT PRIMARY KEY,
        detections_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS photo_album_favorites (
        album_id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS photo_album_progress (
        album_id TEXT PRIMARY KEY,
        image_index INTEGER NOT NULL,
        completed INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS photo_album_cover_preferences (
        album_id TEXT PRIMARY KEY,
        image_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS photo_album_tags (
        album_id TEXT NOT NULL,
        tag_key TEXT NOT NULL,
        tag_label TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (album_id, tag_key)
      );

      CREATE TABLE IF NOT EXISTS photo_album_preferences (
        scope TEXT PRIMARY KEY,
        preferences_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS photo_album_scan_roots (
        root_id TEXT PRIMARY KEY,
        root_name TEXT NOT NULL,
        scanned_files INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS photo_album_scan_roots_updated_at_idx
      ON photo_album_scan_roots(updated_at DESC);

      CREATE TABLE IF NOT EXISTS photo_album_scan_albums (
        root_id TEXT NOT NULL,
        album_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        title TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        media_root_id TEXT NOT NULL,
        media_root_label TEXT NOT NULL,
        cover_image_url TEXT NOT NULL,
        image_count INTEGER NOT NULL,
        total_size INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        folder_modified_at INTEGER,
        first_image_json TEXT,
        PRIMARY KEY (root_id, album_id),
        FOREIGN KEY (root_id) REFERENCES photo_album_scan_roots(root_id) ON DELETE CASCADE
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS photo_album_scan_albums_order_idx
      ON photo_album_scan_albums(root_id, position);

      CREATE TABLE IF NOT EXISTS photo_album_scan_images (
        root_id TEXT NOT NULL,
        album_id TEXT NOT NULL,
        image_id TEXT NOT NULL,
        position INTEGER NOT NULL,
        name TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        url TEXT NOT NULL,
        size INTEGER NOT NULL,
        last_modified INTEGER NOT NULL,
        media_root_id TEXT NOT NULL,
        image_index INTEGER NOT NULL,
        PRIMARY KEY (root_id, album_id, image_id),
        FOREIGN KEY (root_id, album_id) REFERENCES photo_album_scan_albums(root_id, album_id) ON DELETE CASCADE
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS photo_album_scan_images_order_idx
      ON photo_album_scan_images(root_id, album_id, position);

      CREATE TABLE IF NOT EXISTS media_root_scan_caches (
        cache_id TEXT PRIMARY KEY,
        scan_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS media_scan_directories (
        root_id TEXT NOT NULL,
        relative_directory TEXT NOT NULL,
        directory_fingerprint TEXT NOT NULL,
        record_json TEXT NOT NULL,
        last_scan_run TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (root_id, relative_directory)
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS media_scan_directories_run_idx
      ON media_scan_directories(last_scan_run);

      CREATE TABLE IF NOT EXISTS media_scan_entries (
        root_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        entry_type TEXT NOT NULL,
        size INTEGER NOT NULL,
        mtime INTEGER NOT NULL,
        scan_record_json TEXT NOT NULL,
        last_scan_run TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (root_id, relative_path)
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS media_scan_entries_run_idx
      ON media_scan_entries(last_scan_run);

      CREATE INDEX IF NOT EXISTS media_scan_entries_type_root_idx
      ON media_scan_entries(entry_type, root_id);

      -- 每个媒体库最近一次**成功**提交扫描的 run_id。
      -- 不能只从 media_scan_entries 推断：合法空库没有 entry，仍需要成功提交标识。
      CREATE TABLE IF NOT EXISTS media_scan_root_commits (
        root_id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        committed_at INTEGER NOT NULL
      ) WITHOUT ROWID;

      CREATE TABLE IF NOT EXISTS media_scan_runs (
        run_id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        stats_json TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS media_scan_runs_started_at_idx
      ON media_scan_runs(started_at DESC);

      -- 影片处理任务（马赛克修复 / 剪辑拼接 / 高能识别）的快照。
      -- 任务动辄几小时，状态只放进程内存的话：页面刷新看不出它在跑，服务重启后
      -- 任务直接消失（残留的 ffmpeg/lada 还在写临时文件），失败原因也一并丢掉。
      CREATE TABLE IF NOT EXISTS media_processing_tasks (
        task_id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        snapshot_json TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        finished_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS media_processing_tasks_updated_at_idx
      ON media_processing_tasks(updated_at DESC);

      CREATE TABLE IF NOT EXISTS cache_entries (
        kind TEXT NOT NULL,
        cache_id TEXT NOT NULL,
        path TEXT NOT NULL,
        content_type TEXT,
        bytes INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (kind, cache_id)
      );

      CREATE TABLE IF NOT EXISTS media_probe_cache (
        root_id TEXT NOT NULL,
        relative_path TEXT NOT NULL,
        size INTEGER NOT NULL,
        last_modified INTEGER NOT NULL,
        result_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (root_id, relative_path)
      );

      CREATE TABLE IF NOT EXISTS recommendation_segments (
        video_id TEXT PRIMARY KEY,
        segment_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recommendation_feedback (
        video_id TEXT PRIMARY KEY,
        feedback_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    this.migrateLegacyPhotoAlbumScanCache();
    this.ensureColumn("video_progress", "history_json", "TEXT");
    this.ensureColumn("video_highlights", "tag_label", "TEXT");
    this.ensureColumn("video_highlights", "source", "TEXT NOT NULL DEFAULT 'manual'");
    this.ensureColumn("video_highlights", "confidence", "REAL");
    this.ensureColumn("video_highlights", "detected_start_time", "REAL");
    this.ensureColumn("video_highlights", "analyzer_version", "INTEGER");
    this.ensureColumn("video_highlights", "adjusted_at", "INTEGER");
    this.ensureColumn("photo_album_scan_albums", "folder_modified_at", "INTEGER");
    this.setMeta("schema_version", String(schemaVersion));
  }

  hasTable(table) {
    return Boolean(this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table));
  }

  migrateLegacyPhotoAlbumScanCache() {
    if (!this.hasTable("photo_album_scan_caches")) return;
    const rows = allRows(this.db.prepare("SELECT * FROM photo_album_scan_caches"));
    this.transaction(() => {
      for (const row of rows) {
        this.savePhotoAlbumScanCacheSync({
          rootId: row.root_id,
          rootName: row.root_name,
          albums: parseJson(row.albums_json, []),
          scannedFiles: row.scanned_files,
          updatedAt: row.updated_at,
        });
      }
      this.db.exec("DROP TABLE photo_album_scan_caches");
    });
  }

  ensureColumn(table, column, definition) {
    const columns = allRows(this.db.prepare(`PRAGMA table_info(${table})`));
    if (columns.some((item) => item.name === column)) return;
    this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  transaction(callback) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = callback();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  getMeta(key) {
    return this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key)?.value ?? null;
  }

  setMeta(key, value) {
    this.db
      .prepare("INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, value, now());
  }

  async importLegacyJsonOnce() {
    if (this.getMeta("legacy_json_imported_at")) return;

    const globalStore = await readJsonFile(this.globalDataPath, null);
    const photoAlbumStore = await readJsonFile(path.join(this.photoAlbumsRoot, "global.json"), null);
    const indexStore = await readJsonFile(this.indexPath, null);
    const libraries = [];

    try {
      const entries = await readdir(this.librariesRoot, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const libraryId = entry.name.slice(0, -".json".length);
        const payload = await readJsonFile(path.join(this.librariesRoot, entry.name), null);
        if (payload) libraries.push({ libraryId, payload });
      }
    } catch {
      // A missing libraries directory is valid for a new install.
    }

    this.transaction(() => {
      if (globalStore) this.savePlayerDataStoreSync("global", globalStore);
      for (const { libraryId, payload } of libraries) {
        this.savePlayerDataStoreSync(libraryId, payload);
      }
      if (photoAlbumStore) this.savePhotoAlbumStoreSync(photoAlbumStore);
      if (indexStore) this.setMeta("legacy_index_json", stringifyJson(indexStore));
      this.setMeta("legacy_json_imported_at", String(now()));
    });
  }

  async importLegacyRecommendationsOnce() {
    if (this.getMeta("legacy_recommendations_imported_at")) return;
    const legacy = await readJsonFile(path.join(this.dataRoot, "recommendations.json"), null);
    this.transaction(() => {
      const saveSegment = this.db.prepare("INSERT OR IGNORE INTO recommendation_segments (video_id, segment_json, updated_at) VALUES (?, ?, ?)");
      const saveFeedback = this.db.prepare("INSERT OR IGNORE INTO recommendation_feedback (video_id, feedback_json, updated_at) VALUES (?, ?, ?)");
      const importedAt = now();
      for (const [videoId, segment] of Object.entries(asObject(legacy?.segments))) {
        saveSegment.run(videoId, stringifyJson(segment), Number(segment?.analyzedAt) || importedAt);
      }
      for (const [videoId, feedback] of Object.entries(asObject(legacy?.feedback))) {
        saveFeedback.run(videoId, stringifyJson(feedback), Number(feedback?.updatedAt) || importedAt);
      }
      this.setMeta("legacy_recommendations_imported_at", String(importedAt));
    });
    // 导入完成后这份旧 JSON 不再被读取：留在数据根目录只会被算进"其他本地数据"，
    // 让用户以为自己有一份清不掉的缓存。删掉它（失败也不影响导入结果）。
    if (legacy) await unlink(path.join(this.dataRoot, "recommendations.json")).catch(() => undefined);
  }

  saveMetadataSync(libraryId, metadata) {
    const updatedAt = Number(metadata?.updatedAt) || now();
    this.db
      .prepare("INSERT INTO library_metadata (library_id, metadata_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET metadata_json = excluded.metadata_json, updated_at = excluded.updated_at")
      .run(libraryId, metadata ? stringifyJson(metadata) : null, updatedAt);

    if (libraryId === "global" && Array.isArray(metadata?.mediaRoots)) {
      const statement = this.db.prepare(`
        INSERT INTO media_roots (id, label, source, path, local_path, basename, status, video_count, scanned_files, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          label = excluded.label,
          source = COALESCE(excluded.source, media_roots.source),
          status = excluded.status,
          video_count = excluded.video_count,
          scanned_files = excluded.scanned_files,
          updated_at = excluded.updated_at
      `);
      for (const root of metadata.mediaRoots) {
        if (!root?.id || !root?.label) continue;
        statement.run(
          root.id,
          root.label,
          root.source ?? null,
          root.path ?? null,
          root.localPath ?? null,
          root.basename ?? null,
          root.status ?? "ready",
          Number(root.videoCount) || 0,
          Number(root.scannedFiles) || 0,
          Number(root.updatedAt) || updatedAt,
        );
      }
    }
  }

  savePlayerDataStore(libraryId, payload) {
    return this.transaction(() => this.savePlayerDataStoreSync(libraryId, payload));
  }

  savePlayerDataStoreSync(libraryId, payload) {
    const store = asObject(payload);
    this.saveMetadataSync(libraryId, store.metadata);
    this.replaceProgressField(libraryId, store.items ?? store.progress);
    this.replaceFavoritesField(libraryId, store.favorites);
    this.replaceVideoTagsField(libraryId, store.videoTags);
    this.replaceActorProfilesField(libraryId, store.actorProfiles);
    this.replaceActorTagDefinitionsField(libraryId, store.actorTagDefinitions);
    this.replaceVideoActorOverridesField(libraryId, store.videoActorOverrides);
    this.replaceVideoRatingsField(libraryId, store.videoRatings);
    this.replaceVideoCommentsField(libraryId, store.videoComments);
    this.replaceVideoStatsField(libraryId, store.videoStats);
    this.replaceWatchActivityField(libraryId, store.watchActivity);
    this.replaceVideoHighlightsField(libraryId, store.videoHighlights);
    this.replaceVideoEditSegmentsField(libraryId, store.videoEditSegments);
    this.replaceTagMergeDecisionsField(libraryId, store.tagMergeDecisions);
    this.replaceEmbeddedSubtitlesField(libraryId, store.embeddedSubtitles);
    this.replaceDanmakuSelectionsField(libraryId, store.danmakuSelections);
    this.replaceDanmakuPreferencesField(libraryId, store.danmakuPreferences);
    this.replacePlayerPreferencesField(libraryId, store.preferences);
    this.replacePlayerSettingsField(libraryId, store.settings);
    this.replaceDuplicateDetectionsField(libraryId, store);
  }

  // 按字段整表替换。每个方法只删/写自己对应的表，供全量保存与增量 PATCH 复用；
  // 调用方负责包事务（本类不嵌套事务）。
  replaceProgressField(libraryId, progressStore) {
    this.db.prepare("DELETE FROM video_progress WHERE library_id = ?").run(libraryId);
    const progressInsert = this.db.prepare(`
      INSERT INTO video_progress (library_id, video_id, "current_time", duration, completed, history_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [videoId, item] of Object.entries(asObject(progressStore))) {
      if (!item || typeof item !== "object") continue;
      const currentTime = Number(item.currentTime);
      const duration = Number(item.duration);
      const updatedAt = Number(item.updatedAt);
      if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || !Number.isFinite(updatedAt)) continue;
      progressInsert.run(libraryId, videoId, currentTime, duration, item.completed ? 1 : 0, item.history ? stringifyJson(item.history) : null, updatedAt);
    }
  }

  replaceFavoritesField(libraryId, favorites) {
    const existingTimestamps = new Map(
      allRows(this.db.prepare("SELECT video_id, created_at FROM video_favorites WHERE library_id = ?"), libraryId)
        .map((row) => [row.video_id, row.created_at]),
    );
    this.db.prepare("DELETE FROM video_favorites WHERE library_id = ?").run(libraryId);
    const favoriteInsert = this.db.prepare("INSERT INTO video_favorites (library_id, video_id, created_at) VALUES (?, ?, ?)");
    for (const videoId of Array.isArray(favorites) ? favorites : []) {
      if (typeof videoId === "string" && videoId) favoriteInsert.run(libraryId, videoId, existingTimestamps.get(videoId) ?? now());
    }
  }

  replaceVideoTagsField(libraryId, videoTags) {
    const existingTimestamps = new Map(
      allRows(this.db.prepare("SELECT video_id, tag_key, created_at FROM video_tags WHERE library_id = ?"), libraryId)
        .map((row) => [`${row.video_id}\u0000${row.tag_key}`, row.created_at]),
    );
    this.db.prepare("DELETE FROM video_tags WHERE library_id = ?").run(libraryId);
    const tagInsert = this.db.prepare("INSERT INTO video_tags (library_id, video_id, tag_key, tag_label, created_at) VALUES (?, ?, ?, ?, ?)");
    for (const [videoId, tags] of Object.entries(asObject(videoTags))) {
      if (!Array.isArray(tags)) continue;
      for (const tag of tags) {
        if (typeof tag !== "string") continue;
        const label = tag.trim();
        const key = normalizeTagKey(label);
        if (label && key) tagInsert.run(libraryId, videoId, key, label, existingTimestamps.get(`${videoId}\u0000${key}`) ?? now());
      }
    }
  }

  replaceActorProfilesField(libraryId, actorProfiles) {
    const timestamp = now();
    this.db.prepare("DELETE FROM actor_aliases WHERE library_id = ?").run(libraryId);
    this.db.prepare("DELETE FROM actors WHERE library_id = ?").run(libraryId);
    const actorInsert = this.db.prepare("INSERT INTO actors (library_id, actor_id, actor_name, updated_at) VALUES (?, ?, ?, ?)");
    const aliasInsert = this.db.prepare("INSERT INTO actor_aliases (library_id, actor_id, alias_key, alias_label) VALUES (?, ?, ?, ?)");
    for (const [actorId, profile] of Object.entries(asObject(actorProfiles))) {
      const actorName = String(profile?.name ?? "").trim();
      if (!actorId || !actorName) continue;
      actorInsert.run(libraryId, actorId, actorName, Number(profile.updatedAt) || timestamp);
      for (const alias of Array.isArray(profile.aliases) ? profile.aliases : []) {
        const aliasLabel = String(alias?.label ?? "").trim();
        const aliasKey = normalizeActorKey(alias?.key ?? aliasLabel);
        if (aliasKey && aliasLabel) aliasInsert.run(libraryId, actorId, aliasKey, aliasLabel);
      }
    }
  }

  replaceActorTagDefinitionsField(libraryId, actorTagDefinitions) {
    const timestamp = now();
    this.db.prepare("DELETE FROM actor_tag_definitions WHERE library_id = ?").run(libraryId);
    const actorTagInsert = this.db.prepare("INSERT INTO actor_tag_definitions (library_id, tag_key, tag_label, updated_at) VALUES (?, ?, ?, ?)");
    for (const definition of Object.values(asObject(actorTagDefinitions))) {
      const label = String(definition?.label ?? "").trim();
      const key = normalizeTagKey(definition?.key ?? label);
      if (key && label) actorTagInsert.run(libraryId, key, label, Number(definition.updatedAt) || timestamp);
    }
  }

  replaceVideoActorOverridesField(libraryId, videoActorOverrides) {
    const timestamp = now();
    this.db.prepare("DELETE FROM video_actor_override_members WHERE library_id = ?").run(libraryId);
    this.db.prepare("DELETE FROM video_actor_overrides WHERE library_id = ?").run(libraryId);
    const actorOverrideInsert = this.db.prepare("INSERT INTO video_actor_overrides (library_id, video_id, updated_at) VALUES (?, ?, ?)");
    const actorOverrideMemberInsert = this.db.prepare("INSERT INTO video_actor_override_members (library_id, video_id, actor_id, position) VALUES (?, ?, ?, ?)");
    for (const [videoId, override] of Object.entries(asObject(videoActorOverrides))) {
      if (!videoId || !Array.isArray(override?.actorIds)) continue;
      actorOverrideInsert.run(libraryId, videoId, Number(override.updatedAt) || timestamp);
      Array.from(new Set(override.actorIds.filter((actorId) => typeof actorId === "string" && actorId))).forEach((actorId, position) => {
        actorOverrideMemberInsert.run(libraryId, videoId, actorId, position);
      });
    }
  }

  replaceVideoRatingsField(libraryId, videoRatings) {
    const timestamp = now();
    this.db.prepare("DELETE FROM video_ratings WHERE library_id = ?").run(libraryId);
    const ratingInsert = this.db.prepare("INSERT INTO video_ratings (library_id, video_id, rating, updated_at) VALUES (?, ?, ?, ?)");
    for (const [videoId, ratingValue] of Object.entries(asObject(videoRatings))) {
      const rating = Number(ratingValue);
      if (videoId && Number.isFinite(rating)) ratingInsert.run(libraryId, videoId, Math.min(10, Math.max(0, rating)), timestamp);
    }
  }

  replaceVideoCommentsField(libraryId, videoComments) {
    const timestamp = now();
    this.db.prepare("DELETE FROM video_comments WHERE library_id = ?").run(libraryId);
    const commentInsert = this.db.prepare("INSERT INTO video_comments (library_id, video_id, comment_text, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(library_id, video_id) DO UPDATE SET comment_text = excluded.comment_text, updated_at = excluded.updated_at");
    for (const [videoId, commentValue] of Object.entries(asObject(videoComments))) {
      const comment = String(commentValue ?? "").trim();
      if (videoId && comment) commentInsert.run(libraryId, videoId, comment, timestamp);
    }
  }

  replaceVideoStatsField(libraryId, videoStats) {
    const timestamp = now();
    this.db.prepare("DELETE FROM video_stats WHERE library_id = ?").run(libraryId);
    const statsInsert = this.db.prepare(`
      INSERT INTO video_stats (library_id, video_id, total_played_seconds, play_count, duration_seconds, emission_count, last_emission_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [videoId, stats] of Object.entries(asObject(videoStats))) {
      if (!stats || typeof stats !== "object") continue;
      statsInsert.run(
        libraryId,
        videoId,
        Math.max(0, Number(stats.totalPlayedSeconds) || 0),
        Math.max(0, Math.floor(Number(stats.playCount) || 0)),
        Math.max(0, Number(stats.durationSeconds) || 0),
        Math.max(0, Math.floor(Number(stats.emissionCount) || 0)),
        Number.isFinite(Number(stats.lastEmissionAt)) ? Number(stats.lastEmissionAt) : null,
        Number.isFinite(Number(stats.updatedAt)) ? Number(stats.updatedAt) : timestamp,
      );
    }
  }

  replaceWatchActivityField(libraryId, watchActivity) {
    const timestamp = now();
    this.db.prepare("DELETE FROM watch_activity WHERE library_id = ?").run(libraryId);
    const activityInsert = this.db.prepare(`
      INSERT INTO watch_activity (library_id, activity_date, video_id, watched_seconds, play_count, completed_count, emission_count, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(library_id, activity_date, video_id) DO UPDATE SET
        watched_seconds = MAX(watch_activity.watched_seconds, excluded.watched_seconds),
        play_count = MAX(watch_activity.play_count, excluded.play_count),
        completed_count = MAX(watch_activity.completed_count, excluded.completed_count),
        emission_count = MAX(watch_activity.emission_count, excluded.emission_count),
        updated_at = MAX(watch_activity.updated_at, excluded.updated_at)
    `);
    for (const activity of Object.values(asObject(watchActivity))) {
      if (!activity || typeof activity !== "object") continue;
      if (!isValidActivityDate(activity.date) || typeof activity.videoId !== "string" || !activity.videoId) continue;
      activityInsert.run(
        libraryId,
        activity.date,
        activity.videoId,
        Math.max(0, Number(activity.watchedSeconds) || 0),
        Math.max(0, Math.floor(Number(activity.playCount) || 0)),
        Math.max(0, Math.floor(Number(activity.completedCount) || 0)),
        Math.max(0, Math.floor(Number(activity.emissionCount) || 0)),
        Number.isFinite(Number(activity.updatedAt)) ? Number(activity.updatedAt) : timestamp,
      );
    }
  }

  replaceVideoHighlightsField(libraryId, videoHighlights) {
    this.db.prepare("DELETE FROM video_highlights WHERE library_id = ?").run(libraryId);
    const highlightInsert = this.db.prepare(`
      INSERT INTO video_highlights (library_id, video_id, highlight_id, start_time, end_time, tag_label, source, confidence, detected_start_time, analyzer_version, adjusted_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const [videoId, highlights] of Object.entries(asObject(videoHighlights))) {
      if (!Array.isArray(highlights)) continue;
      for (const highlight of highlights) {
        const startTime = Number(highlight?.startTime);
        const endTime = Number(highlight?.endTime);
        const updatedAt = Number(highlight?.updatedAt);
        if (
          typeof highlight?.id !== "string" ||
          !highlight.id ||
          !Number.isFinite(startTime) ||
          !Number.isFinite(endTime) ||
          !Number.isFinite(updatedAt) ||
          startTime < 0 ||
          endTime <= startTime
        ) {
          continue;
        }
        const tagLabel = typeof highlight?.tag === "string" && highlight.tag.trim()
          ? highlight.tag.trim().slice(0, 40)
          : null;
        const source = highlight?.source === "auto" ? "auto" : "manual";
        const confidence = Number.isFinite(Number(highlight?.confidence)) ? Math.min(1, Math.max(0, Number(highlight.confidence))) : null;
        const detectedStartTime = Number.isFinite(Number(highlight?.detectedStartTime)) && Number(highlight.detectedStartTime) >= 0 ? Number(highlight.detectedStartTime) : null;
        const analyzerVersion = Number.isInteger(Number(highlight?.analyzerVersion)) && Number(highlight.analyzerVersion) >= 0 ? Number(highlight.analyzerVersion) : null;
        const adjustedAt = Number.isFinite(Number(highlight?.adjustedAt)) && Number(highlight.adjustedAt) >= 0 ? Number(highlight.adjustedAt) : null;
        highlightInsert.run(libraryId, videoId, highlight.id, startTime, endTime, tagLabel, source, confidence, detectedStartTime, analyzerVersion, adjustedAt, updatedAt);
      }
    }
  }

  replaceVideoEditSegmentsField(libraryId, videoEditSegments) {
    this.db.prepare("DELETE FROM video_edit_segments WHERE library_id = ?").run(libraryId);
    const editSegmentInsert = this.db.prepare(`
      INSERT INTO video_edit_segments (library_id, video_id, segment_id, start_time, end_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const [videoId, segments] of Object.entries(asObject(videoEditSegments))) {
      if (!Array.isArray(segments)) continue;
      for (const segment of segments) {
        const startTime = Number(segment?.startTime);
        const endTime = Number(segment?.endTime);
        const updatedAt = Number(segment?.updatedAt);
        if (
          typeof segment?.id !== "string" ||
          !segment.id ||
          !Number.isFinite(startTime) ||
          !Number.isFinite(endTime) ||
          !Number.isFinite(updatedAt) ||
          startTime < 0 ||
          endTime <= startTime
        ) continue;
        editSegmentInsert.run(libraryId, videoId, segment.id, startTime, endTime, updatedAt);
      }
    }
  }

  replaceTagMergeDecisionsField(libraryId, tagMergeDecisions) {
    const timestamp = now();
    this.db.prepare("DELETE FROM tag_merge_decisions WHERE library_id = ?").run(libraryId);
    const decisionInsert = this.db.prepare(`
      INSERT INTO tag_merge_decisions (library_id, decision_key, from_label, to_label, decision, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const [key, decision] of Object.entries(asObject(tagMergeDecisions))) {
      if (!decision || typeof decision !== "object") continue;
      if (decision.decision !== "merge" && decision.decision !== "keep") continue;
      decisionInsert.run(
        libraryId,
        key,
        String(decision.from ?? ""),
        String(decision.to ?? ""),
        decision.decision,
        Number.isFinite(Number(decision.updatedAt)) ? Number(decision.updatedAt) : timestamp,
      );
    }
  }

  replaceEmbeddedSubtitlesField(libraryId, embeddedSubtitles) {
    this.db.prepare("DELETE FROM embedded_subtitles WHERE library_id = ?").run(libraryId);
    const subtitleInsert = this.db.prepare(`
      INSERT INTO embedded_subtitles (library_id, subtitle_id, video_id, name, relative_path, format, track_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const subtitle of Array.isArray(embeddedSubtitles) ? embeddedSubtitles : []) {
      if (!subtitle?.id || !subtitle?.videoId) continue;
      subtitleInsert.run(
        libraryId,
        subtitle.id,
        subtitle.videoId,
        String(subtitle.name ?? ""),
        String(subtitle.relativePath ?? ""),
        String(subtitle.format ?? ""),
        stringifyJson(subtitle.embeddedTrack ?? null),
      );
    }
  }

  replaceDanmakuSelectionsField(libraryId, danmakuSelections) {
    const timestamp = now();
    this.db.prepare("DELETE FROM danmaku_selections WHERE library_id = ?").run(libraryId);
    const selectionInsert = this.db.prepare(`
      INSERT INTO danmaku_selections (library_id, video_id, source_id, source_name, provider, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const [videoId, selection] of Object.entries(asObject(danmakuSelections))) {
      if (!selection || typeof selection !== "object" || !selection.sourceId) continue;
      selectionInsert.run(
        libraryId,
        videoId,
        String(selection.sourceId),
        String(selection.sourceName ?? ""),
        String(selection.provider ?? ""),
        Number.isFinite(Number(selection.updatedAt)) ? Number(selection.updatedAt) : timestamp,
      );
    }
  }

  replaceDanmakuPreferencesField(libraryId, danmakuPreferences) {
    this.db
      .prepare("INSERT INTO danmaku_preferences (library_id, preferences_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at")
      .run(libraryId, stringifyJson(danmakuPreferences ?? {}), now());
  }

  replacePlayerPreferencesField(libraryId, preferences) {
    this.db
      .prepare("INSERT INTO player_preferences (library_id, preferences_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at")
      .run(libraryId, stringifyJson(preferences ?? {}), now());
  }

  replacePlayerSettingsField(libraryId, settings) {
    this.db
      .prepare("INSERT INTO player_settings (library_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at")
      .run(libraryId, stringifyJson(settings ?? {}), now());
  }

  replaceDuplicateDetectionsField(libraryId, store) {
    this.db
      .prepare("INSERT INTO duplicate_detections (library_id, detections_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET detections_json = excluded.detections_json, updated_at = excluded.updated_at")
      .run(libraryId, stringifyJson(normalizeDuplicateDetections(store)), now());
  }

  // view 为 "startup" | "deferred" 时只查询对应视图需要的表，
  // 避免启动阶段每次视图请求都全量加载 21+ 张表后再 JS 裁剪。
  loadPlayerDataStore(libraryId, view) {
    const wantsStartup = view !== "deferred";
    const wantsDeferred = view !== "startup";
    const metadataRow = this.db.prepare("SELECT metadata_json FROM library_metadata WHERE library_id = ?").get(libraryId);

    // 全量加载保留"是否有数据"门控（无数据返回 null → 404）；
    // 视图加载始终返回视图形状（空字段即客户端默认值）。
    if (!view) {
      const hasDataRow = this.db.prepare(`
        SELECT
          EXISTS(SELECT 1 FROM library_metadata WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM actors WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM video_actor_overrides WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM video_progress WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM video_ratings WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM watch_activity WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM video_highlights WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM video_edit_segments WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM duplicate_detections WHERE library_id = ?1)
          OR EXISTS(SELECT 1 FROM player_preferences WHERE library_id = ?1)
        AS has_any
      `).get(libraryId);
      if (!hasDataRow?.has_any) return null;
    }

    const progress = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare('SELECT video_id, "current_time", duration, completed, history_json, updated_at FROM video_progress WHERE library_id = ?'), libraryId)) {
        const history = parseJson(row.history_json, undefined);
        progress[row.video_id] = {
          currentTime: row.current_time,
          duration: row.duration,
          completed: Boolean(row.completed),
          updatedAt: row.updated_at,
          ...(history ? { history } : {}),
        };
      }
    }

    const favorites = [];
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT video_id FROM video_favorites WHERE library_id = ? ORDER BY created_at, video_id"), libraryId)) {
        favorites.push(row.video_id);
      }
    }

    const videoTags = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT video_id, tag_label FROM video_tags WHERE library_id = ? ORDER BY created_at, tag_label"), libraryId)) {
        videoTags[row.video_id] ??= [];
        videoTags[row.video_id].push(row.tag_label);
      }
    }

    const actorProfiles = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT actor_id, actor_name, updated_at FROM actors WHERE library_id = ?"), libraryId)) {
        actorProfiles[row.actor_id] = { id: row.actor_id, name: row.actor_name, aliases: [], updatedAt: row.updated_at };
      }
      for (const row of allRows(this.db.prepare("SELECT actor_id, alias_key, alias_label FROM actor_aliases WHERE library_id = ? ORDER BY alias_label"), libraryId)) {
        if (!actorProfiles[row.actor_id]) continue;
        actorProfiles[row.actor_id].aliases.push({ key: row.alias_key, label: row.alias_label });
      }
    }

    const actorTagDefinitions = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT tag_key, tag_label, updated_at FROM actor_tag_definitions WHERE library_id = ?"), libraryId)) {
        actorTagDefinitions[row.tag_key] = { key: row.tag_key, label: row.tag_label, updatedAt: row.updated_at };
      }
    }

    const videoActorOverrides = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT video_id, updated_at FROM video_actor_overrides WHERE library_id = ?"), libraryId)) {
        videoActorOverrides[row.video_id] = { actorIds: [], updatedAt: row.updated_at };
      }
      for (const row of allRows(this.db.prepare("SELECT video_id, actor_id FROM video_actor_override_members WHERE library_id = ? ORDER BY video_id, position"), libraryId)) {
        if (videoActorOverrides[row.video_id]) videoActorOverrides[row.video_id].actorIds.push(row.actor_id);
      }
    }

    const videoRatings = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT video_id, rating FROM video_ratings WHERE library_id = ?"), libraryId)) {
        videoRatings[row.video_id] = row.rating;
      }
    }

    const videoComments = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT video_id, comment_text FROM video_comments WHERE library_id = ?"), libraryId)) {
        videoComments[row.video_id] = row.comment_text;
      }
    }

    const videoStats = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT * FROM video_stats WHERE library_id = ?"), libraryId)) {
        videoStats[row.video_id] = {
          totalPlayedSeconds: row.total_played_seconds,
          playCount: row.play_count,
          durationSeconds: row.duration_seconds,
          emissionCount: row.emission_count,
          ...(row.last_emission_at ? { lastEmissionAt: row.last_emission_at } : {}),
          updatedAt: row.updated_at,
        };
      }
    }

    const watchActivity = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT * FROM watch_activity WHERE library_id = ?"), libraryId)) {
        watchActivity[`${row.activity_date}::${row.video_id}`] = {
          date: row.activity_date,
          videoId: row.video_id,
          watchedSeconds: row.watched_seconds,
          playCount: row.play_count,
          completedCount: row.completed_count,
          emissionCount: row.emission_count,
          updatedAt: row.updated_at,
        };
      }
    }

    const videoHighlights = {};
    if (wantsDeferred) {
      for (const row of allRows(this.db.prepare("SELECT * FROM video_highlights WHERE library_id = ? ORDER BY video_id, start_time, end_time"), libraryId)) {
        videoHighlights[row.video_id] ??= [];
        videoHighlights[row.video_id].push({
          id: row.highlight_id,
          startTime: row.start_time,
          endTime: row.end_time,
          ...(typeof row.tag_label === "string" && row.tag_label.trim() ? { tag: row.tag_label.trim() } : {}),
          ...(row.source === "auto" ? { source: "auto" } : {}),
          ...(Number.isFinite(row.confidence) ? { confidence: Math.min(1, Math.max(0, row.confidence)) } : {}),
          ...(Number.isFinite(row.detected_start_time) && row.detected_start_time >= 0 ? { detectedStartTime: row.detected_start_time } : {}),
          ...(Number.isInteger(row.analyzer_version) && row.analyzer_version >= 0 ? { analyzerVersion: row.analyzer_version } : {}),
          ...(Number.isFinite(row.adjusted_at) && row.adjusted_at >= 0 ? { adjustedAt: row.adjusted_at } : {}),
          updatedAt: row.updated_at,
        });
      }
    }

    const videoEditSegments = {};
    if (wantsDeferred) {
      for (const row of allRows(this.db.prepare("SELECT * FROM video_edit_segments WHERE library_id = ? ORDER BY video_id, start_time, end_time"), libraryId)) {
        videoEditSegments[row.video_id] ??= [];
        videoEditSegments[row.video_id].push({
          id: row.segment_id,
          startTime: row.start_time,
          endTime: row.end_time,
          updatedAt: row.updated_at,
        });
      }
    }

    const tagMergeDecisions = {};
    if (wantsStartup) {
      for (const row of allRows(this.db.prepare("SELECT * FROM tag_merge_decisions WHERE library_id = ?"), libraryId)) {
        tagMergeDecisions[row.decision_key] = {
          from: row.from_label,
          to: row.to_label,
          decision: row.decision,
          updatedAt: row.updated_at,
        };
      }
    }

    const embeddedSubtitles = [];
    if (wantsDeferred) {
      for (const row of allRows(this.db.prepare("SELECT * FROM embedded_subtitles WHERE library_id = ?"), libraryId)) {
        embeddedSubtitles.push({
          id: row.subtitle_id,
          videoId: row.video_id,
          name: row.name,
          relativePath: row.relative_path,
          format: row.format,
          embeddedTrack: parseJson(row.track_json, null),
        });
      }
    }

    const danmakuSelections = {};
    if (wantsDeferred) {
      for (const row of allRows(this.db.prepare("SELECT * FROM danmaku_selections WHERE library_id = ?"), libraryId)) {
        danmakuSelections[row.video_id] = {
          sourceId: row.source_id,
          sourceName: row.source_name,
          provider: row.provider,
          updatedAt: row.updated_at,
        };
      }
    }

    return {
      version: playerStoreVersion,
      ...(wantsStartup ? {
        items: progress,
        favorites,
        videoRatings,
        videoComments,
        videoTags,
        actorProfiles,
        actorTagDefinitions,
        videoActorOverrides,
        videoStats,
        watchActivity,
        tagMergeDecisions,
        danmakuPreferences: parseJson(this.db.prepare("SELECT preferences_json FROM danmaku_preferences WHERE library_id = ?").get(libraryId)?.preferences_json, {}),
        preferences: parseJson(this.db.prepare("SELECT preferences_json FROM player_preferences WHERE library_id = ?").get(libraryId)?.preferences_json, {}),
        settings: parseJson(this.db.prepare("SELECT settings_json FROM player_settings WHERE library_id = ?").get(libraryId)?.settings_json, {}),
        metadata: parseJson(metadataRow?.metadata_json, undefined),
      } : {}),
      ...(wantsDeferred ? {
        videoHighlights,
        videoEditSegments,
        embeddedSubtitles,
        danmakuSelections,
        duplicateDetection: null,
        duplicateDetections: parseJson(this.db.prepare("SELECT detections_json FROM duplicate_detections WHERE library_id = ?").get(libraryId)?.detections_json, {}),
      } : {}),
    };
  }

  patchPlayerDataStore(libraryId, patch) {
    const normalizedPatch = { ...asObject(patch) };
    if (Object.hasOwn(normalizedPatch, "progress")) {
      normalizedPatch.items = normalizedPatch.progress;
      delete normalizedPatch.progress;
    }
    return this.transaction(() => {
      if (Object.hasOwn(normalizedPatch, "metadata")) {
        this.saveMetadataSync(libraryId, normalizedPatch.metadata);
        delete normalizedPatch.metadata;
      }
      if (Object.hasOwn(normalizedPatch, "items")) {
        this.replaceProgressField(libraryId, normalizedPatch.items);
        delete normalizedPatch.items;
      }
      if (Object.hasOwn(normalizedPatch, "favorites")) {
        this.replaceFavoritesField(libraryId, normalizedPatch.favorites);
        delete normalizedPatch.favorites;
      }
      if (Object.hasOwn(normalizedPatch, "videoTags")) {
        this.replaceVideoTagsField(libraryId, normalizedPatch.videoTags);
        delete normalizedPatch.videoTags;
      }
      if (Object.hasOwn(normalizedPatch, "actorProfiles")) {
        this.replaceActorProfilesField(libraryId, normalizedPatch.actorProfiles);
        delete normalizedPatch.actorProfiles;
      }
      if (Object.hasOwn(normalizedPatch, "actorTagDefinitions")) {
        this.replaceActorTagDefinitionsField(libraryId, normalizedPatch.actorTagDefinitions);
        delete normalizedPatch.actorTagDefinitions;
      }
      if (Object.hasOwn(normalizedPatch, "videoActorOverrides")) {
        this.replaceVideoActorOverridesField(libraryId, normalizedPatch.videoActorOverrides);
        delete normalizedPatch.videoActorOverrides;
      }
      if (Object.hasOwn(normalizedPatch, "videoRatings")) {
        this.replaceVideoRatingsField(libraryId, normalizedPatch.videoRatings);
        delete normalizedPatch.videoRatings;
      }
      if (Object.hasOwn(normalizedPatch, "videoComments")) {
        this.replaceVideoCommentsField(libraryId, normalizedPatch.videoComments);
        delete normalizedPatch.videoComments;
      }
      if (Object.hasOwn(normalizedPatch, "videoStats")) {
        this.replaceVideoStatsField(libraryId, normalizedPatch.videoStats);
        delete normalizedPatch.videoStats;
      }
      if (Object.hasOwn(normalizedPatch, "watchActivity")) {
        this.replaceWatchActivityField(libraryId, normalizedPatch.watchActivity);
        delete normalizedPatch.watchActivity;
      }
      if (Object.hasOwn(normalizedPatch, "videoHighlights")) {
        this.replaceVideoHighlightsField(libraryId, normalizedPatch.videoHighlights);
        delete normalizedPatch.videoHighlights;
      }
      if (Object.hasOwn(normalizedPatch, "videoEditSegments")) {
        this.replaceVideoEditSegmentsField(libraryId, normalizedPatch.videoEditSegments);
        delete normalizedPatch.videoEditSegments;
      }
      if (Object.hasOwn(normalizedPatch, "tagMergeDecisions")) {
        this.replaceTagMergeDecisionsField(libraryId, normalizedPatch.tagMergeDecisions);
        delete normalizedPatch.tagMergeDecisions;
      }
      if (Object.hasOwn(normalizedPatch, "embeddedSubtitles")) {
        this.replaceEmbeddedSubtitlesField(libraryId, normalizedPatch.embeddedSubtitles);
        delete normalizedPatch.embeddedSubtitles;
      }
      if (Object.hasOwn(normalizedPatch, "danmakuSelections")) {
        this.replaceDanmakuSelectionsField(libraryId, normalizedPatch.danmakuSelections);
        delete normalizedPatch.danmakuSelections;
      }
      if (Object.hasOwn(normalizedPatch, "danmakuPreferences")) {
        this.replaceDanmakuPreferencesField(libraryId, normalizedPatch.danmakuPreferences);
        delete normalizedPatch.danmakuPreferences;
      }
      if (Object.hasOwn(normalizedPatch, "preferences")) {
        this.replacePlayerPreferencesField(libraryId, normalizedPatch.preferences);
        delete normalizedPatch.preferences;
      }
      if (Object.hasOwn(normalizedPatch, "settings")) {
        this.replacePlayerSettingsField(libraryId, normalizedPatch.settings);
        delete normalizedPatch.settings;
      }
      if (Object.hasOwn(normalizedPatch, "duplicateDetections")) {
        this.replaceDuplicateDetectionsField(libraryId, { duplicateDetections: normalizedPatch.duplicateDetections });
        delete normalizedPatch.duplicateDetections;
        delete normalizedPatch.duplicateDetection;
      } else if (Object.hasOwn(normalizedPatch, "duplicateDetection")) {
        this.replaceDuplicateDetectionsField(libraryId, { duplicateDetection: normalizedPatch.duplicateDetection });
        delete normalizedPatch.duplicateDetection;
      }
    });
  }

  updateIndex(libraryId, metadata) {
    return this.transaction(() => this.saveMetadataSync(libraryId, metadata));
  }

  upsertProgress(libraryId, videoId, progress) {
    return this.transaction(() => {
      if (!progress) {
        this.db.prepare("DELETE FROM video_progress WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
        return;
      }
      this.db
        .prepare(`
          INSERT INTO video_progress (library_id, video_id, "current_time", duration, completed, history_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(library_id, video_id) DO UPDATE SET
            "current_time" = excluded."current_time",
            duration = CASE
              WHEN excluded.duration > 0 THEN excluded.duration
              ELSE video_progress.duration
            END,
            completed = excluded.completed,
            history_json = COALESCE(excluded.history_json, video_progress.history_json),
            updated_at = excluded.updated_at
          WHERE excluded.updated_at >= video_progress.updated_at
        `)
        .run(libraryId, videoId, Number(progress.currentTime) || 0, Number(progress.duration) || 0, progress.completed ? 1 : 0, progress.history ? stringifyJson(progress.history) : null, Number(progress.updatedAt) || now());
    });
  }

  replaceProgressStore(libraryId, progressStore) {
    return this.transaction(() => this.replaceProgressField(libraryId, progressStore));
  }

  upsertProgressSync(libraryId, videoId, progress) {
    this.db
      .prepare(`
        INSERT INTO video_progress (library_id, video_id, "current_time", duration, completed, history_json, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(library_id, video_id) DO UPDATE SET
          "current_time" = excluded."current_time",
          duration = CASE
            WHEN excluded.duration > 0 THEN excluded.duration
            ELSE video_progress.duration
          END,
          completed = excluded.completed,
          history_json = COALESCE(excluded.history_json, video_progress.history_json),
          updated_at = excluded.updated_at
        WHERE excluded.updated_at >= video_progress.updated_at
      `)
      .run(libraryId, videoId, Number(progress.currentTime) || 0, Number(progress.duration) || 0, progress.completed ? 1 : 0, progress.history ? stringifyJson(progress.history) : null, Number(progress.updatedAt) || now());
  }

  replaceFavorites(libraryId, favorites) {
    return this.transaction(() => this.replaceFavoritesField(libraryId, favorites));
  }

  setFavorite(libraryId, videoId, isFavorite) {
    return this.transaction(() => {
      if (isFavorite) {
        this.db
          .prepare("INSERT INTO video_favorites (library_id, video_id, created_at) VALUES (?, ?, ?) ON CONFLICT(library_id, video_id) DO NOTHING")
          .run(libraryId, videoId, now());
        return;
      }
      this.db.prepare("DELETE FROM video_favorites WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
    });
  }

  replaceVideoTags(libraryId, videoId, tags) {
    return this.transaction(() => {
      const existingTimestamps = new Map(
        allRows(this.db.prepare("SELECT tag_key, created_at FROM video_tags WHERE library_id = ? AND video_id = ?"), libraryId, videoId)
          .map((row) => [row.tag_key, row.created_at]),
      );
      this.db.prepare("DELETE FROM video_tags WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
      const insert = this.db.prepare("INSERT INTO video_tags (library_id, video_id, tag_key, tag_label, created_at) VALUES (?, ?, ?, ?, ?)");
      for (const tag of Array.isArray(tags) ? tags : []) {
        const label = String(tag ?? "").trim();
        const key = normalizeTagKey(label);
        if (label && key) insert.run(libraryId, videoId, key, label, existingTimestamps.get(key) ?? now());
      }
    });
  }

  replaceAllVideoTags(libraryId, videoTags) {
    return this.transaction(() => this.replaceVideoTagsField(libraryId, videoTags));
  }

  setVideoRating(libraryId, videoId, rating) {
    return this.transaction(() => {
      const numericRating = Number(rating);
      if (!Number.isFinite(numericRating)) {
        this.db.prepare("DELETE FROM video_ratings WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
        return;
      }
      this.db
        .prepare("INSERT INTO video_ratings (library_id, video_id, rating, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(library_id, video_id) DO UPDATE SET rating = excluded.rating, updated_at = excluded.updated_at")
        .run(libraryId, videoId, Math.min(10, Math.max(0, numericRating)), now());
    });
  }

  setVideoComment(libraryId, videoId, comment) {
    return this.transaction(() => {
      const text = String(comment ?? "").trim();
      if (!text) {
        this.db.prepare("DELETE FROM video_comments WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
        return;
      }
      this.db
        .prepare("INSERT INTO video_comments (library_id, video_id, comment_text, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(library_id, video_id) DO UPDATE SET comment_text = excluded.comment_text, updated_at = excluded.updated_at")
        .run(libraryId, videoId, text, now());
    });
  }

  upsertVideoStats(libraryId, videoId, stats) {
    return this.transaction(() => {
      this.db
        .prepare("INSERT INTO video_stats (library_id, video_id, total_played_seconds, play_count, duration_seconds, emission_count, last_emission_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(library_id, video_id) DO UPDATE SET total_played_seconds = excluded.total_played_seconds, play_count = excluded.play_count, duration_seconds = excluded.duration_seconds, emission_count = excluded.emission_count, last_emission_at = excluded.last_emission_at, updated_at = excluded.updated_at")
        .run(
          libraryId,
          videoId,
          Math.max(0, Number(stats?.totalPlayedSeconds) || 0),
          Math.max(0, Math.floor(Number(stats?.playCount) || 0)),
          Math.max(0, Number(stats?.durationSeconds) || 0),
          Math.max(0, Math.floor(Number(stats?.emissionCount) || 0)),
          Number.isFinite(Number(stats?.lastEmissionAt)) ? Number(stats.lastEmissionAt) : null,
          Number.isFinite(Number(stats?.updatedAt)) ? Number(stats.updatedAt) : now(),
        );
    });
  }

  upsertWatchActivity(libraryId, activity) {
    return this.transaction(() => {
      if (!activity || typeof activity !== "object") return;
      if (!isValidActivityDate(activity.date) || typeof activity.videoId !== "string" || !activity.videoId) return;
      this.db
        .prepare(`
          INSERT INTO watch_activity (library_id, activity_date, video_id, watched_seconds, play_count, completed_count, emission_count, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(library_id, activity_date, video_id) DO UPDATE SET
            watched_seconds = excluded.watched_seconds,
            play_count = excluded.play_count,
            completed_count = excluded.completed_count,
            emission_count = excluded.emission_count,
            updated_at = excluded.updated_at
        `)
        .run(
          libraryId,
          activity.date,
          activity.videoId,
          Math.max(0, Number(activity.watchedSeconds) || 0),
          Math.max(0, Math.floor(Number(activity.playCount) || 0)),
          Math.max(0, Math.floor(Number(activity.completedCount) || 0)),
          Math.max(0, Math.floor(Number(activity.emissionCount) || 0)),
          Number.isFinite(Number(activity.updatedAt)) ? Number(activity.updatedAt) : now(),
        );
    });
  }

  replaceVideoHighlights(libraryId, videoId, highlights) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM video_highlights WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
      const insert = this.db.prepare("INSERT INTO video_highlights (library_id, video_id, highlight_id, start_time, end_time, tag_label, source, confidence, detected_start_time, analyzer_version, adjusted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      for (const highlight of Array.isArray(highlights) ? highlights : []) {
        const startTime = Number(highlight?.startTime);
        const endTime = Number(highlight?.endTime);
        const updatedAt = Number(highlight?.updatedAt) || now();
        if (
          typeof highlight?.id !== "string" ||
          !highlight.id ||
          !Number.isFinite(startTime) ||
          !Number.isFinite(endTime) ||
          startTime < 0 ||
          endTime <= startTime
        ) {
          continue;
        }
        const tagLabel = typeof highlight?.tag === "string" && highlight.tag.trim()
          ? highlight.tag.trim().slice(0, 40)
          : null;
        const source = highlight?.source === "auto" ? "auto" : "manual";
        const confidence = Number.isFinite(Number(highlight?.confidence)) ? Math.min(1, Math.max(0, Number(highlight.confidence))) : null;
        const detectedStartTime = Number.isFinite(Number(highlight?.detectedStartTime)) && Number(highlight.detectedStartTime) >= 0 ? Number(highlight.detectedStartTime) : null;
        const analyzerVersion = Number.isInteger(Number(highlight?.analyzerVersion)) && Number(highlight.analyzerVersion) >= 0 ? Number(highlight.analyzerVersion) : null;
        const adjustedAt = Number.isFinite(Number(highlight?.adjustedAt)) && Number(highlight.adjustedAt) >= 0 ? Number(highlight.adjustedAt) : null;
        insert.run(libraryId, videoId, highlight.id, startTime, endTime, tagLabel, source, confidence, detectedStartTime, analyzerVersion, adjustedAt, updatedAt);
      }
    });
  }

  copyVideoMetadata(libraryId, sourceVideoId, targetVideoId, metadata = {}) {
    if (!sourceVideoId || !targetVideoId || sourceVideoId === targetVideoId) {
      throw new Error("影片元数据迁移需要不同的有效来源和目标 ID。");
    }
    return this.transaction(() => {
      const timestamp = now();
      this.db.prepare("DELETE FROM video_favorites WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      this.db.prepare("INSERT INTO video_favorites (library_id, video_id, created_at) SELECT library_id, ?, ? FROM video_favorites WHERE library_id = ? AND video_id = ?")
        .run(targetVideoId, timestamp, libraryId, sourceVideoId);

      this.db.prepare("DELETE FROM video_tags WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      this.db.prepare("INSERT INTO video_tags (library_id, video_id, tag_key, tag_label, created_at) SELECT library_id, ?, tag_key, tag_label, ? FROM video_tags WHERE library_id = ? AND video_id = ?")
        .run(targetVideoId, timestamp, libraryId, sourceVideoId);

      this.db.prepare("DELETE FROM video_ratings WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      this.db.prepare("INSERT INTO video_ratings (library_id, video_id, rating, updated_at) SELECT library_id, ?, rating, ? FROM video_ratings WHERE library_id = ? AND video_id = ?")
        .run(targetVideoId, timestamp, libraryId, sourceVideoId);

      this.db.prepare("DELETE FROM video_comments WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      this.db.prepare("INSERT INTO video_comments (library_id, video_id, comment_text, updated_at) SELECT library_id, ?, comment_text, ? FROM video_comments WHERE library_id = ? AND video_id = ?")
        .run(targetVideoId, timestamp, libraryId, sourceVideoId);

      this.db.prepare("DELETE FROM video_actor_override_members WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      this.db.prepare("DELETE FROM video_actor_overrides WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      const actorIds = Array.isArray(metadata.actorIds)
        ? Array.from(new Set(metadata.actorIds.filter((actorId) => typeof actorId === "string" && actorId)))
        : null;
      if (actorIds !== null) {
        this.db.prepare("INSERT INTO video_actor_overrides (library_id, video_id, updated_at) VALUES (?, ?, ?)")
          .run(libraryId, targetVideoId, timestamp);
        const insertActor = this.db.prepare("INSERT INTO video_actor_override_members (library_id, video_id, actor_id, position) VALUES (?, ?, ?, ?)");
        actorIds.forEach((actorId, position) => insertActor.run(libraryId, targetVideoId, actorId, position));
      } else {
        this.db.prepare("INSERT INTO video_actor_overrides (library_id, video_id, updated_at) SELECT library_id, ?, ? FROM video_actor_overrides WHERE library_id = ? AND video_id = ?")
          .run(targetVideoId, timestamp, libraryId, sourceVideoId);
        this.db.prepare("INSERT INTO video_actor_override_members (library_id, video_id, actor_id, position) SELECT library_id, ?, actor_id, position FROM video_actor_override_members WHERE library_id = ? AND video_id = ?")
          .run(targetVideoId, libraryId, sourceVideoId);
      }

      this.db.prepare("DELETE FROM video_highlights WHERE library_id = ? AND video_id = ?").run(libraryId, targetVideoId);
      const insertHighlight = this.db.prepare("INSERT INTO video_highlights (library_id, video_id, highlight_id, start_time, end_time, tag_label, source, confidence, detected_start_time, analyzer_version, adjusted_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      for (const highlight of Array.isArray(metadata.highlights) ? metadata.highlights : []) {
        const startTime = Number(highlight?.startTime);
        const endTime = Number(highlight?.endTime);
        if (typeof highlight?.id !== "string" || !highlight.id || !Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime < 0 || endTime <= startTime) continue;
        const tagLabel = typeof highlight.tag === "string" && highlight.tag.trim() ? highlight.tag.trim().slice(0, 40) : null;
        const source = highlight?.source === "auto" ? "auto" : "manual";
        const confidence = Number.isFinite(Number(highlight?.confidence)) ? Math.min(1, Math.max(0, Number(highlight.confidence))) : null;
        const detectedStartTime = Number.isFinite(Number(highlight?.detectedStartTime)) && Number(highlight.detectedStartTime) >= 0 ? Number(highlight.detectedStartTime) : null;
        const analyzerVersion = Number.isInteger(Number(highlight?.analyzerVersion)) && Number(highlight.analyzerVersion) >= 0 ? Number(highlight.analyzerVersion) : null;
        const adjustedAt = Number.isFinite(Number(highlight?.adjustedAt)) && Number(highlight.adjustedAt) >= 0 ? Number(highlight.adjustedAt) : null;
        insertHighlight.run(libraryId, targetVideoId, highlight.id, startTime, endTime, tagLabel, source, confidence, detectedStartTime, analyzerVersion, adjustedAt, Number(highlight.updatedAt) || timestamp);
      }
    });
  }

  replaceVideoEditSegments(libraryId, videoId, segments) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM video_edit_segments WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
      const insert = this.db.prepare("INSERT INTO video_edit_segments (library_id, video_id, segment_id, start_time, end_time, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
      for (const segment of Array.isArray(segments) ? segments : []) {
        const startTime = Number(segment?.startTime);
        const endTime = Number(segment?.endTime);
        const updatedAt = Number(segment?.updatedAt) || now();
        if (
          typeof segment?.id !== "string" ||
          !segment.id ||
          !Number.isFinite(startTime) ||
          !Number.isFinite(endTime) ||
          startTime < 0 ||
          endTime <= startTime
        ) continue;
        insert.run(libraryId, videoId, segment.id, startTime, endTime, updatedAt);
      }
    });
  }

  replaceTagMergeDecisions(libraryId, decisions) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM tag_merge_decisions WHERE library_id = ?").run(libraryId);
      const insert = this.db.prepare("INSERT INTO tag_merge_decisions (library_id, decision_key, from_label, to_label, decision, updated_at) VALUES (?, ?, ?, ?, ?, ?)");
      for (const [key, decision] of Object.entries(asObject(decisions))) {
        if (decision?.decision !== "merge" && decision?.decision !== "keep") continue;
        insert.run(libraryId, key, String(decision.from ?? ""), String(decision.to ?? ""), decision.decision, Number(decision.updatedAt) || now());
      }
    });
  }

  replaceJsonSetting(table, column, libraryId, value) {
    return this.transaction(() => {
      this.db
        .prepare(`INSERT INTO ${table} (library_id, ${column}, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET ${column} = excluded.${column}, updated_at = excluded.updated_at`)
        .run(libraryId, stringifyJson(value), now());
    });
  }

  replacePreferences(libraryId, preferences) {
    return this.replaceJsonSetting("player_preferences", "preferences_json", libraryId, preferences);
  }

  replaceSettings(libraryId, settings) {
    return this.replaceJsonSetting("player_settings", "settings_json", libraryId, settings);
  }

  setPreferenceValue(libraryId, key, value) {
    return this.transaction(() => {
      const current = parseJson(this.db.prepare("SELECT preferences_json FROM player_preferences WHERE library_id = ?").get(libraryId)?.preferences_json, {});
      this.db
        .prepare("INSERT INTO player_preferences (library_id, preferences_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at")
        .run(libraryId, stringifyJson({ ...asObject(current), [key]: value }), now());
    });
  }

  setSettingValue(libraryId, key, value) {
    return this.transaction(() => {
      const current = parseJson(this.db.prepare("SELECT settings_json FROM player_settings WHERE library_id = ?").get(libraryId)?.settings_json, {});
      this.db
        .prepare("INSERT INTO player_settings (library_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(library_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at")
        .run(libraryId, stringifyJson({ ...asObject(current), [key]: value }), now());
    });
  }

  replaceDanmakuPreferences(libraryId, preferences) {
    return this.replaceJsonSetting("danmaku_preferences", "preferences_json", libraryId, preferences);
  }

  upsertDanmakuSelection(libraryId, videoId, selection) {
    return this.transaction(() => {
      if (!selection) {
        this.db.prepare("DELETE FROM danmaku_selections WHERE library_id = ? AND video_id = ?").run(libraryId, videoId);
        return;
      }
      this.db
        .prepare("INSERT INTO danmaku_selections (library_id, video_id, source_id, source_name, provider, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(library_id, video_id) DO UPDATE SET source_id = excluded.source_id, source_name = excluded.source_name, provider = excluded.provider, updated_at = excluded.updated_at")
        .run(libraryId, videoId, selection.sourceId, selection.sourceName ?? "", selection.provider ?? "", Number(selection.updatedAt) || now());
    });
  }

  savePhotoAlbumStore(payload) {
    return this.transaction(() => this.savePhotoAlbumStoreSync(payload));
  }

  savePhotoAlbumStoreSync(payload) {
    const store = asObject(payload);
    const timestamp = now();
    const existingFavoriteTimestamps = new Map(
      allRows(this.db.prepare("SELECT album_id, created_at FROM photo_album_favorites"))
        .map((row) => [row.album_id, row.created_at]),
    );
    const existingCoverTimestamps = new Map(
      allRows(this.db.prepare("SELECT album_id, updated_at FROM photo_album_cover_preferences"))
        .map((row) => [row.album_id, row.updated_at]),
    );
    this.db.prepare("DELETE FROM photo_album_favorites").run();
    this.db.prepare("DELETE FROM photo_album_progress").run();
    this.db.prepare("DELETE FROM photo_album_cover_preferences").run();
    this.db.prepare("DELETE FROM photo_album_tags").run();
    const favoriteInsert = this.db.prepare("INSERT INTO photo_album_favorites (album_id, created_at) VALUES (?, ?)");
    for (const albumId of Array.isArray(store.favorites) ? store.favorites : []) {
      if (typeof albumId === "string" && albumId) favoriteInsert.run(albumId, existingFavoriteTimestamps.get(albumId) ?? timestamp);
    }
    const progressInsert = this.db.prepare("INSERT INTO photo_album_progress (album_id, image_index, completed, updated_at) VALUES (?, ?, ?, ?)");
    for (const [albumId, progress] of Object.entries(asObject(store.progress))) {
      progressInsert.run(albumId, Math.max(0, Math.floor(Number(progress?.imageIndex) || 0)), progress?.completed ? 1 : 0, Number(progress?.updatedAt) || now());
    }
    const coverInsert = this.db.prepare("INSERT INTO photo_album_cover_preferences (album_id, image_id, updated_at) VALUES (?, ?, ?)");
    for (const [albumId, imageId] of Object.entries(asObject(store.coverImageByAlbumId))) {
      if (albumId && typeof imageId === "string" && imageId) coverInsert.run(albumId, imageId, existingCoverTimestamps.get(albumId) ?? timestamp);
    }
    const tagInsert = this.db.prepare("INSERT INTO photo_album_tags (album_id, tag_key, tag_label, created_at) VALUES (?, ?, ?, ?)");
    for (const [albumId, tags] of Object.entries(asObject(store.albumTags))) {
      if (!albumId || !Array.isArray(tags)) continue;
      const seenKeys = new Set();
      let tagIndex = 0;
      for (const tag of tags) {
        if (typeof tag !== "string") continue;
        const label = tag.trim().slice(0, 40);
        const key = normalizeTagKey(label);
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        tagInsert.run(albumId, key, label, timestamp + tagIndex);
        tagIndex += 1;
      }
    }
    this.db
      .prepare("INSERT INTO photo_album_preferences (scope, preferences_json, updated_at) VALUES ('global', ?, ?) ON CONFLICT(scope) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at")
      .run(stringifyJson(store.preferences ?? {}), now());
  }

  loadPhotoAlbumStore() {
    const hasDataRow = this.db.prepare(`
      SELECT
        EXISTS(SELECT 1 FROM photo_album_preferences WHERE scope = 'global')
        OR EXISTS(SELECT 1 FROM photo_album_favorites)
        OR EXISTS(SELECT 1 FROM photo_album_progress)
        OR EXISTS(SELECT 1 FROM photo_album_cover_preferences)
        OR EXISTS(SELECT 1 FROM photo_album_tags)
      AS has_any
    `).get();
    if (!hasDataRow?.has_any) return null;
    const favorites = allRows(this.db.prepare("SELECT album_id FROM photo_album_favorites ORDER BY created_at, album_id")).map((row) => row.album_id);
    const progress = {};
    for (const row of allRows(this.db.prepare("SELECT * FROM photo_album_progress"))) {
      progress[row.album_id] = {
        imageIndex: row.image_index,
        completed: Boolean(row.completed),
        updatedAt: row.updated_at,
      };
    }
    const coverImageByAlbumId = {};
    for (const row of allRows(this.db.prepare("SELECT album_id, image_id FROM photo_album_cover_preferences ORDER BY updated_at, album_id"))) {
      coverImageByAlbumId[row.album_id] = row.image_id;
    }
    const albumTags = {};
    for (const row of allRows(this.db.prepare("SELECT album_id, tag_label FROM photo_album_tags ORDER BY created_at, tag_label"))) {
      if (!albumTags[row.album_id]) albumTags[row.album_id] = [];
      albumTags[row.album_id].push(row.tag_label);
    }
    return {
      version: photoAlbumStoreVersion,
      favorites,
      progress,
      coverImageByAlbumId,
      albumTags,
      preferences: parseJson(this.db.prepare("SELECT preferences_json FROM photo_album_preferences WHERE scope = 'global'").get()?.preferences_json, {}),
    };
  }

  replacePhotoAlbumProgress(albumId, progress) {
    return this.transaction(() => {
      this.db
        .prepare("INSERT INTO photo_album_progress (album_id, image_index, completed, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(album_id) DO UPDATE SET image_index = excluded.image_index, completed = excluded.completed, updated_at = excluded.updated_at")
        .run(albumId, Math.max(0, Math.floor(Number(progress?.imageIndex) || 0)), progress?.completed ? 1 : 0, Number(progress?.updatedAt) || now());
    });
  }

  replacePhotoAlbumFavorites(favorites) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM photo_album_favorites").run();
      const insert = this.db.prepare("INSERT INTO photo_album_favorites (album_id, created_at) VALUES (?, ?)");
      for (const albumId of Array.isArray(favorites) ? favorites : []) {
        if (typeof albumId === "string" && albumId) insert.run(albumId, now());
      }
    });
  }

  setPhotoAlbumFavorite(albumId, isFavorite) {
    return this.transaction(() => {
      if (isFavorite) {
        this.db
          .prepare("INSERT INTO photo_album_favorites (album_id, created_at) VALUES (?, ?) ON CONFLICT(album_id) DO NOTHING")
          .run(albumId, now());
        return;
      }
      this.db.prepare("DELETE FROM photo_album_favorites WHERE album_id = ?").run(albumId);
    });
  }

  setPhotoAlbumCoverPreference(albumId, imageId) {
    return this.transaction(() => {
      const normalizedImageId = typeof imageId === "string" ? imageId.trim() : "";
      if (!normalizedImageId) {
        this.db.prepare("DELETE FROM photo_album_cover_preferences WHERE album_id = ?").run(albumId);
        return;
      }
      this.db
        .prepare("INSERT INTO photo_album_cover_preferences (album_id, image_id, updated_at) VALUES (?, ?, ?) ON CONFLICT(album_id) DO UPDATE SET image_id = excluded.image_id, updated_at = excluded.updated_at")
        .run(albumId, normalizedImageId, now());
    });
  }

  replacePhotoAlbumTags(albumId, tags) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM photo_album_tags WHERE album_id = ?").run(albumId);
      const insert = this.db.prepare("INSERT INTO photo_album_tags (album_id, tag_key, tag_label, created_at) VALUES (?, ?, ?, ?)");
      const seenKeys = new Set();
      const timestamp = now();
      let tagIndex = 0;
      for (const tag of Array.isArray(tags) ? tags : []) {
        if (typeof tag !== "string") continue;
        const label = tag.trim().slice(0, 40);
        const key = normalizeTagKey(label);
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        insert.run(albumId, key, label, timestamp + tagIndex);
        tagIndex += 1;
      }
    });
  }

  replacePhotoAlbumPreferences(preferences) {
    return this.transaction(() => {
      this.db
        .prepare("INSERT INTO photo_album_preferences (scope, preferences_json, updated_at) VALUES ('global', ?, ?) ON CONFLICT(scope) DO UPDATE SET preferences_json = excluded.preferences_json, updated_at = excluded.updated_at")
        .run(stringifyJson(preferences), now());
    });
  }

  savePhotoAlbumScanCache(cache) {
    return this.transaction(() => this.savePhotoAlbumScanCacheSync(cache));
  }

  savePhotoAlbumScanCacheSync(cache) {
    const rootId = String(cache?.rootId ?? "").trim();
    if (!rootId) throw new Error("Photo album scan cache root id is required.");
    const albums = Array.isArray(cache?.albums) ? cache.albums : [];
    this.db.prepare("DELETE FROM photo_album_scan_roots WHERE root_id = ?").run(rootId);
    this.db
      .prepare("INSERT INTO photo_album_scan_roots (root_id, root_name, scanned_files, updated_at) VALUES (?, ?, ?, ?)")
      .run(rootId, String(cache?.rootName ?? ""), Number(cache?.scannedFiles) || 0, Number(cache?.updatedAt) || now());

    this.insertPhotoAlbumScanCacheAlbums(rootId, albums);
  }

  insertPhotoAlbumScanCacheAlbums(rootId, albums) {
    const albumInsert = this.db.prepare(`
      INSERT INTO photo_album_scan_albums (
        root_id, album_id, position, title, relative_path, media_root_id, media_root_label,
        cover_image_url, image_count, total_size, updated_at, folder_modified_at, first_image_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const imageInsert = this.db.prepare(`
      INSERT INTO photo_album_scan_images (
        root_id, album_id, image_id, position, name, relative_path, url, size,
        last_modified, media_root_id, image_index
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    albums.forEach((album, albumPosition) => {
      if (!album?.id) return;
      const images = Array.isArray(album.images) ? album.images : [];
      albumInsert.run(
        rootId,
        album.id,
        Number.isInteger(album.position) ? album.position : albumPosition,
        String(album.title ?? ""),
        String(album.relativePath ?? ""),
        String(album.mediaRootId ?? ""),
        String(album.mediaRootLabel ?? ""),
        String(album.coverImageUrl ?? ""),
        Number(album.imageCount) || images.length,
        Number(album.totalSize) || 0,
        Number(album.updatedAt) || 0,
        Number(album.folderModifiedAt) || null,
        images[0] ? stringifyJson(images[0]) : null,
      );
      images.forEach((image, imagePosition) => {
        if (!image?.id) return;
        imageInsert.run(
          rootId,
          album.id,
          image.id,
          imagePosition,
          String(image.name ?? ""),
          String(image.relativePath ?? ""),
          String(image.url ?? ""),
          Number(image.size) || 0,
          Number(image.lastModified) || 0,
          String(image.mediaRootId ?? album.mediaRootId ?? ""),
          Number.isFinite(Number(image.index)) ? Number(image.index) : imagePosition,
        );
      });
    });
  }

  replacePhotoAlbumScanCacheAlbum({ rootId, albumId, album, scannedFilesDelta = 0, updatedAt = now() }) {
    return this.transaction(() => {
      const resolvedRootId = rootId || this.db.prepare("SELECT root_id FROM photo_album_scan_roots ORDER BY updated_at DESC LIMIT 1").get()?.root_id;
      if (!resolvedRootId) return false;
      const root = this.db.prepare("SELECT scanned_files FROM photo_album_scan_roots WHERE root_id = ?").get(resolvedRootId);
      if (!root) return false;
      const existingAlbum = this.db.prepare("SELECT position FROM photo_album_scan_albums WHERE root_id = ? AND album_id = ?").get(resolvedRootId, albumId);
      if (!existingAlbum) return true;
      this.db.prepare("DELETE FROM photo_album_scan_albums WHERE root_id = ? AND album_id = ?").run(resolvedRootId, albumId);
      if (album) {
        const position = existingAlbum?.position
          ?? this.db.prepare("SELECT COALESCE(MAX(position), -1) + 1 AS position FROM photo_album_scan_albums WHERE root_id = ?").get(resolvedRootId).position;
        this.insertPhotoAlbumScanCacheAlbums(resolvedRootId, [{ ...album, position }]);
      }
      this.db
        .prepare("UPDATE photo_album_scan_roots SET scanned_files = ?, updated_at = ? WHERE root_id = ?")
        .run(Math.max(0, root.scanned_files + Number(scannedFilesDelta || 0)), Number(updatedAt) || now(), resolvedRootId);
      return true;
    });
  }

  loadLatestPhotoAlbumScanCache({ includeImages = true, rootId } = {}) {
    const normalizedRootId = String(rootId ?? "").trim();
    const root = normalizedRootId
      ? this.db.prepare("SELECT * FROM photo_album_scan_roots WHERE root_id = ?").get(normalizedRootId)
      : this.db.prepare("SELECT * FROM photo_album_scan_roots ORDER BY updated_at DESC LIMIT 1").get();
    if (!root) return null;
    const albumRows = allRows(this.db.prepare("SELECT * FROM photo_album_scan_albums WHERE root_id = ? ORDER BY position"), root.root_id);
    const imagesByAlbumId = new Map();
    if (includeImages) {
      for (const image of allRows(this.db.prepare("SELECT * FROM photo_album_scan_images WHERE root_id = ? ORDER BY album_id, position"), root.root_id)) {
        const images = imagesByAlbumId.get(image.album_id) ?? [];
        images.push(this.mapPhotoAlbumScanImage(image));
        imagesByAlbumId.set(image.album_id, images);
      }
    }
    const albums = albumRows.map((album) => ({
      id: album.album_id,
      title: album.title,
      relativePath: album.relative_path,
      mediaRootId: album.media_root_id,
      mediaRootLabel: album.media_root_label,
      coverImageUrl: album.cover_image_url,
      imageCount: album.image_count,
      totalSize: album.total_size,
      updatedAt: album.updated_at,
      folderModifiedAt: album.folder_modified_at ?? album.updated_at,
      images: includeImages
        ? imagesByAlbumId.get(album.album_id) ?? []
        : [parseJson(album.first_image_json, null)].filter(Boolean),
    }));
    return {
      version: 1,
      rootId: root.root_id,
      rootName: root.root_name,
      albums,
      scannedFiles: root.scanned_files,
      updatedAt: root.updated_at,
    };
  }

  mapPhotoAlbumScanImage(image) {
    return {
      id: image.image_id,
      name: image.name,
      relativePath: image.relative_path,
      url: image.url,
      size: image.size,
      lastModified: image.last_modified,
      mediaRootId: image.media_root_id,
      index: image.image_index,
    };
  }

  loadPhotoAlbumScanCacheImages(albumId, rootId) {
    const normalizedRootId = String(rootId ?? "").trim();
    const root = normalizedRootId
      ? this.db.prepare("SELECT root_id FROM photo_album_scan_roots WHERE root_id = ?").get(normalizedRootId)
      : this.db.prepare("SELECT root_id FROM photo_album_scan_roots ORDER BY updated_at DESC LIMIT 1").get();
    if (!root) return null;
    const album = this.db.prepare("SELECT 1 FROM photo_album_scan_albums WHERE root_id = ? AND album_id = ?").get(root.root_id, albumId);
    if (!album) return null;
    return allRows(
      this.db.prepare("SELECT * FROM photo_album_scan_images WHERE root_id = ? AND album_id = ? ORDER BY position"),
      root.root_id,
      albumId,
    ).map((image) => this.mapPhotoAlbumScanImage(image));
  }

  getPhotoAlbumScanCacheStats() {
    const stats = this.createDatabaseCacheGroupStats([photoAlbumScanCacheGroupDefinition])[0];
    return {
      bytes: 0,
      files: stats?.entries ?? 0,
      updatedAt: stats?.updatedAt ?? null,
    };
  }

  clearPhotoAlbumScanCache() {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM photo_album_scan_roots").run();
    });
  }

  saveMediaRootScanCache(cache) {
    return this.transaction(() => {
      const updatedAt = Number(cache?.updatedAt) || Number(cache?.metadata?.updatedAt) || now();
      this.db
        .prepare("INSERT INTO media_root_scan_caches (cache_id, scan_json, updated_at) VALUES ('global', ?, ?) ON CONFLICT(cache_id) DO UPDATE SET scan_json = excluded.scan_json, updated_at = excluded.updated_at")
        .run(stringifyJson(cache), updatedAt);
    });
  }

  loadMediaRootScanCache() {
    const row = this.db.prepare("SELECT scan_json FROM media_root_scan_caches WHERE cache_id = 'global'").get();
    return row ? parseJson(row.scan_json, null) : null;
  }

  startMediaScanRun(snapshot) {
    const runId = String(snapshot?.runId ?? "").trim();
    if (!runId) throw new Error("Media scan run id is required.");
    const startedAt = Number(snapshot?.startedAt) || now();
    this.db
      .prepare("INSERT INTO media_scan_runs (run_id, status, stats_json, started_at, completed_at, error) VALUES (?, ?, ?, ?, NULL, NULL)")
      .run(runId, snapshot?.status || "running", stringifyJson(snapshot), startedAt);
  }

  updateMediaScanRun(snapshot) {
    const runId = String(snapshot?.runId ?? "").trim();
    if (!runId) return false;
    const completedAt = Number(snapshot?.completedAt) || null;
    const result = this.db
      .prepare("UPDATE media_scan_runs SET status = ?, stats_json = ?, completed_at = ?, error = ? WHERE run_id = ?")
      .run(
        snapshot?.status || "running",
        stringifyJson(snapshot),
        completedAt,
        typeof snapshot?.error === "string" ? snapshot.error : null,
        runId,
      );
    return result.changes > 0;
  }

  loadMediaScanTaskSnapshot(runId = "") {
    const row = runId
      ? this.db.prepare("SELECT stats_json FROM media_scan_runs WHERE run_id = ?").get(runId)
      : this.db.prepare("SELECT stats_json FROM media_scan_runs ORDER BY started_at DESC LIMIT 1").get();
    return row ? parseJson(row.stats_json, null) : null;
  }

  /**
   * 影片处理任务快照写入：任务每有变化都调一次（进度写入由调用方节流）。
   * 单条 upsert + 修剪，保证"最后一次状态"永远读得回来。
   */
  saveMediaProcessingTask(snapshot) {
    const taskId = String(snapshot?.id ?? "").trim();
    if (!taskId) throw new Error("Media processing task id is required.");
    const startedAt = Number(snapshot?.startedAt) || now();
    const updatedAt = Number(snapshot?.updatedAt) || now();
    const finishedAt = Number(snapshot?.finishedAt) || null;
    this.db
      .prepare(`
        INSERT INTO media_processing_tasks (task_id, kind, state, snapshot_json, started_at, updated_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          kind = excluded.kind,
          state = excluded.state,
          snapshot_json = excluded.snapshot_json,
          started_at = excluded.started_at,
          updated_at = excluded.updated_at,
          finished_at = excluded.finished_at
      `)
      .run(
        taskId,
        String(snapshot?.kind ?? ""),
        String(snapshot?.state ?? ""),
        stringifyJson(snapshot),
        startedAt,
        updatedAt,
        finishedAt,
      );
    this.pruneMediaProcessingTasks();
    return snapshot;
  }

  /**
   * 整条任务队列落库：一行一条。
   *
   * 队列里的任务身份、排队位置与失败原因都要能在刷新与服务重启后读回来，
   * 所以写的是"整份队列"而不是只有当前那条——只写当前那条的话，排队中的任务
   * 在重启后连它被发起过都不知道。
   */
  saveMediaProcessingTaskQueue(snapshots) {
    const rows = Array.isArray(snapshots) ? snapshots.filter((snapshot) => String(snapshot?.id ?? "").trim()) : [];
    if (!rows.length) return [];
    this.transaction(() => {
      const save = this.db.prepare(`
        INSERT INTO media_processing_tasks (task_id, kind, state, snapshot_json, started_at, updated_at, finished_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          kind = excluded.kind,
          state = excluded.state,
          snapshot_json = excluded.snapshot_json,
          started_at = excluded.started_at,
          updated_at = excluded.updated_at,
          finished_at = excluded.finished_at
      `);
      for (const snapshot of rows) {
        const taskId = String(snapshot.id).trim();
        save.run(
          taskId,
          String(snapshot?.kind ?? ""),
          String(snapshot?.state ?? ""),
          stringifyJson(snapshot),
          Number(snapshot?.startedAt) || now(),
          Number(snapshot?.updatedAt) || now(),
          Number(snapshot?.finishedAt) || null,
        );
      }
      this.pruneMediaProcessingTasks();
    });
    return rows;
  }

  /**
   * 修剪任务行。
   * 上限放宽到 200：队列里可能同时躺着几十个等待任务，只留"最近 20 条"会把
   * 还没跑的任务连行一起删掉，重启后任务凭空消失。
   */
  pruneMediaProcessingTasks() {
    return this.db
      .prepare(`
        DELETE FROM media_processing_tasks
        WHERE task_id NOT IN (
          SELECT task_id FROM media_processing_tasks ORDER BY updated_at DESC LIMIT ?
        )
      `)
      .run(mediaProcessingTaskHistoryLimit);
  }

  loadMediaProcessingTaskSnapshot(taskId = "") {
    const row = taskId
      ? this.db.prepare("SELECT snapshot_json FROM media_processing_tasks WHERE task_id = ?").get(taskId)
      : this.db.prepare("SELECT snapshot_json FROM media_processing_tasks ORDER BY updated_at DESC LIMIT 1").get();
    return row ? parseJson(row.snapshot_json, null) : null;
  }

  /**
   * 读回整条任务队列，按发起时间排序（排队顺序就是发起顺序）。
   *
   * 列里存着别处残留的旧快照（历史行可能比整份队列新），所以先取"最新那份队列快照"
   * 里的任务，再用其它行的快照补齐——两边都不丢。
   */
  loadMediaProcessingTaskQueue() {
    const rows = allRows(this.db.prepare(
      "SELECT snapshot_json FROM media_processing_tasks ORDER BY started_at ASC, updated_at ASC",
    ));
    const byId = new Map();
    for (const row of rows) {
      const snapshot = parseJson(row.snapshot_json, null);
      if (!snapshot?.id) continue;
      byId.set(snapshot.id, snapshot);
    }
    const latestQueue = parseJson(
      this.db.prepare("SELECT snapshot_json FROM media_processing_tasks ORDER BY updated_at DESC LIMIT 1").get()?.snapshot_json,
      null,
    );
    for (const snapshot of Array.isArray(latestQueue) ? latestQueue : []) {
      if (snapshot?.id && !byId.has(snapshot.id)) byId.set(snapshot.id, snapshot);
    }
    return [...byId.values()].sort((a, b) => (Number(a?.startedAt) || 0) - (Number(b?.startedAt) || 0));
  }

  /** 服务重启后要认领的任务：上次结束时还没结束（排队/在跑/正在取消）的那些。 */
  loadUnfinishedMediaProcessingTaskSnapshots() {
    return allRows(this.db.prepare("SELECT snapshot_json FROM media_processing_tasks WHERE state IN ('queued', 'running', 'cancelling') ORDER BY started_at ASC"))
      .map((row) => parseJson(row.snapshot_json, null))
      .filter(Boolean);
  }

  loadMediaScanDirectoryCache(rootId) {
    const records = new Map();
    for (const row of allRows(
      this.db.prepare("SELECT relative_directory, directory_fingerprint, record_json FROM media_scan_directories WHERE root_id = ?"),
      rootId,
    )) {
      const record = parseJson(row.record_json, null);
      if (!record) continue;
      records.set(row.relative_directory, {
        ...record,
        fingerprint: row.directory_fingerprint,
      });
    }
    return records;
  }

  commitMediaScanRoot({ runId, rootId, directories }) {
    if (!runId || !rootId) throw new Error("Media scan root commit requires run and root ids.");
    const updatedAt = now();
    return this.transaction(() => {
      const saveDirectory = this.db.prepare(`
        INSERT INTO media_scan_directories (
          root_id, relative_directory, directory_fingerprint, record_json, last_scan_run, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(root_id, relative_directory) DO UPDATE SET
          directory_fingerprint = excluded.directory_fingerprint,
          record_json = excluded.record_json,
          last_scan_run = excluded.last_scan_run,
          updated_at = excluded.updated_at
      `);
      const saveEntry = this.db.prepare(`
        INSERT INTO media_scan_entries (
          root_id, relative_path, entry_type, size, mtime, scan_record_json, last_scan_run, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(root_id, relative_path) DO UPDATE SET
          entry_type = excluded.entry_type,
          size = excluded.size,
          mtime = excluded.mtime,
          scan_record_json = excluded.scan_record_json,
          last_scan_run = excluded.last_scan_run,
          updated_at = excluded.updated_at
      `);
      for (const directory of Array.isArray(directories) ? directories : []) {
        saveDirectory.run(
          rootId,
          directory.relativeDirectory || "",
          directory.fingerprint || "",
          stringifyJson(directory),
          runId,
          updatedAt,
        );
        for (const [entryType, entries] of [
          ["video", directory.videos],
          ["subtitle", directory.subtitles],
          ["out-of-library", directory.outOfLibraryEntries],
        ]) {
          for (const entry of Array.isArray(entries) ? entries : []) {
            saveEntry.run(
              rootId,
              entry.relativePath,
              entryType,
              Number(entry.size) || 0,
              Number(entry.lastModified) || 0,
              stringifyJson(entry),
              runId,
              updatedAt,
            );
          }
        }
      }
      this.db.prepare("DELETE FROM media_scan_directories WHERE root_id = ? AND last_scan_run <> ?").run(rootId, runId);
      this.db.prepare("DELETE FROM media_scan_entries WHERE root_id = ? AND last_scan_run <> ?").run(rootId, runId);
      // 提交标记与目录行、条目行同事务写入：事务完成前不会有半份清单被当成新快照。
      this.db.prepare(`
        INSERT INTO media_scan_root_commits (root_id, run_id, committed_at) VALUES (?, ?, ?)
        ON CONFLICT(root_id) DO UPDATE SET run_id = excluded.run_id, committed_at = excluded.committed_at
      `).run(rootId, runId, updatedAt);
      return runId;
    });
  }

  /** 每个媒体库最近一次成功扫描的 run_id（库外文件清单的新鲜度边界）。 */
  loadMediaScanRootCommits() {
    const commits = new Map();
    for (const row of allRows(
      this.db.prepare("SELECT root_id, run_id, committed_at FROM media_scan_root_commits"),
    )) {
      commits.set(row.root_id, { runId: row.run_id, committedAt: row.committed_at });
    }
    return commits;
  }

  loadMediaScanRootCommit(rootId) {
    const row = this.db
      .prepare("SELECT root_id, run_id, committed_at FROM media_scan_root_commits WHERE root_id = ?")
      .get(rootId);
    return row ? { runId: row.run_id, committedAt: row.committed_at } : null;
  }

  /**
   * 库外文件清单：聚合与分页都在 SQL 里做，绝不把上万行发给前端。
   * 只读「当前配置中的 rootId + 该根最近一次成功提交的 runId」的行；
   * 已移除、失权或本轮失败的根的历史行不会混进可删除清单。
   *
   * `byCategory` / `byRoot` 是**分面**数字，各自忽略自己那一维的筛选（分类聚合不看 category、
   * 媒体库聚合不看 rootId），但仍然跟随另一维与关键字。否则选中「影片素材」时分类导航里的
   * 「全部」会被算成该分类的合计、其他分类全变 0：页面上看起来像"全部 == 选中分类"。
   * `includeFacets: false` 只给跨页选择那种要遍历几千页的调用方用，省掉两次聚合查询。
   */
  listOutOfLibraryEntries({
    rootIds,
    commits,
    filterRootIds = [],
    category = "",
    query = "",
    sort = "size-desc",
    page = 1,
    pageSize = 50,
    includeFacets = true,
  } = {}) {
    const allScopes = [];
    for (const id of Array.isArray(rootIds) ? rootIds : []) {
      const commit = commits?.get?.(id);
      if (commit?.runId) allScopes.push({ rootId: id, runId: commit.runId });
    }
    // 媒体库筛选可多选：先按选中集合收窄 scopes，未选中任何一个就是全部。
    const filterRootIdSet = new Set((Array.isArray(filterRootIds) ? filterRootIds : []).filter(Boolean));
    const scopes = filterRootIdSet.size
      ? allScopes.filter((scope) => filterRootIdSet.has(scope.rootId))
      : allScopes;
    if (!scopes.length) return { items: [], total: 0, summary: null, byCategory: [], byRoot: [] };

    const buildFilter = ({ scopedRoot, withCategory }) => {
      const activeScopes = scopedRoot ? scopes : allScopes;
      const scopeClause = activeScopes.map(() => "(root_id = ? AND last_scan_run = ?)").join(" OR ");
      const params = activeScopes.flatMap((scope) => [scope.rootId, scope.runId]);
      const filters = [`entry_type = 'out-of-library'`, `(${scopeClause})`];
      if (withCategory && category) {
        filters.push("json_extract(scan_record_json, '$.category') = ?");
        params.push(category);
      }
      if (query) {
        filters.push("(relative_path LIKE ? ESCAPE '\\' OR lower(json_extract(scan_record_json, '$.name')) LIKE ? ESCAPE '\\')");
        const pattern = `%${String(query).replace(/[\\%_]/gu, (match) => `\\${match}`)}%`;
        params.push(pattern, pattern.toLowerCase());
      }
      return { where: filters.join(" AND "), params };
    };

    const primary = buildFilter({ scopedRoot: true, withCategory: true });
    const where = primary.where;
    const filterParams = primary.params;
    // 分类/媒体库那一维没筛选时，分面条件与行条件完全相同，直接复用同一份 SQL 参数。
    const categoryFacet = category ? buildFilter({ scopedRoot: true, withCategory: false }) : primary;
    // 媒体库分面不看媒体库筛选：已选中的库保留自己的数字，未选中的库也能看到有多少（多选时要能继续加）。
    const rootFacet = filterRootIdSet.size ? buildFilter({ scopedRoot: false, withCategory: true }) : primary;

    const orderBy = {
      "size-desc": "size DESC, relative_path ASC",
      "size-asc": "size ASC, relative_path ASC",
      "mtime-desc": "mtime DESC, relative_path ASC",
      "path": "root_id ASC, relative_path ASC",
    }[sort] ?? "size DESC, relative_path ASC";

    const pageSizeValue = Math.min(200, Math.max(1, Number(pageSize) || 50));
    const total = Number(this.db.prepare(`SELECT COUNT(*) AS total FROM media_scan_entries WHERE ${where}`).get(...filterParams)?.total) || 0;
    const pageCount = Math.max(1, Math.ceil(total / pageSizeValue));
    const pageValue = Math.min(pageCount, Math.max(1, Number(page) || 1));
    const rows = allRows(
      this.db.prepare(`
        SELECT root_id, relative_path, size, mtime, scan_record_json
        FROM media_scan_entries
        WHERE ${where}
        ORDER BY ${orderBy}
        LIMIT ? OFFSET ?
      `),
      ...filterParams,
      pageSizeValue,
      (pageValue - 1) * pageSizeValue,
    );

    const items = rows.map((row) => {
      const record = parseJson(row.scan_record_json, {}) ?? {};
      return {
        rootId: row.root_id,
        relativePath: row.relative_path,
        name: typeof record.name === "string" && record.name ? record.name : row.relative_path.split("/").pop() || row.relative_path,
        size: Number(row.size) || 0,
        lastModified: Number(row.mtime) || 0,
        category: typeof record.category === "string" ? record.category : "other",
        selectionRisk: typeof record.selectionRisk === "string" ? record.selectionRisk : "medium",
        entryKind: record.entryKind === "directory" ? "directory" : "file",
      };
    });

    // 分类聚合覆盖全部命中行（不只是当前页），客户端首屏就能画出分类导航。
    // 分类分面忽略 category 筛选：选中某个分类时「全部」仍是全部文件的合计，其他分类保留自己的数字。
    const byCategory = !includeFacets ? [] : allRows(
      this.db.prepare(`
        SELECT json_extract(scan_record_json, '$.category') AS category,
               COUNT(*) AS count,
               SUM(size) AS bytes,
               SUM(CASE WHEN json_extract(scan_record_json, '$.selectionRisk') = 'low' THEN 1 ELSE 0 END) AS suggested_count,
               SUM(CASE WHEN json_extract(scan_record_json, '$.selectionRisk') = 'low' THEN size ELSE 0 END) AS suggested_bytes
        FROM media_scan_entries
        WHERE ${categoryFacet.where}
        GROUP BY category
      `),
      ...categoryFacet.params,
    ).map((row) => ({
      id: typeof row.category === "string" ? row.category : "other",
      count: Number(row.count) || 0,
      bytes: Number(row.bytes) || 0,
      suggestedCount: Number(row.suggested_count) || 0,
      suggestedBytes: Number(row.suggested_bytes) || 0,
    }));

    // 媒体库分面同理忽略 rootId 筛选：选中某个库时其他库的条目数仍然可见（也是列表里库名的来源）。
    const byRoot = !includeFacets ? [] : allRows(
      this.db.prepare(`
        SELECT root_id, COUNT(*) AS count, SUM(size) AS bytes
        FROM media_scan_entries
        WHERE ${rootFacet.where}
        GROUP BY root_id
      `),
      ...rootFacet.params,
    ).map((row) => ({
      rootId: row.root_id,
      count: Number(row.count) || 0,
      bytes: Number(row.bytes) || 0,
    }));

    return {
      items,
      total,
      pageCount,
      page: pageValue,
      pageSize: pageSizeValue,
      byCategory,
      byRoot,
    };
  }

  /**
   * 读取一个清理目录范围内的全部候选行。
   *
   * 目录浏览与目录选择需要在同一份已提交扫描上做集合运算；这里直接按路径段边界筛选，
   * 不借用分页清单逐页拼接，也不会把 `a/b` 扩大成 `a/bak`。
   */
  listOutOfLibraryEntriesInScope({ rootIds, commits, filterRootIds = [], directoryByRoot = null, category = "", query = "" } = {}) {
    const configured = new Set(Array.isArray(rootIds) ? rootIds : []);
    const requested = [...new Set((Array.isArray(filterRootIds) ? filterRootIds : []).filter((id) => configured.has(id)))];
    const activeRootIds = requested.length ? requested : [...configured];
    const scopes = activeRootIds
      .map((rootId) => ({ rootId, runId: commits?.get?.(rootId)?.runId }))
      .filter((scope) => scope.runId);
    if (!scopes.length) return [];

    const clauses = [];
    const params = [];
    for (const scope of scopes) {
      const directory = directoryByRoot instanceof Map ? String(directoryByRoot.get(scope.rootId) ?? "") : "";
      if (directory) {
        clauses.push("(root_id = ? AND last_scan_run = ? AND substr(relative_path, 1, ?) = ?)");
        const prefix = `${directory}/`;
        params.push(scope.rootId, scope.runId, prefix.length, prefix);
      } else {
        clauses.push("(root_id = ? AND last_scan_run = ?)");
        params.push(scope.rootId, scope.runId);
      }
    }
    const filters = ["entry_type = 'out-of-library'", `(${clauses.join(" OR ")})`];
    if (category) {
      filters.push("json_extract(scan_record_json, '$.category') = ?");
      params.push(category);
    }
    if (query) {
      filters.push("(relative_path LIKE ? ESCAPE '\\' OR lower(json_extract(scan_record_json, '$.name')) LIKE ? ESCAPE '\\')");
      const pattern = `%${String(query).replace(/[\\%_]/gu, (match) => `\\${match}`)}%`;
      params.push(pattern, pattern.toLowerCase());
    }
    return allRows(this.db.prepare(`
      SELECT root_id, relative_path, size, mtime, scan_record_json
      FROM media_scan_entries
      WHERE ${filters.join(" AND ")}
      ORDER BY root_id ASC, relative_path ASC
    `), ...params).map((row) => {
      const record = parseJson(row.scan_record_json, {}) ?? {};
      return {
        rootId: row.root_id,
        relativePath: row.relative_path,
        name: typeof record.name === "string" && record.name ? record.name : row.relative_path.split("/").pop() || row.relative_path,
        size: Number(row.size) || 0,
        lastModified: Number(row.mtime) || 0,
        category: typeof record.category === "string" ? record.category : "other",
        selectionRisk: typeof record.selectionRisk === "string" ? record.selectionRisk : "medium",
        entryKind: record.entryKind === "directory" ? "directory" : "file",
      };
    });
  }

  hasMediaScanDirectory({ rootId, commits, directory = "" } = {}) {
    const runId = commits?.get?.(rootId)?.runId;
    if (!rootId || !runId) return false;
    return Boolean(this.db.prepare(`
      SELECT 1 FROM media_scan_directories
      WHERE root_id = ? AND last_scan_run = ? AND relative_directory = ?
      LIMIT 1
    `).get(rootId, runId, directory));
  }

  /** 最近一轮成功扫描记下的目录/文件读取问题（不可勾选，只能重试）。 */
  listMediaScanIssues({ rootIds, commits, rootId = "", limit = 200 } = {}) {
    const issues = [];
    for (const id of Array.isArray(rootIds) ? rootIds : []) {
      if (rootId && id !== rootId) continue;
      const runId = commits?.get?.(id)?.runId;
      if (!runId) continue;
      for (const row of allRows(
        this.db.prepare("SELECT relative_directory, record_json FROM media_scan_directories WHERE root_id = ? AND last_scan_run = ? ORDER BY relative_directory ASC"),
        id,
        runId,
      )) {
        const record = parseJson(row.record_json, null);
        for (const issue of Array.isArray(record?.scanIssues) ? record.scanIssues : []) {
          issues.push({ rootId: id, ...issue });
          if (issues.length >= limit) return issues;
        }
      }
    }
    return issues;
  }

  /** 精确取一条库外文件清单行（逐行勾选时用，不走分页查询）。 */
  getOutOfLibraryEntry({ rootIds, commits, rootId, relativePath } = {}) {
    const runId = commits?.get?.(rootId)?.runId;
    if (!runId || !(Array.isArray(rootIds) ? rootIds : []).includes(rootId)) return null;
    const row = this.db.prepare(`
      SELECT root_id, relative_path, size, mtime, scan_record_json
      FROM media_scan_entries
      WHERE entry_type = 'out-of-library' AND root_id = ? AND last_scan_run = ? AND relative_path = ?
    `).get(rootId, runId, relativePath);
    if (!row) return null;
    const record = parseJson(row.scan_record_json, {}) ?? {};
    return {
      rootId: row.root_id,
      relativePath: row.relative_path,
      name: typeof record.name === "string" && record.name ? record.name : row.relative_path.split("/").pop() || row.relative_path,
      size: Number(row.size) || 0,
      lastModified: Number(row.mtime) || 0,
      category: typeof record.category === "string" ? record.category : "other",
      selectionRisk: typeof record.selectionRisk === "string" ? record.selectionRisk : "medium",
      entryKind: record.entryKind === "directory" ? "directory" : "file",
    };
  }

  /** 删除单个库外文件清单行（删除成功后调用，避免留下幽灵项）。 */
  deleteMediaScanEntry(rootId, relativePath) {
    if (!rootId || !relativePath) return 0;
    return this.transaction(() => {
      return this.db
        .prepare("DELETE FROM media_scan_entries WHERE root_id = ? AND relative_path = ? AND entry_type = 'out-of-library'")
        .run(rootId, relativePath).changes;
    });
  }

  /** 清理已从配置中移除的媒体根的历史扫描行（自愈入口，不影响仍有效的根）。 */
  pruneMediaScanRowsForRemovedRoots(configuredRootIds) {
    const keep = new Set((Array.isArray(configuredRootIds) ? configuredRootIds : []).filter(Boolean));
    return this.transaction(() => {
      const rootIds = new Set();
      for (const table of ["media_scan_directories", "media_scan_entries", "media_scan_root_commits"]) {
        for (const row of allRows(this.db.prepare(`SELECT DISTINCT root_id FROM ${table}`))) {
          if (!keep.has(row.root_id)) rootIds.add(row.root_id);
        }
      }
      for (const id of rootIds) {
        this.db.prepare("DELETE FROM media_scan_directories WHERE root_id = ?").run(id);
        this.db.prepare("DELETE FROM media_scan_entries WHERE root_id = ?").run(id);
        this.db.prepare("DELETE FROM media_scan_root_commits WHERE root_id = ?").run(id);
      }
      return rootIds.size;
    });
  }

  recordCacheEntry(kind, cacheId, filePath, contentType = null, bytes = null) {
    return this.transaction(() => {
      this.db
        .prepare("INSERT INTO cache_entries (kind, cache_id, path, content_type, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(kind, cache_id) DO UPDATE SET path = excluded.path, content_type = excluded.content_type, bytes = excluded.bytes, updated_at = excluded.updated_at")
        .run(kind, cacheId, filePath, contentType, bytes, now());
    });
  }

  getCacheEntry(kind, cacheId) {
    return this.db
      .prepare("SELECT path, content_type, bytes, updated_at FROM cache_entries WHERE kind = ? AND cache_id = ?")
      .get(kind, cacheId) ?? null;
  }

  deleteCacheEntry(kind, cacheId) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM cache_entries WHERE kind = ? AND cache_id = ?").run(kind, cacheId);
    });
  }

  getMediaProbeCache(rootId, relativePath, fileIdentity) {
    const row = this.db
      .prepare("SELECT size, last_modified, result_json FROM media_probe_cache WHERE root_id = ? AND relative_path = ?")
      .get(rootId, relativePath);
    if (!row) return null;
    if (row.size !== fileIdentity.size || row.last_modified !== fileIdentity.lastModified) return null;
    return parseJson(row.result_json, null);
  }

  saveMediaProbeCache(rootId, relativePath, fileIdentity, result) {
    return this.transaction(() => {
      this.db
        .prepare(`
          INSERT INTO media_probe_cache (root_id, relative_path, size, last_modified, result_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(root_id, relative_path) DO UPDATE SET
            size = excluded.size,
            last_modified = excluded.last_modified,
            result_json = excluded.result_json,
            updated_at = excluded.updated_at
        `)
        .run(rootId, relativePath, fileIdentity.size, fileIdentity.lastModified, stringifyJson(result), now());
    });
  }

  /**
   * 精确清掉一条试看探测缓存。文件被删除后这一行就是孤儿：
   * 留着不会被读到（getMediaProbeCache 会比对 size/mtime），但会一直算进缓存统计。
   */
  deleteMediaProbeCache(rootId, relativePath) {
    if (!rootId || !relativePath) return 0;
    return this.transaction(() => {
      return this.db
        .prepare("DELETE FROM media_probe_cache WHERE root_id = ? AND relative_path = ?")
        .run(rootId, relativePath).changes;
    });
  }

  replaceVideoVersionRelationGroups(libraryId, groups) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM video_version_groups WHERE library_id = ?").run(libraryId);
      const groupInsert = this.db.prepare(`
        INSERT INTO video_version_groups (library_id, group_id, source_video_id, confidence, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const memberInsert = this.db.prepare(`
        INSERT INTO video_version_group_members (library_id, group_id, video_id, role, sequence, source)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const group of Array.isArray(groups) ? groups : []) {
        this.insertVideoVersionRelationGroup(groupInsert, memberInsert, libraryId, group);
      }
    });
  }

  insertVideoVersionRelationGroup(groupInsert, memberInsert, libraryId, group) {
    if (!group?.id || !Array.isArray(group.members) || !group.members.length) return;
    const timestamp = now();
    const createdAt = Number(group.createdAt) || timestamp;
    const updatedAt = Number(group.updatedAt) || timestamp;
    const confidence = ["explicit", "inferred", "manual"].includes(group.confidence) ? group.confidence : "inferred";
    const sourceVideoId = typeof group.sourceVideoId === "string" && group.sourceVideoId ? group.sourceVideoId : null;
    groupInsert.run(libraryId, group.id, sourceVideoId, confidence, createdAt, updatedAt);
    const seenVideoIds = new Set();
    for (const member of group.members) {
      if (!member?.videoId || seenVideoIds.has(member.videoId)) continue;
      if (!["original", "edit", "restored"].includes(member.role)) continue;
      const source = ["generated", "filename", "manual"].includes(member.source) ? member.source : "manual";
      const sequence = Math.max(1, Math.floor(Number(member.sequence) || 1));
      seenVideoIds.add(member.videoId);
      memberInsert.run(libraryId, group.id, member.videoId, member.role, sequence, source);
    }
  }

  upsertVideoVersionRelationGroup(libraryId, group) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM video_version_groups WHERE library_id = ? AND group_id = ?").run(libraryId, group?.id ?? "");
      const groupInsert = this.db.prepare(`
        INSERT INTO video_version_groups (library_id, group_id, source_video_id, confidence, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      const memberInsert = this.db.prepare(`
        INSERT INTO video_version_group_members (library_id, group_id, video_id, role, sequence, source)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      this.insertVideoVersionRelationGroup(groupInsert, memberInsert, libraryId, group);
    });
  }

  loadVideoVersionRelationGroups(libraryId) {
    const groups = new Map();
    for (const row of allRows(this.db.prepare("SELECT group_id, source_video_id, confidence, created_at, updated_at FROM video_version_groups WHERE library_id = ? ORDER BY group_id"), libraryId)) {
      groups.set(row.group_id, {
        id: row.group_id,
        sourceVideoId: row.source_video_id || null,
        members: [],
        confidence: ["explicit", "inferred", "manual"].includes(row.confidence) ? row.confidence : "inferred",
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      });
    }
    for (const row of allRows(this.db.prepare("SELECT group_id, video_id, role, sequence, source FROM video_version_group_members WHERE library_id = ? ORDER BY group_id, CASE role WHEN 'original' THEN 0 WHEN 'edit' THEN 1 WHEN 'restored' THEN 2 ELSE 3 END, sequence, video_id"), libraryId)) {
      const group = groups.get(row.group_id);
      if (!group) continue;
      group.members.push({
        videoId: row.video_id,
        role: row.role,
        sequence: row.sequence,
        source: row.source,
      });
    }
    return Array.from(groups.values()).filter((group) => group.members.length);
  }

  deleteVideoVersionRelationMember(libraryId, groupId, videoId) {
    return this.transaction(() => {
      this.db.prepare("DELETE FROM video_version_group_members WHERE library_id = ? AND group_id = ? AND video_id = ?").run(libraryId, groupId, videoId);
      const remaining = this.db.prepare("SELECT 1 FROM video_version_group_members WHERE library_id = ? AND group_id = ? LIMIT 1").get(libraryId, groupId);
      if (!remaining) this.db.prepare("DELETE FROM video_version_groups WHERE library_id = ? AND group_id = ?").run(libraryId, groupId);
    });
  }

  loadRecommendationCache() {
    const segments = {};
    const feedback = {};
    for (const row of allRows(this.db.prepare("SELECT video_id, segment_json FROM recommendation_segments"))) {
      segments[row.video_id] = parseJson(row.segment_json, {});
    }
    for (const row of allRows(this.db.prepare("SELECT video_id, feedback_json FROM recommendation_feedback"))) {
      feedback[row.video_id] = parseJson(row.feedback_json, {});
    }
    return { segments, feedback };
  }

  saveRecommendationSegment(videoId, segment) {
    this.db
      .prepare(`
        INSERT INTO recommendation_segments (video_id, segment_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET segment_json = excluded.segment_json, updated_at = excluded.updated_at
      `)
      .run(videoId, stringifyJson(segment), Number(segment?.analyzedAt) || now());
  }

  saveRecommendationFeedback(videoId, feedback) {
    this.db
      .prepare(`
        INSERT INTO recommendation_feedback (video_id, feedback_json, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(video_id) DO UPDATE SET feedback_json = excluded.feedback_json, updated_at = excluded.updated_at
      `)
      .run(videoId, stringifyJson(feedback), Number(feedback?.updatedAt) || now());
  }

  clearCacheEntriesByKinds(kinds) {
    return this.transaction(() => {
      const statement = this.db.prepare("DELETE FROM cache_entries WHERE kind = ?");
      for (const kind of kinds) statement.run(kind);
    });
  }

  async createDatabaseStatusItem() {
    try {
      const databaseDir = path.dirname(this.databasePath);
      const databaseBaseName = path.basename(this.databasePath);
      const entries = await readdir(databaseDir, { withFileTypes: true });
      const databaseFiles = entries
        .filter((entry) => entry.isFile() && (entry.name === databaseBaseName || entry.name.startsWith(`${databaseBaseName}-`)))
        .map((entry) => path.join(databaseDir, entry.name));
      const stats = await Promise.all(databaseFiles.map((filePath) => stat(filePath)));
      return {
        id: "sqlite-database",
        label: "应用持久化数据",
        path: this.databasePath,
        bytes: stats.reduce((sum, entryStat) => sum + entryStat.size, 0),
        files: stats.length,
        updatedAt: stats.reduce((latest, entryStat) => Math.max(latest, entryStat.mtimeMs), 0) || null,
        clearable: false,
        note: "全部持久化数据所在的 sqlite 文件（含 -wal/-shm）：包含播放进度、标签、评分等，不从这里清除；体积偏大时可重装应用触发 WAL 回收。",
      };
    } catch {
      return null;
    }
  }

  /**
   * 数据库部分的缓存分组统计：只报行数与最近更新时间。
   * 文件体积已经由 sqlite-database 那一项按真实文件大小给出，按表拆字节数只能靠估算，
   * 与其给一个会撒谎的数字，不如明确告诉用户这里数的是"条记录"。
   */
  createDatabaseCacheGroupStats(groups = databaseCacheGroupDefinitions) {
    const result = [];
    for (const group of groups) {
      const tables = (group.tables ?? []).filter((table) => this.hasTable(table));
      if (!tables.length) continue;
      let entries = 0;
      let updatedAt = null;
      for (const table of tables) {
        entries += Number(this.db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get()?.count ?? 0);
        if (!group.updatedAtColumn || !this.hasColumn(table, group.updatedAtColumn)) continue;
        const row = this.db
          .prepare(`SELECT MAX("${group.updatedAtColumn}") AS latest FROM "${table}"`)
          .get();
        updatedAt = Math.max(updatedAt ?? 0, Number(row?.latest) || 0) || null;
      }
      result.push({ ...group, entries, updatedAt });
    }
    return result;
  }

  clearDatabaseCacheGroup(id, groups = databaseCacheGroupDefinitions) {
    const group = groups.find((candidate) => candidate.id === id);
    if (!group) throw new Error("Unknown database cache group.");
    if (group.clearable === false) throw new Error("This database cache group is read-only.");
    const tables = (group.tables ?? []).filter((table) => this.hasTable(table));
    return this.transaction(() => {
      for (const table of tables) this.db.prepare(`DELETE FROM "${table}"`).run();
    });
  }

  hasColumn(table, column) {
    return allRows(this.db.prepare(`PRAGMA table_info("${table}")`)).some((row) => row.name === column);
  }
}
