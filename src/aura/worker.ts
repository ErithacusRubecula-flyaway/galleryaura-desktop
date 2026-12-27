/** Upload queue: two parallel runners over the aura_upload_queue table. */
import type { CropRect, QueueSummary } from '../shared/types.ts';
import { AuraApiError, type AuraClient } from './client.ts';
import type { PreparedImage } from './image-prep.ts';
import type { AuraStore, JobRow } from './store.ts';

const CONCURRENCY = 2;

export interface WorkerDeps {
  store: AuraStore;
  /** False while there is no session or the direct connection is off. */
  canRun(): Promise<boolean>;
  client(): AuraClient;
  hashFile(path: string): Promise<string>;
  prepare(path: string, hash: string, crop: CropRect | null, rotationCw: number): Promise<PreparedImage>;
  duplicatePolicy(): string;
  /** Refresh caches after a job changed something on a frame. */
  afterChange(client: AuraClient, frameId: string): Promise<void>;
  changed(): void;
  warn(message: string): void;
}

export class UploadWorker {
  paused = false;
  lastError: string | null = null;
  private stopped = false;
  private runners = 0;
  private readonly running = new Set<Promise<void>>();
  /** Two jobs for the same content on the same frame must not upload twice. */
  private readonly locks = new Map<string, Promise<void>>();
  private readonly deps: WorkerDeps;

  constructor(deps: WorkerDeps) {
    this.deps = deps;
  }

  kick(): void {
    while (!this.stopped && !this.paused && this.runners < CONCURRENCY) {
      this.runners++;
      const run: Promise<void> = this.run()
        .catch(() => this.deps.warn('Warteschlange unerwartet beendet'))
        .finally(() => this.running.delete(run));
      this.running.add(run);
    }
  }

  private async run(): Promise<void> {
    try {
      for (;;) {
        const ready = await this.deps.canRun();
        if (!ready || this.stopped || this.paused) return;
        const job = this.deps.store.claimJob();
        if (!job) return;
        this.deps.changed();
        await this.process(job);
        if (!this.stopped) this.deps.changed();
      }
    } finally {
      // synchronous with the last claim, so a following kick() starts a new runner
      this.runners--;
    }
  }

  pause(): void {
    this.paused = true;
    this.deps.changed();
  }
  resume(): void {
    this.paused = false;
    this.lastError = null;
    this.deps.changed();
    this.kick();
  }
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled([...this.running]);
  }
  /** Resolves when nothing is in progress any more. */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.allSettled([...this.running]);
  }

  summary(): QueueSummary {
    const c = this.deps.store.queueCounts();
    const n = (key: string) => c[key] ?? 0;
    return {
      paused: this.paused,
      running: n('uploading') > 0,
      pending: n('pending'),
      uploading: n('uploading'),
      done: n('done'),
      failed: n('error'),
      canceled: n('canceled'),
      skipped: n('skipped'),
      last_error: this.lastError
    };
  }

  private async locked(key: string, work: () => Promise<void>): Promise<void> {
    while (this.locks.has(key)) await this.locks.get(key);
    let release!: () => void;
    this.locks.set(key, new Promise<void>((resolve) => (release = resolve)));
    try {
      await work();
    } finally {
      this.locks.delete(key);
      release();
    }
  }

  private async process(job: JobRow): Promise<void> {
    const { store } = this.deps;
    try {
      const hash = await this.deps.hashFile(job.local_path);
      await this.locked(`${job.frame_id}:${hash}`, () => this.transfer(job, hash));
    } catch (err) {
      if (this.stopped) return; // stays "uploading" and is reset on the next start
      const message = err instanceof Error ? err.message : String(err);
      const disabled = (err as { code?: string }).code === 'aura_disabled';
      if (disabled || (err instanceof AuraApiError && err.status === 401)) {
        store.updateJob(job.id, 'pending', 0, message);
        this.lastError = message;
        this.paused = true;
      } else {
        this.deps.warn(`Upload ${job.id} fehlgeschlagen: ${message}`);
        const code = (err as NodeJS.ErrnoException).code;
        store.updateJob(job.id, 'error', 0, code === 'ENOENT' ? 'Bilddatei nicht gefunden' : message);
      }
    }
  }

  private async transfer(job: JobRow, hash: string): Promise<void> {
    const { store } = this.deps;
    const cancelled = () => this.stopped || store.jobStatus(job.id) !== 'uploading';
    if (cancelled()) return;
    const client = this.deps.client();
    const frameId = job.frame_id;
    const caption = job.caption?.trim() || null;
    const beam = Boolean(job.beam_immediately);
    let crop: CropRect | null = null;
    try {
      crop = job.crop_json ? (JSON.parse(job.crop_json) as CropRect) : null;
    } catch {
      crop = null;
    }
    const rotation = job.rotation_cw % 360;
    const force = Boolean(job.force_reupload) || crop !== null || rotation !== 0;
    const policy = this.deps.duplicatePolicy();
    const existing = store.ledgerByHash(frameId, hash);

    if (existing && existing.state !== 'removed' && !force && policy !== 'reupload') {
      const assetId = existing.aura_asset_id;
      if (existing.state === 'excluded' || beam || policy === 'reselect') {
        await client.selectAssets(frameId, [assetId]);
        store.upsertLedger({ frameId, hash, path: job.local_path, imageId: job.image_id, assetId, caption });
        store.setSelected(frameId, [assetId], true);
      }
      if (caption) await client.upsertCaption(assetId, frameId, caption).catch(() => this.deps.warn('Unterschrift nicht gesetzt'));
      if (beam) {
        await client.gotoAsset(frameId, assetId, 0);
        store.updateJob(job.id, 'done', 100, null, assetId);
      } else {
        store.updateJob(job.id, 'skipped', 100, 'Bereits auf diesem Rahmen vorhanden (übersprungen)', assetId);
      }
      await this.deps.afterChange(client, frameId);
      return;
    }

    store.updateJob(job.id, 'uploading', 45);
    const image = await this.deps.prepare(job.local_path, hash, crop, rotation);
    if (cancelled()) return;
    store.updateJob(job.id, 'uploading', 75);
    const result = await client.uploadPreparedImage(frameId, image, { caption, beam, localImageId: job.image_id });
    store.upsertLedger({
      frameId,
      hash,
      path: job.local_path,
      imageId: job.image_id,
      assetId: result.asset_id,
      localIdentifier: result.local_identifier,
      md5: image.md5,
      state: 'selected',
      caption
    });
    store.updateJob(job.id, 'done', 100, null, result.asset_id);
    await this.deps.afterChange(client, frameId);
  }
}
