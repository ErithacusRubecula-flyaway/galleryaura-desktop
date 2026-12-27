/** Frame integration: the unofficial direct connection (off by default), demo mode and the official exports. */
import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { blake2bHex, buildCollectionWhere, getSetting, isSafeMode, setSetting } from '../core/index.ts';
import type { Ctx } from '../core/context.ts';
import { parseFolders } from '../core/images.ts';
import { AppError, type AuraApi } from '../shared/api.ts';
import type * as T from '../shared/types.ts';
import { AuraApiError, RealAuraClient, type AuraClient, type Raw } from './client.ts';
import { DEMO_USER, DemoAuraClient } from './demo.ts';
import { checkRecipient, exportImages } from './exports.ts';
import { prepareJpeg, UPLOAD_PROFILES } from './image-prep.ts';
import { cachedImage, downloadImage, isAllowedImageUrl, type CachedImage } from './images.ts';
import { AuraStore, type LocalImage } from './store.ts';
import { UploadWorker } from './worker.ts';

const DIRECT = 'aura_direct_enabled';
const POLICIES = ['skip', 'reselect', 'reupload'];
const QUEUE_EVENT_MS = 250;

export interface AuraOptions {
  /** Replaces the network, for tests. */
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  demoDelayMs?: number;
}

interface Credentials {
  token: string;
  userId: string;
  email: string;
  name: string;
}

export interface Aura extends AuraApi {
  shutdown(): Promise<void>;
  imageFile(key: string): Promise<CachedImage | null>;
}

const disabledError = () => new AppError('aura_disabled', 'Die direkte Verbindung zum Bilderrahmen ist ausgeschaltet.');

function toAppError(err: unknown): unknown {
  if (err instanceof AppError) return err;
  if (err instanceof AuraApiError) {
    if (err.status === 401) return new AppError('aura_auth', err.message);
    return new AppError(err.status === 0 ? 'network' : err.status === 404 ? 'not_found' : 'aura_api', err.message);
  }
  return new AppError('internal', err instanceof Error ? err.message : String(err));
}

const isFile = (path: string) => stat(path).then((s) => s.isFile(), () => false);

function ids(list: unknown): string[] {
  if (!Array.isArray(list) || !list.every((v) => typeof v === 'string' && v)) {
    throw new AppError('invalid_input', 'Ungültige Fotoauswahl.');
  }
  return list as string[];
}

const SETTING_TYPES: Record<string, 'string' | 'boolean' | [number, number]> = {
  name: 'string',
  slideshow_interval: [15, 86400],
  slideshow_auto: 'boolean',
  sort_mode: 'string',
  auto_brightness: 'boolean',
  brightness: [0, 100],
  min_brightness: [0, 100],
  max_brightness: [0, 100],
  sense_motion: 'boolean',
  gestures_on: 'boolean',
  scheduled_display_sleep: 'boolean',
  scheduled_display_on_at: 'string',
  scheduled_display_off_at: 'string',
  portrait_pairing_off: 'boolean',
  live_photos_on: 'boolean',
  thanks_on: 'boolean',
  letterbox_style: 'string',
  matting_color: 'string'
};

function cleanPatch(patch: T.FrameSettingsPatch): Raw {
  const out: Raw = {};
  for (const [key, value] of Object.entries(patch ?? {})) {
    const type = Object.hasOwn(SETTING_TYPES, key) ? SETTING_TYPES[key] : undefined;
    if (!type || value === undefined || value === null) continue;
    const valid = Array.isArray(type)
      ? Number.isInteger(value) && (value as number) >= type[0] && (value as number) <= type[1]
      : typeof value === type;
    if (!valid) throw new AppError('invalid_input', `Ungültiger Wert für ${key}.`);
    out[key] = value;
  }
  return out;
}

export function createAura(ctx: Ctx, options: AuraOptions = {}): Aura {
  const store = new AuraStore(ctx.db);
  const closing = new AbortController();
  const baseFetch = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => delay(ms, undefined, { signal: closing.signal }));
  const directEnabled = () => getSetting(ctx, DIRECT, '0') === '1';
  const demoMode = () => store.get('mock_mode') === '1';

  /** The only way out to the network. */
  const netFetch: typeof fetch = async (input, init) => {
    if (!directEnabled()) throw disabledError();
    const signals = [closing.signal, ...(init?.signal ? [init.signal] : [])];
    return baseFetch(input, { ...init, signal: AbortSignal.any(signals) });
  };

  // ---- credentials ----

  let cache: { blob: string; value: Credentials | null } | null = null;
  async function credentials(): Promise<Credentials | null> {
    if (demoMode()) return null;
    const blob = store.get('auth_secret');
    if (!blob) return null;
    if (cache?.blob !== blob) {
      let value: Credentials | null = null;
      try {
        const data = JSON.parse(await ctx.platform.decrypt(blob)) as Raw;
        if (data.token && data.user_id) {
          value = { token: data.token, userId: data.user_id, email: data.email ?? '', name: data.user_name ?? '' };
        }
      } catch {
        ctx.log('warn', 'Gespeicherte Aura-Anmeldung lässt sich nicht lesen.');
      }
      cache = { blob, value };
    }
    return cache.value;
  }

  const real = new RealAuraClient({
    fetch: netFetch,
    sleep,
    identity: () => store.identity(),
    credentials,
    onExpired: () => store.set('session_expired', '1'),
    warn: (message) => ctx.log('warn', `Aura: ${message}`)
  });

  let demo: DemoAuraClient | null = null;
  const demoLang = () => {
    const chosen = getSetting(ctx, 'ui.lang', '');
    return (chosen ? chosen.includes('de') : Intl.DateTimeFormat().resolvedOptions().locale.startsWith('de')) ? 'de' : 'en';
  };
  const demoClient = () => (demo ??= new DemoAuraClient(ctx.db, options.demoDelayMs, demoLang()));

  function client(): AuraClient {
    if (demoMode()) return demoClient();
    if (!directEnabled()) throw disabledError();
    return real;
  }

  async function authenticated(): Promise<boolean> {
    return demoMode() || (await credentials()) !== null;
  }
  async function requireSession(): Promise<AuraClient> {
    const active = client();
    if (!(await authenticated())) throw new AppError('aura_auth', 'Bitte zuerst bei Aura anmelden oder den Demo-Modus aktivieren.');
    return active;
  }

  // ---- what the UI gets ----

  /** Replaces a remote picture address by media://aura/<key> and remembers the address. */
  function mediaUrl(source: unknown): string | null {
    const url = String(source ?? '');
    if (url.startsWith('media://') || (demoMode() && url.startsWith('data:image/svg+xml,'))) return url;
    if (!isAllowedImageUrl(url)) return null;
    const key = createHash('sha256').update(url).digest('hex').slice(0, 32);
    if (!store.get(`img:${key}`)) store.set(`img:${key}`, url);
    return `media://aura/${key}`;
  }

  function presentAsset(asset: Raw): T.AuraAsset {
    const out: Raw = { ...asset };
    for (const key of Object.keys(out)) if (key.endsWith('_url')) delete out[key];
    return {
      ...out,
      id: String(asset.id),
      selected: Boolean(asset.selected ?? true),
      caption: asset.caption || null,
      original_file_name: asset.original_file_name ?? null,
      taken_at: asset.taken_at ?? null,
      width: Number(asset.width ?? 0),
      height: Number(asset.height ?? 0),
      rotation_cw: Number(asset.rotation_cw ?? 0),
      thumb_url: mediaUrl(asset.best_thumb_url ?? asset.thumbnail_url ?? asset.landscape_url ?? asset.portrait_url),
      full_url: mediaUrl(asset.best_preview_url ?? asset.landscape_url ?? asset.portrait_url ?? asset.thumbnail_url)
    };
  }

  function presentFrame(frame: Raw): T.AuraFrame {
    const out: Raw = { ...frame, id: String(frame.id), name: String(frame.name || 'Aura Frame') };
    if (frame.last_impression?.asset) {
      out.last_impression = { ...frame.last_impression, asset: presentAsset(frame.last_impression.asset) };
    }
    return out as T.AuraFrame;
  }

  const framesChanged = (frameId: string | null) => ctx.emit('aura-changed', { frame_id: frameId });

  async function refreshFrame(active: AuraClient, frameId: string): Promise<Raw> {
    const frame = await active.getFrame(frameId);
    store.saveFrame(frame);
    return frame;
  }

  // ---- queue ----

  let timer: NodeJS.Timeout | null = null;
  let lastQueueEvent = 0;
  let stopped = false;
  /** At most one event per 250 ms, the last state always arrives. */
  function queueChanged(): void {
    if (timer || stopped) return;
    const send = () => {
      timer = null;
      lastQueueEvent = Date.now();
      ctx.emit('aura-queue', worker.summary());
    };
    const wait = lastQueueEvent + QUEUE_EVENT_MS - Date.now();
    if (wait <= 0) send();
    else timer = setTimeout(send, wait);
  }

  const profile = () => {
    const value = store.get('upload_profile') ?? '';
    return Object.hasOwn(UPLOAD_PROFILES, value) ? value : 'balanced';
  };

  const worker: UploadWorker = new UploadWorker({
    store,
    canRun: async () => demoMode() || (directEnabled() && store.get('session_expired') !== '1' && (await credentials()) !== null),
    client,
    hashFile: (path) => blake2bHex({ file: path }),
    prepare: (path, hash, crop, rotationCw) => prepareJpeg(path, { profile: profile(), hash, crop, rotationCw }),
    duplicatePolicy: () => store.get('duplicate_policy') || 'skip',
    afterChange: async (active, frameId) => {
      try {
        await refreshFrame(active, frameId);
        if (demoMode()) store.replaceAssets(frameId, await active.getAllFrameAssets(frameId));
      } catch {
        // the upload itself succeeded, the cache is refreshed later
      }
      framesChanged(frameId);
      ctx.emit('library-changed', { reason: 'aura' });
    },
    changed: queueChanged,
    warn: (message) => ctx.log('warn', `Aura: ${message}`)
  });

  let pausedByDisable = false;
  store.resetStuckJobs();
  const startup = setImmediate(() => worker.kick());

  function preferences(): T.AuraPreferences {
    return {
      default_frame_id: store.get('default_frame_id') || null,
      upload_profile: profile(),
      duplicate_policy: store.get('duplicate_policy') || 'skip'
    };
  }

  async function status(): Promise<T.AuraStatus> {
    const mock = demoMode();
    const creds = await credentials();
    return {
      direct_enabled: directEnabled(),
      authenticated: mock || creds !== null,
      mock_mode: mock,
      session_expired: !mock && store.get('session_expired') === '1',
      email: mock ? DEMO_USER.email : (creds?.email ?? ''),
      user_name: mock ? `${DEMO_USER.name} (Demo-Modus)` : (creds?.name ?? ''),
      user_id: mock ? DEMO_USER.id : (creds?.userId ?? ''),
      preferences: preferences(),
      upload_profiles: UPLOAD_PROFILES,
      queue: worker.summary(),
      group_links: store.groupLinks() as T.GroupLink[]
    };
  }

  /** Library entries whose file still exists. */
  async function localImages(imageIds: number[]): Promise<LocalImage[]> {
    if (!Array.isArray(imageIds)) throw new AppError('invalid_input', 'Ungültige Bildauswahl.');
    const images = store.imagesByIds(imageIds);
    const present = await Promise.all(images.map((i) => isFile(i.path)));
    return images.filter((_, i) => present[i]);
  }

  function clearSession(): void {
    store.unset('auth_secret');
    store.set('mock_mode', '0');
    store.set('session_expired', '0');
    cache = null;
    demo = null;
  }

  function queueSummaryNow(): T.QueueSummary {
    queueChanged();
    return worker.summary();
  }

  /** Lets the queue run again; in real mode only with the direct connection on. */
  function resumeQueue(): T.QueueSummary {
    client();
    pausedByDisable = false;
    worker.resume();
    return worker.summary();
  }

  const exportWith = (keepCaptureDate: boolean) => (image: LocalImage) =>
    blake2bHex({ file: image.path }).then((hash) => prepareJpeg(image.path, { profile: profile(), hash, keepCaptureDate }));

  const api: AuraApi['aura'] = {
    status,

    async setDirectEnabled(enabled) {
      setSetting(ctx, DIRECT, enabled === true ? '1' : '0');
      if (enabled !== true && !demoMode() && !worker.paused) {
        pausedByDisable = true;
        worker.pause();
      } else if (enabled === true && pausedByDisable) {
        pausedByDisable = false;
        worker.resume();
      }
      return status();
    },

    async login(email, password) {
      if (!directEnabled()) throw disabledError();
      const mail = String(email ?? '').trim();
      if (mail.length < 3 || typeof password !== 'string' || !password) {
        throw new AppError('invalid_input', 'Bitte E-Mail und Passwort angeben.');
      }
      const user = await real.login(mail, password);
      const blob = await ctx.platform.encrypt(
        JSON.stringify({ token: user.token, user_id: user.userId, email: user.email, user_name: user.name, saved_at: Date.now() / 1000 })
      );
      clearSession();
      store.set('auth_secret', blob);
      const frames = await real.listFrames();
      store.replaceFrames(frames);
      if (frames[0] && !frames.some((f) => String(f.id) === store.get('default_frame_id'))) {
        store.set('default_frame_id', String(frames[0].id));
      }
      worker.resume();
      framesChanged(null);
      return status();
    },

    async enableDemo() {
      clearSession();
      store.set('mock_mode', '1');
      const active = demoClient();
      const frames = await active.listFrames();
      store.replaceFrames(frames);
      for (const frame of frames) store.replaceAssets(frame.id, await active.getAllFrameAssets(frame.id));
      store.set('default_frame_id', String(frames[0]?.id ?? ''));
      worker.resume();
      framesChanged(null);
      return status();
    },

    async logout() {
      worker.pause();
      if (!demoMode() && directEnabled() && (await credentials())) await real.logout().catch(() => {});
      clearSession();
      framesChanged(null);
      return status();
    },

    setPreferences(patch) {
      if (typeof patch?.default_frame_id === 'string' || patch?.default_frame_id === null) {
        store.set('default_frame_id', patch.default_frame_id ?? '');
      }
      if (patch?.upload_profile && Object.hasOwn(UPLOAD_PROFILES, patch.upload_profile)) store.set('upload_profile', patch.upload_profile);
      if (patch?.duplicate_policy && POLICIES.includes(patch.duplicate_policy)) store.set('duplicate_policy', patch.duplicate_policy);
      return preferences();
    },

    async frames(refresh) {
      if (!(await authenticated())) return { frames: [] };
      const cached = store.frames();
      if (!refresh && cached.length) return { frames: cached.map(presentFrame) };
      try {
        const frames = await client().listFrames();
        store.replaceFrames(frames);
        if (frames[0] && !store.get('default_frame_id')) store.set('default_frame_id', String(frames[0].id));
        // Same order as the cached list, so that nothing jumps on the next call.
        return { frames: store.frames().map(presentFrame) };
      } catch (err) {
        const mapped = toAppError(err) as AppError;
        if (cached.length && mapped.code !== 'aura_auth' && mapped.code !== 'aura_disabled') {
          return { frames: cached.map(presentFrame), warning: mapped.message };
        }
        throw mapped;
      }
    },

    async frame(frameId, refresh = true) {
      const cached = refresh ? null : store.frame(frameId);
      return presentFrame(cached ?? (await refreshFrame(await requireSession(), frameId)));
    },

    async updateFrame(frameId, patch) {
      const clean = cleanPatch(patch);
      if (!Object.keys(clean).length) {
        const cached = store.frame(frameId);
        if (!cached) throw new AppError('not_found', 'Rahmen nicht gefunden.');
        return presentFrame(cached);
      }
      const frame = await (await requireSession()).updateFrame(frameId, clean);
      store.saveFrame(frame);
      framesChanged(frameId);
      return presentFrame(frame);
    },

    async goto(frameId, opts) {
      const active = await requireSession();
      const direction = opts?.direction === -1 ? -1 : opts?.direction === 1 ? 1 : 0;
      let target = opts?.assetId ?? null;
      if (!target && direction) {
        const shown = store.assets(frameId, 'selected');
        if (shown.length) {
          const current = store.frame(frameId)?.last_impression?.asset_id;
          const at = Math.max(0, shown.findIndex((a) => a.id === current));
          target = String(shown[(at + direction + shown.length) % shown.length]!.id);
        }
      }
      await active.gotoAsset(frameId, target, direction);
      const frame = await refreshFrame(active, frameId);
      framesChanged(frameId);
      return presentFrame(frame);
    },

    async resort(frameId, mode) {
      const active = await requireSession();
      await active.resortFrame(frameId, mode === 'chronological' ? 'chronological' : 'shuffle');
      const frame = await refreshFrame(active, frameId);
      framesChanged(frameId);
      return presentFrame(frame);
    },

    async replay(frameId, withSound = true) {
      await (await requireSession()).replayVideo(frameId, withSound !== false);
    },

    async assets(frameId, opts = {}) {
      let all = store.assets(frameId, 'all');
      if (opts.refresh || !all.length) {
        const active = await requireSession();
        store.replaceAssets(frameId, await active.getAllFrameAssets(frameId));
        all = store.assets(frameId, 'all');
      }
      const selected = all.filter((a) => a.selected ?? true).length;
      const needle = (opts.q ?? '').trim().toLowerCase();
      const items = store.assets(frameId, opts.filter ?? 'selected').filter((a) => {
        if (opts.user_id && String(a.user_id ?? '') !== opts.user_id) return false;
        const w = Number(a.width ?? 0);
        const h = Number(a.height ?? 0);
        if (opts.orientation === 'landscape' && !(w > h)) return false;
        if (opts.orientation === 'portrait' && !(h > w)) return false;
        if (opts.orientation === 'square' && !(w === h && w > 0)) return false;
        if (!needle) return true;
        const text = [a.original_file_name, a.caption, a.location_name, a.user?.name, a.taken_at].map((v) => v ?? '').join(' ');
        return text.toLowerCase().includes(needle);
      });
      const ledger = store.ledgerByAssets(frameId, items.map((a) => String(a.id)));
      return {
        items: items.map((a) => {
          const entry = ledger.get(String(a.id));
          const asset = presentAsset(a);
          return entry ? { ...asset, local_path: entry.local_path, local_image_id: entry.local_image_id } : asset;
        }),
        counts: { selected, excluded: all.length - selected, all: all.length }
      };
    },

    async showAssets(frameId, assetIds) {
      const list = ids(assetIds);
      await (await requireSession()).selectAssets(frameId, list);
      store.setSelected(frameId, list, true);
      framesChanged(frameId);
    },

    async hideAssets(frameId, assetIds) {
      const list = ids(assetIds);
      await (await requireSession()).excludeAssets(frameId, list);
      store.setSelected(frameId, list, false);
      framesChanged(frameId);
    },

    async removeAssets(frameId, assetIds) {
      if (isSafeMode(ctx)) {
        throw new AppError('safe_mode', 'Safe Mode aktiv: Entfernen vom Rahmen ist gesperrt. Ausblenden ist weiter möglich.');
      }
      const list = ids(assetIds);
      await (await requireSession()).removeAssets(frameId, list);
      store.markRemoved(frameId, list);
      framesChanged(frameId);
      ctx.emit('library-changed', { reason: 'aura' });
    },

    async recallImages(frameId, imageIds) {
      const active = await requireSession();
      const assetIds: string[] = [];
      const removed: number[] = [];
      for (const image of store.imagesByIds(imageIds)) {
        const entry = store.ledgerByPath(frameId, image.path);
        if (!entry || entry.state === 'removed' || !entry.aura_asset_id) continue;
        assetIds.push(entry.aura_asset_id);
        removed.push(image.id);
      }
      if (assetIds.length) {
        await active.removeAssets(frameId, assetIds);
        store.markRemoved(frameId, assetIds);
        await refreshFrame(active, frameId).catch(() => {});
        framesChanged(frameId);
        ctx.emit('library-changed', { reason: 'aura' });
      }
      return { removed_image_ids: removed };
    },

    async rotateAsset(frameId, assetId, rotationCw) {
      const rotation = (((Math.round(Number(rotationCw)) || 0) % 360) + 360) % 360;
      await (await requireSession()).cropAsset(assetId, rotation);
      store.patchAsset(frameId, assetId, { rotation_cw: rotation });
      framesChanged(frameId);
    },

    async setTakenAt(frameId, assetId, takenAt, granularity = 'YMD') {
      await (await requireSession()).updateTakenAt(assetId, takenAt, granularity);
      store.patchAsset(frameId, assetId, { taken_at: takenAt, taken_at_granularity: granularity });
      framesChanged(frameId);
    },

    async setCaption(frameId, assetId, text) {
      const clean = String(text ?? '').trim();
      await (await requireSession()).upsertCaption(assetId, frameId, clean);
      store.patchAsset(frameId, assetId, { caption: clean });
      framesChanged(frameId);
    },

    async activities(frameId, limit = 30) {
      return (await requireSession()).getActivities(frameId, Math.max(1, Math.min(100, Math.trunc(limit) || 30)));
    },

    async comment(activityId, text) {
      const clean = String(text ?? '').trim();
      if (!clean || clean.length > 1000) throw new AppError('invalid_input', 'Der Kommentar ist leer oder zu lang.');
      await (await requireSession()).createActivityComment(activityId, clean);
    },

    async preflight(frameId, imageIds) {
      const images = await localImages(imageIds);
      const frame = store.frame(frameId);
      const portrait = frame?.orientation === 2 || frame?.orientation === 3;
      const result = {
        frame_id: frameId,
        frame_name: String(frame?.name ?? 'Aura Frame'),
        frame_orientation: (portrait ? 'portrait' : 'landscape') as 'portrait' | 'landscape',
        portrait_pairing_off: Boolean(frame?.portrait_pairing_off),
        total: images.length,
        new_count: 0,
        already_selected: 0,
        already_excluded: 0,
        orientation_mismatch: 0
      };
      for (const image of images) {
        const state = store.ledgerByPath(frameId, image.path)?.state;
        if (state === 'selected') result.already_selected++;
        else if (state === 'excluded') result.already_excluded++;
        else result.new_count++;
        if (image.width > 0 && image.height > 0 && image.height > image.width !== portrait) result.orientation_mismatch++;
      }
      return result;
    },

    async upload(request) {
      const active = await requireSession();
      const images = await localImages(request.image_ids);
      if (!images.length) throw new AppError('not_found', 'Keine gültigen lokalen Bilddateien gefunden.');
      const rotationCw = (((Math.round(Number(request.rotation_cw ?? 0)) || 0) % 360) + 360) % 360;
      const edited = Boolean(request.crop) || rotationCw !== 0;
      const frameId = request.frame_id;

      // show a single picture that is already on the frame without uploading it again
      if (request.beam_immediately && images.length === 1 && !request.force_reupload && !edited) {
        const entry = store.ledgerByPath(frameId, images[0]!.path);
        if (entry && entry.state !== 'removed' && entry.aura_asset_id) {
          try {
            const assetId = entry.aura_asset_id;
            if (entry.state === 'excluded') await active.selectAssets(frameId, [assetId]);
            if (request.caption?.trim()) await active.upsertCaption(assetId, frameId, request.caption.trim());
            await active.gotoAsset(frameId, assetId, 0);
            store.setSelected(frameId, [assetId], true);
            await refreshFrame(active, frameId);
            framesChanged(frameId);
            return { beamed_directly: true, queued: 0, queue: worker.summary() };
          } catch (err) {
            if ((toAppError(err) as AppError).code === 'aura_auth') throw err;
            ctx.log('warn', 'Aura: Sofort-Anzeige nicht möglich, Foto wird neu gesendet.');
          }
        }
      }

      const queued = store.enqueue(frameId, images, {
        caption: request.caption,
        crop: request.crop,
        rotationCw,
        beam: request.beam_immediately,
        force: request.force_reupload || edited
      });
      const queue = queueSummaryNow();
      worker.kick();
      return { beamed_directly: false, queued, queue };
    },

    queue(limit = 60) {
      const names = new Map(store.frames().map((f) => [String(f.id), String(f.name ?? 'Aura Frame')]));
      const jobs = store.jobs(Math.max(1, Math.min(200, Math.trunc(limit) || 60))).map((job) => ({
        ...job,
        local_image_id: job.image_id,
        error: job.error_msg,
        frame_name: names.get(job.frame_id) ?? 'Aura Frame'
      }));
      return { ...worker.summary(), jobs };
    },

    pauseQueue() {
      pausedByDisable = false;
      worker.pause();
      return worker.summary();
    },
    resumeQueue,
    retryFailed() {
      client();
      store.retryFailed();
      return resumeQueue();
    },
    cancelUploads(jobId) {
      store.cancel(jobId);
      return queueSummaryNow();
    },
    clearFinished() {
      store.clearFinished();
      return queueSummaryNow();
    },

    async syncGroup(collectionId, frameId, mode) {
      const active = await requireSession();
      const row = ctx.db.prepare('SELECT id, folders_json, include_subfolders FROM collections WHERE id = ?').get(collectionId) as
        | Raw
        | undefined;
      if (!row) throw new AppError('not_found', 'Gruppe nicht gefunden.');
      const where = buildCollectionWhere({
        id: Number(row.id),
        folders: parseFolders(row.folders_json),
        include_subfolders: Boolean(row.include_subfolders)
      });
      const found = store.imagesWhere(where.sql, where.params);
      const present = await Promise.all(found.map((i) => isFile(i.path)));
      const images = found.filter((_, i) => present[i]);
      if (!images.length) throw new AppError('invalid_input', 'Diese Gruppe enthält keine lokalen Bilder.');

      const keep = new Set<string>();
      const reselect: string[] = [];
      const upload: LocalImage[] = [];
      for (const image of images) {
        const entry = store.ledgerByPath(frameId, image.path);
        if (entry && entry.state !== 'removed' && entry.aura_asset_id) {
          keep.add(entry.aura_asset_id);
          if (entry.state === 'excluded') reselect.push(entry.aura_asset_id);
        } else upload.push(image);
      }
      if (reselect.length) {
        await active.selectAssets(frameId, reselect);
        store.setSelected(frameId, reselect, true);
      }
      let excluded: string[] = [];
      const syncMode = mode === 'exclusive_scene' ? 'exclusive_scene' : 'additive';
      if (syncMode === 'exclusive_scene') {
        // the cache may be stale, hide against what is really on the frame
        store.replaceAssets(frameId, await active.getAllFrameAssets(frameId));
        excluded = store
          .assets(frameId, 'selected')
          .map((a) => String(a.id))
          .filter((id) => !keep.has(id));
        for (let i = 0; i < excluded.length; i += 50) {
          const part = excluded.slice(i, i + 50);
          await active.excludeAssets(frameId, part);
          store.setSelected(frameId, part, false);
        }
      }
      const queued = upload.length ? store.enqueue(frameId, upload) : 0;
      store.saveGroupLink(collectionId, frameId, syncMode);
      if (queued) {
        queueChanged();
        worker.kick();
      }
      framesChanged(frameId);
      return { total_group_images: images.length, reselected: reselect.length, queued_uploads: queued, excluded_others: excluded.length };
    },

    async reconcile(frameId) {
      const active = await requireSession();
      const assets = await active.getAllFrameAssets(frameId);
      store.replaceAssets(frameId, assets);
      const bySize = new Map<string, LocalImage>();
      const byName = new Map<string, LocalImage[]>();
      for (const image of store.allImages()) {
        const name = image.filename.toLowerCase();
        bySize.set(`${name}|${image.width}|${image.height}`, image);
        byName.set(name, [...(byName.get(name) ?? []), image]);
      }
      let matched = 0;
      for (const asset of assets) {
        const name = String(asset.original_file_name ?? '').toLowerCase();
        if (!asset.id || !name) continue;
        const sameName = byName.get(name);
        const image = bySize.get(`${name}|${Number(asset.width)}|${Number(asset.height)}`) ?? (sameName?.length === 1 ? sameName[0] : undefined);
        if (!image || !(await isFile(image.path))) continue;
        try {
          store.upsertLedger({
            frameId,
            hash: await blake2bHex({ file: image.path }),
            path: image.path,
            imageId: image.id,
            assetId: String(asset.id),
            state: (asset.selected ?? true) ? 'selected' : 'excluded',
            caption: asset.caption || null
          });
          matched++;
        } catch {
          continue;
        }
      }
      framesChanged(frameId);
      ctx.emit('library-changed', { reason: 'aura' });
      return { remote_total: assets.length, matched };
    },

    async exportForWebUploader(imageIds, folder) {
      return exportImages(await localImages(imageIds), imageIds, folder, exportWith(true), null);
    },

    async exportMailDrafts(imageIds, folder, frameEmail) {
      const recipient = checkRecipient(frameEmail);
      return exportImages(await localImages(imageIds), imageIds, folder, exportWith(true), recipient);
    }
  };

  // every method stays an own property, errors leave as AppError
  const guarded = Object.fromEntries(
    Object.entries(api).map(([name, method]) => [
      name,
      (...args: unknown[]) => {
        try {
          const result = (method as (...a: unknown[]) => unknown)(...args);
          return result instanceof Promise ? result.catch((e) => Promise.reject(toAppError(e))) : result;
        } catch (err) {
          throw toAppError(err);
        }
      }
    ])
  ) as AuraApi['aura'];

  return {
    aura: guarded,

    async imageFile(key) {
      if (!/^[0-9a-f]{32}$/.test(key)) return null;
      const cached = await cachedImage(ctx.dirs.auraThumbs, key);
      if (cached) return cached;
      const source = store.get(`img:${key}`);
      if (!source || !directEnabled()) return null;
      try {
        return await downloadImage(netFetch, ctx.dirs.auraThumbs, key, source);
      } catch {
        ctx.log('warn', 'Aura: Vorschaubild konnte nicht geladen werden.');
        return null;
      }
    },

    async shutdown() {
      stopped = true;
      clearImmediate(startup);
      if (timer) clearTimeout(timer);
      closing.abort();
      await worker.stop();
    }
  };
}
