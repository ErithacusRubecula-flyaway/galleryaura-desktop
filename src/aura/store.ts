/** Tables and columns of the previous version (aura_*), on the shared database connection. */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { Raw } from './client.ts';

export interface LedgerRow {
  frame_id: string;
  content_hash: string;
  local_path: string;
  local_image_id: number | null;
  aura_asset_id: string;
  state: string;
  caption: string | null;
}

export interface JobRow {
  id: number;
  frame_id: string;
  image_id: number | null;
  local_path: string;
  filename: string;
  caption: string | null;
  crop_json: string | null;
  rotation_cw: number;
  beam_immediately: number;
  force_reupload: number;
  status: string;
  progress: number;
  error_msg: string | null;
  aura_asset_id: string | null;
}

export interface LocalImage {
  id: number;
  path: string;
  filename: string;
  width: number;
  height: number;
}

const now = () => Date.now() / 1000;
const marks = (list: unknown[]) => list.map(() => '?').join(',');
const chunks = <T>(list: T[], size = 400): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

function parse(json: unknown): Raw | null {
  try {
    const value = JSON.parse(String(json));
    return value && typeof value === 'object' ? (value as Raw) : null;
  } catch {
    return null;
  }
}

export class AuraStore {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.init();
  }

  private all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.db.prepare(sql).all(...params) as T[];
  }
  private one<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.db.prepare(sql).get(...params) as T | undefined;
  }
  private run(sql: string, ...params: SQLInputValue[]) {
    return this.db.prepare(sql).run(...params);
  }
  private transaction(work: () => void): void {
    this.db.exec('SAVEPOINT aura');
    try {
      work();
      this.db.exec('RELEASE aura');
    } catch (err) {
      this.db.exec('ROLLBACK TO aura; RELEASE aura');
      throw err;
    }
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS aura_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS aura_frames_cache (
        frame_id TEXT PRIMARY KEY, name TEXT NOT NULL, data_json TEXT NOT NULL, updated_at REAL NOT NULL);
      CREATE TABLE IF NOT EXISTS aura_assets_cache (
        frame_id TEXT NOT NULL, asset_id TEXT NOT NULL,
        selected INTEGER NOT NULL DEFAULT 1, hidden INTEGER NOT NULL DEFAULT 0,
        taken_at TEXT, uploaded_at TEXT, data_json TEXT NOT NULL, updated_at REAL NOT NULL,
        PRIMARY KEY (frame_id, asset_id));
      CREATE INDEX IF NOT EXISTS idx_aura_assets_frame_sel ON aura_assets_cache(frame_id, selected);
      CREATE TABLE IF NOT EXISTS aura_sync_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT, frame_id TEXT NOT NULL, content_hash TEXT NOT NULL,
        local_path TEXT NOT NULL, local_image_id INTEGER, aura_asset_id TEXT NOT NULL,
        local_identifier TEXT, md5_hash TEXT, state TEXT NOT NULL DEFAULT 'selected', caption TEXT,
        uploaded_at REAL NOT NULL, updated_at REAL NOT NULL, UNIQUE(frame_id, content_hash));
      CREATE INDEX IF NOT EXISTS idx_aura_ledger_path ON aura_sync_ledger(local_path);
      CREATE INDEX IF NOT EXISTS idx_aura_ledger_imgid ON aura_sync_ledger(local_image_id);
      CREATE INDEX IF NOT EXISTS idx_aura_ledger_asset ON aura_sync_ledger(frame_id, aura_asset_id);
      CREATE TABLE IF NOT EXISTS aura_upload_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT, frame_id TEXT NOT NULL, image_id INTEGER,
        local_path TEXT NOT NULL, filename TEXT NOT NULL, caption TEXT, crop_json TEXT,
        rotation_cw INTEGER NOT NULL DEFAULT 0, beam_immediately INTEGER NOT NULL DEFAULT 0,
        force_reupload INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
        progress INTEGER NOT NULL DEFAULT 0, error_msg TEXT, aura_asset_id TEXT,
        created_at REAL NOT NULL, updated_at REAL NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_aura_queue_status ON aura_upload_queue(status, id);
      CREATE TABLE IF NOT EXISTS aura_group_links (
        collection_id INTEGER NOT NULL, frame_id TEXT NOT NULL,
        sync_mode TEXT NOT NULL DEFAULT 'additive', last_synced_at REAL,
        PRIMARY KEY (collection_id, frame_id));
    `);
    const columns = new Set(this.all<{ name: string }>('PRAGMA table_info(aura_upload_queue)').map((r) => r.name));
    if (!columns.has('crop_json')) this.db.exec('ALTER TABLE aura_upload_queue ADD COLUMN crop_json TEXT');
    if (!columns.has('rotation_cw')) this.db.exec('ALTER TABLE aura_upload_queue ADD COLUMN rotation_cw INTEGER NOT NULL DEFAULT 0');
  }

  // ---- config ----

  get(key: string): string | null {
    return this.one<{ value: string }>('SELECT value FROM aura_config WHERE key = ?', key)?.value ?? null;
  }
  set(key: string, value: string): void {
    this.run('INSERT OR REPLACE INTO aura_config (key, value) VALUES (?, ?)', key, value);
  }
  unset(key: string): void {
    this.run('DELETE FROM aura_config WHERE key = ?', key);
  }

  identity(): { device_identifier: string; client_device_id: string; identifier_for_vendor: string } {
    const saved = parse(this.get('device_identity'));
    if (saved?.device_identifier && saved.client_device_id) return saved as ReturnType<AuraStore['identity']>;
    const identity = { device_identifier: randomUUID(), client_device_id: randomUUID(), identifier_for_vendor: randomUUID() };
    this.set('device_identity', JSON.stringify(identity));
    return identity;
  }

  // ---- frames ----

  private putFrame(frame: Raw): void {
    this.run(
      'INSERT OR REPLACE INTO aura_frames_cache (frame_id, name, data_json, updated_at) VALUES (?, ?, ?, ?)',
      String(frame.id),
      String(frame.name || 'Aura Frame'),
      JSON.stringify(frame),
      now()
    );
  }

  replaceFrames(frames: Raw[]): void {
    const valid = frames.filter((f) => f?.id);
    this.transaction(() => {
      valid.forEach((f) => this.putFrame(f));
      const ids = valid.map((f) => String(f.id));
      if (ids.length) this.run(`DELETE FROM aura_frames_cache WHERE frame_id NOT IN (${marks(ids)})`, ...ids);
    });
  }
  saveFrame(frame: Raw): void {
    if (frame?.id) this.putFrame(frame);
  }
  frames(): Raw[] {
    return this.all<{ data_json: string }>('SELECT data_json FROM aura_frames_cache ORDER BY name COLLATE NOCASE')
      .map((r) => parse(r.data_json))
      .filter((f): f is Raw => f !== null);
  }
  frame(frameId: string): Raw | null {
    return parse(this.one<{ data_json: string }>('SELECT data_json FROM aura_frames_cache WHERE frame_id = ?', frameId)?.data_json);
  }

  // ---- assets ----

  replaceAssets(frameId: string, assets: Raw[]): void {
    const stamp = now();
    this.transaction(() => {
      this.run('DELETE FROM aura_assets_cache WHERE frame_id = ?', frameId);
      for (const a of assets) {
        if (!a?.id) continue;
        this.run(
          `INSERT OR REPLACE INTO aura_assets_cache
             (frame_id, asset_id, selected, hidden, taken_at, uploaded_at, data_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          frameId,
          String(a.id),
          (a.selected ?? true) ? 1 : 0,
          a.hidden ? 1 : 0,
          String(a.taken_at ?? ''),
          String(a.uploaded_at ?? ''),
          JSON.stringify(a),
          stamp
        );
      }
    });
  }

  assets(frameId: string, filter: 'selected' | 'excluded' | 'all'): Raw[] {
    const extra = filter === 'selected' ? ' AND selected = 1' : filter === 'excluded' ? ' AND selected = 0' : '';
    return this.all<{ data_json: string }>(
      `SELECT data_json FROM aura_assets_cache WHERE frame_id = ?${extra} ORDER BY uploaded_at DESC, taken_at DESC`,
      frameId
    )
      .map((r) => parse(r.data_json))
      .filter((a): a is Raw => a !== null);
  }

  setSelected(frameId: string, assetIds: string[], selected: boolean): void {
    this.transaction(() => {
      for (const id of assetIds) {
        this.patchAsset(frameId, id, { selected, hidden: !selected });
        this.run(
          'UPDATE aura_sync_ledger SET state = ?, updated_at = ? WHERE frame_id = ? AND aura_asset_id = ?',
          selected ? 'selected' : 'excluded',
          now(),
          frameId,
          id
        );
      }
    });
  }

  markRemoved(frameId: string, assetIds: string[]): void {
    this.transaction(() => {
      for (const id of assetIds) {
        this.run('DELETE FROM aura_assets_cache WHERE frame_id = ? AND asset_id = ?', frameId, id);
        this.run(
          "UPDATE aura_sync_ledger SET state = 'removed', updated_at = ? WHERE frame_id = ? AND aura_asset_id = ?",
          now(),
          frameId,
          id
        );
      }
    });
  }

  patchAsset(frameId: string, assetId: string, patch: Raw): void {
    const row = this.one<{ data_json: string }>(
      'SELECT data_json FROM aura_assets_cache WHERE frame_id = ? AND asset_id = ?',
      frameId,
      assetId
    );
    const data = parse(row?.data_json);
    if (!data) return;
    Object.assign(data, patch);
    this.run(
      `UPDATE aura_assets_cache SET data_json = ?, selected = ?, hidden = ?, taken_at = ?, updated_at = ?
       WHERE frame_id = ? AND asset_id = ?`,
      JSON.stringify(data),
      (data.selected ?? true) ? 1 : 0,
      data.hidden ? 1 : 0,
      String(data.taken_at ?? ''),
      now(),
      frameId,
      assetId
    );
  }

  // ---- ledger ----

  upsertLedger(e: {
    frameId: string;
    hash: string;
    path: string;
    imageId: number | null;
    assetId: string;
    localIdentifier?: string | null;
    md5?: string | null;
    state?: string;
    caption?: string | null;
  }): void {
    const stamp = now();
    this.run(
      `INSERT INTO aura_sync_ledger
         (frame_id, content_hash, local_path, local_image_id, aura_asset_id,
          local_identifier, md5_hash, state, caption, uploaded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(frame_id, content_hash) DO UPDATE SET
         local_path = excluded.local_path,
         local_image_id = COALESCE(excluded.local_image_id, aura_sync_ledger.local_image_id),
         aura_asset_id = excluded.aura_asset_id,
         local_identifier = COALESCE(excluded.local_identifier, aura_sync_ledger.local_identifier),
         md5_hash = COALESCE(excluded.md5_hash, aura_sync_ledger.md5_hash),
         state = excluded.state,
         caption = COALESCE(excluded.caption, aura_sync_ledger.caption),
         updated_at = excluded.updated_at`,
      e.frameId,
      e.hash,
      e.path,
      e.imageId,
      e.assetId,
      e.localIdentifier ?? null,
      e.md5 ?? null,
      e.state ?? 'selected',
      e.caption ?? null,
      stamp,
      stamp
    );
  }
  ledgerByHash(frameId: string, hash: string): LedgerRow | undefined {
    return this.one<LedgerRow>('SELECT * FROM aura_sync_ledger WHERE frame_id = ? AND content_hash = ?', frameId, hash);
  }
  ledgerByPath(frameId: string, path: string): LedgerRow | undefined {
    return this.one<LedgerRow>(
      'SELECT * FROM aura_sync_ledger WHERE frame_id = ? AND local_path = ? ORDER BY updated_at DESC LIMIT 1',
      frameId,
      path
    );
  }
  ledgerByAssets(frameId: string, assetIds: string[]): Map<string, LedgerRow> {
    const out = new Map<string, LedgerRow>();
    for (const part of chunks(assetIds)) {
      for (const row of this.all<LedgerRow>(
        `SELECT * FROM aura_sync_ledger WHERE frame_id = ? AND aura_asset_id IN (${marks(part)})`,
        frameId,
        ...part
      )) {
        out.set(row.aura_asset_id, row);
      }
    }
    return out;
  }

  // ---- queue ----

  enqueue(
    frameId: string,
    images: LocalImage[],
    opts: { caption?: string | null; crop?: object | null; rotationCw?: number; beam?: boolean; force?: boolean } = {}
  ): number {
    const stamp = now();
    this.transaction(() => {
      images.forEach((image, i) => {
        this.run(
          `INSERT INTO aura_upload_queue
             (frame_id, image_id, local_path, filename, caption, crop_json, rotation_cw,
              beam_immediately, force_reupload, status, progress, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
          frameId,
          image.id,
          image.path,
          image.filename,
          opts.caption ?? null,
          opts.crop ? JSON.stringify(opts.crop) : null,
          opts.rotationCw ?? 0,
          // only the last picture of a batch is shown immediately
          opts.beam && i === images.length - 1 ? 1 : 0,
          opts.force ? 1 : 0,
          stamp,
          stamp
        );
      });
    });
    return images.length;
  }

  claimJob(): JobRow | null {
    const row = this.one<JobRow>("SELECT * FROM aura_upload_queue WHERE status = 'pending' ORDER BY id LIMIT 1");
    if (!row) return null;
    this.run("UPDATE aura_upload_queue SET status = 'uploading', progress = 10, updated_at = ? WHERE id = ?", now(), row.id);
    return { ...row, status: 'uploading', progress: 10 };
  }

  /** Only touches jobs that are still uploading, so a cancel is never overwritten. */
  updateJob(id: number, status: string, progress: number, error: string | null = null, assetId: string | null = null): void {
    this.run(
      `UPDATE aura_upload_queue SET status = ?, progress = ?, error_msg = ?,
         aura_asset_id = COALESCE(?, aura_asset_id), updated_at = ?
       WHERE id = ? AND status = 'uploading'`,
      status,
      progress,
      error,
      assetId,
      now(),
      id
    );
  }
  jobStatus(id: number): string | undefined {
    return this.one<{ status: string }>('SELECT status FROM aura_upload_queue WHERE id = ?', id)?.status;
  }
  jobs(limit: number): JobRow[] {
    return this.all<JobRow>('SELECT * FROM aura_upload_queue ORDER BY id DESC LIMIT ?', limit);
  }
  queueCounts(): Record<string, number> {
    return Object.fromEntries(
      this.all<{ status: string; n: number }>('SELECT status, COUNT(*) AS n FROM aura_upload_queue GROUP BY status').map((r) => [
        r.status,
        Number(r.n)
      ])
    );
  }
  resetStuckJobs(): void {
    this.run("UPDATE aura_upload_queue SET status = 'pending', progress = 0, updated_at = ? WHERE status = 'uploading'", now());
  }
  retryFailed(): void {
    this.run(
      "UPDATE aura_upload_queue SET status = 'pending', progress = 0, error_msg = NULL, updated_at = ? WHERE status IN ('error', 'canceled')",
      now()
    );
  }
  cancel(jobId?: number): void {
    if (jobId === undefined) {
      this.run("UPDATE aura_upload_queue SET status = 'canceled', updated_at = ? WHERE status = 'pending'", now());
    } else {
      this.run(
        "UPDATE aura_upload_queue SET status = 'canceled', updated_at = ? WHERE id = ? AND status IN ('pending', 'uploading')",
        now(),
        jobId
      );
    }
  }
  clearFinished(): void {
    this.run("DELETE FROM aura_upload_queue WHERE status IN ('done', 'skipped', 'canceled', 'error')");
  }

  // ---- groups ----

  saveGroupLink(collectionId: number, frameId: string, mode: string): void {
    this.run(
      'INSERT OR REPLACE INTO aura_group_links (collection_id, frame_id, sync_mode, last_synced_at) VALUES (?, ?, ?, ?)',
      collectionId,
      frameId,
      mode,
      now()
    );
  }
  groupLinks(): Raw[] {
    return this.all<Raw>('SELECT * FROM aura_group_links').map((r) => ({ ...r }));
  }

  // ---- local library ----

  imagesByIds(ids: number[]): LocalImage[] {
    const clean = [...new Set(ids.map((i) => Math.trunc(Number(i))).filter((i) => Number.isFinite(i)))];
    const byId = new Map<number, LocalImage>();
    for (const part of chunks(clean)) {
      for (const row of this.all<LocalImage>(`SELECT id, path, filename, width, height FROM images WHERE id IN (${marks(part)})`, ...part)) {
        byId.set(row.id, row);
      }
    }
    return clean.map((i) => byId.get(i)).filter((r): r is LocalImage => r !== undefined);
  }
  allImages(): LocalImage[] {
    return this.all<LocalImage>('SELECT id, path, filename, width, height FROM images');
  }
  imagesWhere(where: string, params: SQLInputValue[]): LocalImage[] {
    return this.all<LocalImage>(`SELECT i.id, i.path, i.filename, i.width, i.height FROM images i WHERE ${where}`, ...params);
  }
}
