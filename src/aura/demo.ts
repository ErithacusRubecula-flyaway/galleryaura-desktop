/** In-memory demo client, fed with thumbnails of the local library. No network. */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { AuraApiError, type AuraClient, type Raw, type UploadOptions, type UploadResult } from './client.ts';
import type { PreparedImage } from './image-prep.ts';

export const DEMO_USER = { id: 'demo-user-001', name: 'Alex', email: 'demo@galleryaura.local' };
type Lang = 'de' | 'en';
const TEXTS = {
  de: { guest: 'Familie (Gast)', photo: 'Demo_Foto', sunset: 'Sonnenuntergang am Meer', holiday: 'Sommerurlaub', living: 'Wohnzimmer', desk: 'Schreibtisch', wifi: 'Demo-WLAN', added: 'hat neue Fotos aus GalleryAura hinzugefügt', praise: 'Mega schöne Aufnahme!', uploaded: (f: string) => `hat „${f}“ hochgeladen` },
  en: { guest: 'Family (guest)', photo: 'Demo_photo', sunset: 'Sunset by the sea', holiday: 'Summer holiday', living: 'Living room', desk: 'Desk', wifi: 'Demo Wi-Fi', added: 'added new photos from GalleryAura', praise: 'What a lovely shot!', uploaded: (f: string) => `uploaded “${f}”` }
} satisfies Record<Lang, unknown>;

/** Stands in for a photo as long as the library is empty. */
function drawnPhoto(index: number, portrait: boolean): string {
  const [w, h] = portrait ? [480, 600] : [640, 400];
  const hue = (index * 47 + 20) % 360;
  const hill = (y: number, dy: number) => `M0 ${h * y}Q${w * 0.25} ${h * (y - dy)} ${w * 0.5} ${h * y}T${w} ${h * y}V${h}H0Z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="hsl(${hue},55%,78%)"/><circle cx="${w * (0.2 + (index % 5) * 0.15)}" cy="${h * 0.25}" r="${h * 0.06}" fill="#fff6dc"/><path d="${hill(0.55, 0.2)}" fill="hsl(${hue},35%,58%)"/><path d="${hill(0.72, -0.15)}" fill="hsl(${hue},38%,38%)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const clone = <T>(value: T): T => structuredClone(value);

export class DemoAuraClient implements AuraClient {
  private readonly frames = new Map<string, Raw>();
  private readonly assets = new Map<string, Raw[]>();
  private readonly activities = new Map<string, Raw[]>();
  private readonly delayMs: number;

  private readonly text: (typeof TEXTS)[Lang];

  constructor(db: DatabaseSync, delayMs = 350, lang: Lang = 'de') {
    this.delayMs = delayMs;
    this.text = TEXTS[lang];
    this.seed(db);
  }

  private seed(db: DatabaseSync): void {
    const { text } = this;
    const GUEST = { id: 'demo-user-002', name: text.guest, email: 'family@example.com' };
    let samples: Raw[] = [];
    try {
      samples = db
        .prepare('SELECT id, filename, width, height, mtime FROM images WHERE width > 0 AND height > 0 ORDER BY is_favorite DESC, mtime DESC LIMIT 18')
        .all() as Raw[];
    } catch {
      samples = [];
    }
    const now = new Date().toISOString();
    const living = 'demo-frame-livingroom';
    const desk = 'demo-frame-desk';

    const makeAsset = (index: number, image: Raw | undefined, frameId: string, selected: boolean): Raw => {
      const owner = index % 4 !== 0 ? DEMO_USER : GUEST;
      const thumb = image ? `media://thumb/${image.id}` : drawnPhoto(index, frameId === desk);
      const full = image ? `media://image/${image.id}` : thumb;
      return {
        id: `demo-asset-${frameId}-${String(index).padStart(3, '0')}`,
        user_id: owner.id,
        user: owner,
        original_file_name: image?.filename ?? `${text.photo}_${String(index).padStart(2, '0')}.jpg`,
        width: image?.width ?? (frameId === living ? 1600 : 1200),
        height: image?.height ?? (frameId === living ? 1000 : 1500),
        rotation_cw: 0,
        selected,
        hidden: !selected,
        taken_at: image?.mtime ? new Date(Number(image.mtime) * 1000).toISOString() : now,
        uploaded_at: now,
        last_impression_at: index === 0 ? now : null,
        caption: index === 0 ? text.sunset : index === 2 ? text.holiday : '',
        best_thumb_url: thumb,
        best_preview_url: full,
        is_demo: true,
        local_image_id: image?.id ?? null
      };
    };

    const count = Math.max(10, Math.min(12, samples.length || 10));
    const first = Array.from({ length: count }, (_, i) => makeAsset(i, samples[i], living, i < 9));
    const second = Array.from({ length: 6 }, (_, i) =>
      makeAsset(i, samples.length ? samples[(i + 6) % samples.length] : undefined, desk, i < 5)
    );
    this.assets.set(living, first);
    this.assets.set(desk, second);

    const base = {
      user_id: DEMO_USER.id,
      sense_motion: true,
      gestures_on: true,
      slideshow_auto: true,
      thanks_on: true,
      wifi_network: text.wifi,
      software_version: '4.9.22-demo',
      last_impression_at: now,
      is_demo: true
    };
    this.frames.set(living, {
      ...base,
      id: living,
      name: `${text.living} – Carver Mat 10.1"`,
      orientation: 0, // 0/1 = landscape, 2/3 = portrait
      display_aspect_ratio: '16:10',
      auto_brightness: true,
      brightness: 72,
      min_brightness: 10,
      max_brightness: 95,
      slideshow_interval: 300,
      sort_mode: 'shuffle',
      portrait_pairing_off: false,
      live_photos_on: true,
      letterbox_style: 'blur',
      matting_color: 'white',
      hw_serial: 'AURA-DEMO-101',
      email_address: 'wohnzimmer.demo@example.com',
      scheduled_display_sleep: true,
      scheduled_display_on_at: '07:30',
      scheduled_display_off_at: '23:00',
      contributors: [DEMO_USER, GUEST],
      last_impression: { asset_id: first[0]!.id, asset: first[0] }
    });
    this.frames.set(desk, {
      ...base,
      id: desk,
      name: `${text.desk} – Mason 9"`,
      orientation: 2,
      display_aspect_ratio: '4:5',
      auto_brightness: false,
      brightness: 55,
      min_brightness: 5,
      max_brightness: 85,
      slideshow_interval: 60,
      sort_mode: 'chronological',
      portrait_pairing_off: true,
      live_photos_on: false,
      letterbox_style: 'black',
      matting_color: 'dark',
      hw_serial: 'AURA-DEMO-209',
      email_address: 'schreibtisch.demo@example.com',
      scheduled_display_sleep: false,
      scheduled_display_on_at: '08:00',
      scheduled_display_off_at: '22:30',
      contributors: [DEMO_USER],
      last_impression: { asset_id: second[0]!.id, asset: second[0] }
    });
    this.count(living);
    this.count(desk);
    this.activities.set(living, [
      {
        id: 'demo-act-1',
        type: 'added_photos',
        created_at: now,
        user: DEMO_USER,
        message: text.added,
        comments: [{ id: 'demo-c1', user: GUEST, content: text.praise, created_at: now }]
      }
    ]);
    this.activities.set(desk, []);
  }

  private frame(frameId: string): Raw {
    const frame = this.frames.get(frameId);
    if (!frame) throw new AuraApiError('Demo-Rahmen nicht gefunden', 404);
    return frame;
  }

  private count(frameId: string): void {
    const frame = this.frames.get(frameId);
    if (frame) frame.num_assets = (this.assets.get(frameId) ?? []).filter((a) => a.selected).length;
  }

  private asset(assetId: string): Raw {
    for (const list of this.assets.values()) {
      const found = list.find((a) => a.id === assetId);
      if (found) return found;
    }
    throw new AuraApiError('Demo-Asset nicht gefunden', 404);
  }

  private setSelected(frameId: string, assetIds: string[], selected: boolean): void {
    for (const a of this.assets.get(frameId) ?? []) {
      if (assetIds.includes(a.id)) Object.assign(a, { selected, hidden: !selected });
    }
    this.count(frameId);
  }

  async listFrames() {
    return clone([...this.frames.values()]);
  }
  async getFrame(frameId: string) {
    return clone(this.frame(frameId));
  }
  async updateFrame(frameId: string, patch: Raw) {
    return clone(Object.assign(this.frame(frameId), patch));
  }

  async gotoAsset(frameId: string, assetId: string | null, direction: number) {
    const frame = this.frame(frameId);
    const all = this.assets.get(frameId) ?? [];
    const active = all.filter((a) => a.selected);
    let target = assetId ? all.find((a) => a.id === assetId) : undefined;
    if (target) Object.assign(target, { selected: true, hidden: false });
    else if (active.length) {
      const current = Math.max(0, active.findIndex((a) => a.id === frame.last_impression?.asset_id));
      target = active[(current + (direction >= 0 ? 1 : -1) + active.length) % active.length];
    }
    if (!target) return;
    const now = new Date().toISOString();
    target.last_impression_at = now;
    frame.last_impression = { asset_id: target.id, asset: target };
    frame.last_impression_at = now;
    this.count(frameId);
  }

  async resortFrame(frameId: string, mode: 'shuffle' | 'chronological') {
    this.frame(frameId).sort_mode = mode;
  }
  async replayVideo() {}
  async getAllFrameAssets(frameId: string) {
    return clone(this.assets.get(frameId) ?? []);
  }
  async selectAssets(frameId: string, ids: string[]) {
    this.setSelected(frameId, ids, true);
  }
  async excludeAssets(frameId: string, ids: string[]) {
    this.setSelected(frameId, ids, false);
  }
  async removeAssets(frameId: string, ids: string[]) {
    this.assets.set(frameId, (this.assets.get(frameId) ?? []).filter((a) => !ids.includes(a.id)));
    this.count(frameId);
  }
  async cropAsset(assetId: string, rotationCw: number) {
    this.asset(assetId).rotation_cw = rotationCw;
  }
  async updateTakenAt(assetId: string, takenAt: string, granularity: string) {
    Object.assign(this.asset(assetId), { taken_at: takenAt, taken_at_granularity: granularity });
  }
  async upsertCaption(assetId: string, frameId: string, text: string) {
    const found = (this.assets.get(frameId) ?? []).find((a) => a.id === assetId);
    if (found) found.caption = text;
  }
  async getActivities(frameId: string, limit: number) {
    return clone((this.activities.get(frameId) ?? []).slice(0, limit));
  }
  async createActivityComment(activityId: string, content: string) {
    for (const list of this.activities.values()) {
      const activity = list.find((a) => a.id === activityId);
      if (!activity) continue;
      (activity.comments ??= []).push({
        id: `demo-c-${randomUUID().slice(0, 6)}`,
        user: DEMO_USER,
        content,
        created_at: new Date().toISOString()
      });
      return;
    }
  }

  async uploadPreparedImage(frameId: string, image: PreparedImage, opts: UploadOptions): Promise<UploadResult> {
    this.frame(frameId);
    await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    const id = `demo-up-${randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    const local = opts.localImageId;
    const list = this.assets.get(frameId) ?? [];
    list.unshift({
      id,
      user_id: DEMO_USER.id,
      user: DEMO_USER,
      original_file_name: image.originalFilename,
      width: image.width,
      height: image.height,
      rotation_cw: 0,
      selected: true,
      hidden: false,
      taken_at: image.takenAt,
      uploaded_at: now,
      caption: opts.caption?.trim() ?? '',
      best_thumb_url: local ? `media://thumb/${local}` : '',
      best_preview_url: local ? `media://image/${local}` : '',
      local_image_id: local ?? null,
      is_demo: true
    });
    this.assets.set(frameId, list);
    this.count(frameId);
    (this.activities.get(frameId) ?? []).unshift({
      id: `demo-act-${randomUUID().slice(0, 6)}`,
      type: 'added_photos',
      created_at: now,
      user: DEMO_USER,
      message: this.text.uploaded(image.originalFilename),
      comments: []
    });
    if (opts.beam) await this.gotoAsset(frameId, id, 0);
    return { asset_id: id, local_identifier: `galleryaura-demo-${image.hash.slice(0, 16)}` };
  }
}
