/** Real client of the unofficial frame service (api.pushd.com/v5 + AWS Cognito/S3). */
import { createHash, randomUUID } from 'node:crypto';
import { sigv4Authorization } from './sigv4.ts';
import type { PreparedImage } from './image-prep.ts';

/** External JSON whose shape varies by frame model. */
export type Raw = Record<string, any>;

export const API_BASE = 'https://api.pushd.com';
const APP_VERSION = '4.7.4570';
const USER_AGENT = `Aura/${APP_VERSION} (Android 34; Client)`;
const COGNITO_POOL = 'us-east-1:b92826c0-8274-43db-abff-136977c13598';
const COGNITO_URL = 'https://cognito-identity.us-east-1.amazonaws.com/';
const S3_HOST = 's3.amazonaws.com';
const S3_BUCKET = 'images.senseapp.co';
const ALL_USERS_READ = 'uri="http://acs.amazonaws.com/groups/global/AllUsers"';

export class AuraApiError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'AuraApiError';
    this.status = status;
  }
}

export interface UploadResult {
  asset_id: string;
  local_identifier: string;
}

export interface UploadOptions {
  caption?: string | null;
  beam?: boolean;
  localImageId?: number | null;
}

export interface AuraClient {
  listFrames(): Promise<Raw[]>;
  getFrame(frameId: string): Promise<Raw>;
  updateFrame(frameId: string, patch: Raw): Promise<Raw>;
  gotoAsset(frameId: string, assetId: string | null, direction: number): Promise<void>;
  resortFrame(frameId: string, mode: 'shuffle' | 'chronological'): Promise<void>;
  replayVideo(frameId: string, withSound: boolean): Promise<void>;
  getAllFrameAssets(frameId: string): Promise<Raw[]>;
  selectAssets(frameId: string, assetIds: string[]): Promise<void>;
  excludeAssets(frameId: string, assetIds: string[]): Promise<void>;
  removeAssets(frameId: string, assetIds: string[]): Promise<void>;
  cropAsset(assetId: string, rotationCw: number): Promise<void>;
  updateTakenAt(assetId: string, takenAt: string, granularity: string): Promise<void>;
  upsertCaption(assetId: string, frameId: string, text: string): Promise<void>;
  getActivities(frameId: string, limit: number): Promise<Raw[]>;
  createActivityComment(activityId: string, content: string): Promise<void>;
  uploadPreparedImage(frameId: string, image: PreparedImage, opts: UploadOptions): Promise<UploadResult>;
}

export interface ClientDeps {
  /** Guarded fetch: rejects while the direct connection is off. */
  fetch: typeof fetch;
  sleep(ms: number): Promise<void>;
  identity(): { device_identifier: string; client_device_id: string; identifier_for_vendor: string };
  credentials(): Promise<{ token: string; userId: string } | null>;
  onExpired(): void;
  warn(message: string): void;
}

function normalizeAsset(asset: Raw, setting: Raw | undefined): Raw {
  const out: Raw = { ...asset };
  if (setting) {
    if ('selected' in setting) out.selected = Boolean(setting.selected);
    if ('hidden' in setting) out.hidden = Boolean(setting.hidden);
    if (setting.last_impression_at) out.last_impression_at = setting.last_impression_at;
    if (setting.added_by_id) out.added_by_id = setting.added_by_id;
  }
  out.selected ??= true;
  out.hidden ??= !out.selected;
  let caption = out.caption ? String(out.caption) : '';
  if (!caption && Array.isArray(out.attachments)) {
    caption = String(out.attachments.find((a: Raw) => a?.text)?.text ?? '');
  }
  out.caption = caption;
  const thumb = out.thumbnail_url || out.minibar_url || out.landscape_url || out.portrait_url || out.widget_url || '';
  out.best_thumb_url = thumb;
  out.best_preview_url = out.landscape_16_10_url || out.landscape_url || out.portrait_url || thumb;
  return out;
}

const seg = encodeURIComponent;

export class RealAuraClient implements AuraClient {
  private readonly deps: ClientDeps;
  private cognito: { accessKey: string; secretKey: string; token: string; expiresAt: number } | null = null;

  constructor(deps: ClientDeps) {
    this.deps = deps;
  }

  private async request(
    method: string,
    path: string,
    opts: { params?: Record<string, string | number>; body?: unknown; auth?: boolean; retries?: number } = {}
  ): Promise<Raw> {
    const { params, body, auth = true, retries = 2 } = opts;
    const url = new URL(API_BASE + path);
    for (const [k, v] of Object.entries(params ?? {})) if (v !== '') url.searchParams.set(k, String(v));
    const identity = this.deps.identity();
    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
      'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Device-Identifier': identity.device_identifier,
      'X-Client-Device-Id': identity.client_device_id,
      'X-Request-Id': randomUUID()
    };
    if (auth) {
      const creds = await this.deps.credentials();
      if (!creds) throw new AuraApiError('Nicht bei Aura angemeldet.', 401);
      headers['X-Token-Auth'] = creds.token;
      headers['X-User-Id'] = creds.userId;
    }

    for (let attempt = 0; ; attempt++) {
      let response: Response;
      let text: string;
      try {
        response = await this.deps.fetch(url.href, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(30_000)
        });
        text = (await response.text()).trim();
      } catch (err) {
        if ((err as { code?: string }).code === 'aura_disabled') throw err;
        if (attempt < retries) {
          await this.deps.sleep(800 * 2 ** attempt);
          continue;
        }
        throw new AuraApiError('Verbindung zu Aura fehlgeschlagen.');
      }

      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        parsed = null;
      }
      const data = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Raw) : null;

      if (response.ok) {
        if (parsed === null) throw new AuraApiError('Aura lieferte eine unlesbare Antwort.', 502);
        if (data?.error) throw new AuraApiError(String(data.message ?? data.error), response.status);
        return data ?? { data: parsed };
      }
      if (response.status === 401) {
        // A failed login must not mark an existing session as expired.
        if (auth) this.deps.onExpired();
        throw new AuraApiError('Aura-Sitzung abgelaufen oder ungültige Zugangsdaten. Bitte erneut anmelden.', 401);
      }
      if ([429, 500, 502, 503, 504].includes(response.status) && attempt < retries) {
        this.deps.warn(`Aura HTTP ${response.status}, neuer Versuch`);
        await this.deps.sleep(800 * 2 ** attempt + 100 + Math.random() * 300);
        continue;
      }
      const message = data?.message ?? data?.result?.message ?? data?.error ?? `Aura API HTTP ${response.status}`;
      throw new AuraApiError(String(message).slice(0, 200), response.status);
    }
  }

  async login(email: string, password: string): Promise<{ token: string; userId: string; email: string; name: string }> {
    const identity = this.deps.identity();
    const data = await this.request('POST', '/v5/login.json', {
      body: {
        user: { email, password },
        locale: 'de-DE',
        app_identifier: 'com.pushd.client',
        identifier_for_vendor: identity.identifier_for_vendor,
        client_device_id: identity.client_device_id
      },
      auth: false,
      retries: 1
    });
    const user: Raw = data.result?.current_user ?? data.user ?? {};
    if (!user.auth_token || !user.id) throw new AuraApiError('Anmeldung fehlgeschlagen: E-Mail oder Passwort prüfen.', 401);
    const mail = String(user.email || email);
    return { token: String(user.auth_token), userId: String(user.id), email: mail, name: String(user.name || mail) };
  }

  async logout(): Promise<void> {
    await this.request('DELETE', '/v5/logout.json', { retries: 0 });
  }

  async listFrames(): Promise<Raw[]> {
    return (await this.request('GET', '/v5/frames.json')).frames ?? [];
  }

  async getFrame(frameId: string): Promise<Raw> {
    const data = await this.request('GET', `/v5/frames/${seg(frameId)}.json`);
    const frame: Raw = data.frame ?? data;
    if ('total_asset_count' in data) frame.total_asset_count = data.total_asset_count;
    return frame;
  }

  async updateFrame(frameId: string, patch: Raw): Promise<Raw> {
    const data = await this.request('PUT', `/v5/frames/${seg(frameId)}.json`, { body: { frame: patch } });
    return data.frame ?? data;
  }

  async gotoAsset(frameId: string, assetId: string | null, direction: number): Promise<void> {
    await this.request('POST', `/v5/frames/${seg(frameId)}/goto.json`, {
      body: {
        frame_id: frameId,
        goto_time: new Date().toISOString(),
        swipe_direction: direction,
        impression_id: randomUUID(),
        command_id: randomUUID(),
        select_asset: true,
        ...(assetId ? { asset_id: assetId } : {})
      }
    });
  }

  async resortFrame(frameId: string, mode: 'shuffle' | 'chronological'): Promise<void> {
    await this.request('POST', `/v5/frames/${seg(frameId)}/resort.json`, { body: { mode } });
  }

  async replayVideo(frameId: string, withSound: boolean): Promise<void> {
    await this.request('POST', `/v5/frames/${seg(frameId)}/replay_video.json`, {
      body: { command_id: randomUUID(), with_sound: withSound }
    });
  }

  async getAllFrameAssets(frameId: string): Promise<Raw[]> {
    const all: Raw[] = [];
    const seen = new Set<string>();
    let cursor = '';
    for (let page = 0; page < 12; page++) {
      const data = await this.request('GET', `/v5/frames/${seg(frameId)}/assets.json`, {
        params: { limit: 500, side_load_users: 'true', filter: 'all', cursor }
      });
      const settings = new Map<string, Raw>((data.asset_settings ?? []).map((s: Raw) => [String(s?.asset_id), s]));
      const users = new Map<string, Raw>((data.users ?? []).map((u: Raw) => [String(u?.id), u]));
      for (const asset of (data.assets ?? []) as Raw[]) {
        const id = String(asset?.id ?? '');
        if (!id || seen.has(id)) continue;
        seen.add(id);
        const item = normalizeAsset(asset, settings.get(id));
        if (!item.user && users.has(String(item.user_id))) item.user = users.get(String(item.user_id));
        all.push(item);
      }
      cursor = data.next_page_cursor ?? '';
      if (!cursor) break;
      await this.deps.sleep(250);
    }
    return all;
  }

  private async assetAction(frameId: string, action: string, assetIds: string[], withUser: boolean): Promise<void> {
    const userId = withUser ? (await this.deps.credentials())?.userId : undefined;
    await this.request('POST', `/v5/frames/${seg(frameId)}/${action}`, {
      body: { assets: assetIds.map((id) => (userId ? { asset_id: id, user_id: userId } : { asset_id: id })) }
    });
  }

  selectAssets(frameId: string, assetIds: string[]): Promise<void> {
    return this.assetAction(frameId, 'select_asset', assetIds, true);
  }

  excludeAssets(frameId: string, assetIds: string[]): Promise<void> {
    return this.assetAction(frameId, 'exclude_asset', assetIds, false);
  }

  removeAssets(frameId: string, assetIds: string[]): Promise<void> {
    return this.assetAction(frameId, 'remove_asset', assetIds, true);
  }

  async cropAsset(assetId: string, rotationCw: number): Promise<void> {
    const userId = (await this.deps.credentials())?.userId;
    await this.request('POST', '/v5/assets/crop.json', { body: { id: assetId, user_id: userId, rotation_cw: rotationCw } });
  }

  async updateTakenAt(assetId: string, takenAt: string, granularity: string): Promise<void> {
    await this.request('POST', '/v5/assets/update_taken_at_date.json', {
      body: { id: assetId, taken_at: takenAt, taken_at_granularity: granularity }
    });
  }

  async upsertCaption(assetId: string, frameId: string, text: string): Promise<void> {
    await this.request('POST', '/v5/attachments/batch_upsert.json', {
      body: { asset_id: assetId, frame_ids: [frameId], type: 'caption', text, legacy_all_frame_notify: false }
    });
  }

  async getActivities(frameId: string, limit: number): Promise<Raw[]> {
    return (await this.request('GET', `/v5/frames/${seg(frameId)}/activities.json`, { params: { limit } })).activities ?? [];
  }

  async createActivityComment(activityId: string, content: string): Promise<void> {
    await this.request('POST', `/v5/activities/${seg(activityId)}/create_comment.json`, { body: { content } });
  }

  // ---- AWS Cognito + S3 ----

  private async cognitoCall(target: string, payload: unknown): Promise<Raw> {
    let response: Response;
    try {
      response = await this.deps.fetch(COGNITO_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityService.${target}` },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000)
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'aura_disabled') throw err;
      throw new AuraApiError('AWS Cognito nicht erreichbar.');
    }
    // Cognito errors are not a frame-service login problem, so never report them as 401.
    if (!response.ok) throw new AuraApiError(`AWS Cognito ${target} fehlgeschlagen (HTTP ${response.status})`, 502);
    return (await response.json()) as Raw;
  }

  private async awsCredentials(): Promise<{ accessKey: string; secretKey: string; token: string }> {
    if (this.cognito && Date.now() < this.cognito.expiresAt - 300_000) return this.cognito;
    const { IdentityId } = await this.cognitoCall('GetId', { IdentityPoolId: COGNITO_POOL });
    const { Credentials: c } = await this.cognitoCall('GetCredentialsForIdentity', { IdentityId });
    this.cognito = {
      accessKey: c.AccessKeyId,
      secretKey: c.SecretKey,
      token: c.SessionToken,
      expiresAt: c.Expiration ? Number(c.Expiration) * 1000 : Date.now() + 3_000_000
    };
    return this.cognito;
  }

  private async putS3(key: string, jpeg: Buffer, md5: string): Promise<void> {
    const creds = await this.awsCredentials();
    const amzDate = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '');
    const payloadHash = createHash('sha256').update(jpeg).digest('hex');
    const path = `/${S3_BUCKET}/${key}`;
    const headers: Record<string, string> = {
      'content-md5': md5,
      'content-type': 'image/jpeg',
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      'x-amz-grant-read': ALL_USERS_READ,
      'x-amz-security-token': creds.token
    };
    // `host` is signed but set by fetch itself from the URL.
    const authorization = sigv4Authorization('PUT', path, { ...headers, host: S3_HOST }, payloadHash, { ...creds, amzDate });
    let response: Response;
    try {
      response = await this.deps.fetch(`https://${S3_HOST}${path}`, {
        method: 'PUT',
        headers: { ...headers, authorization },
        body: new Uint8Array(jpeg),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000)
      });
    } catch (err) {
      if ((err as { code?: string }).code === 'aura_disabled') throw err;
      throw new AuraApiError('S3 Netzwerkfehler.');
    }
    if (!response.ok) throw new AuraApiError(`S3 Upload fehlgeschlagen (HTTP ${response.status})`, 502);
  }

  async uploadPreparedImage(frameId: string, image: PreparedImage, opts: UploadOptions): Promise<UploadResult> {
    const key = `${randomUUID()}.jpg`;
    await this.putS3(key, image.jpeg, image.md5);
    const localId = `galleryaura-${image.hash.slice(0, 24)}-${randomUUID().slice(0, 8)}`;
    const batch = await this.request('PUT', '/v5/assets/batch_update.json', {
      body: {
        assets: [
          {
            local_identifier: localId,
            file_name: key,
            md5_hash: image.md5,
            original_file_name: image.originalFilename,
            width: image.width,
            height: image.height,
            taken_at: image.takenAt,
            modified_at: image.modifiedAt,
            selected: true,
            favorite: false,
            orientation: 1,
            region_of_interest: null,
            upload_priority: 0,
            is_b2: false,
            is_video_b2: false
          }
        ]
      }
    });
    const successes: Raw[] = batch.successes ?? [];
    const assetId = (successes.find((s) => s.local_identifier === localId) ?? successes[0])?.id;
    if (!assetId) throw new AuraApiError('Aura hat nach dem S3-Upload keine Asset-ID zurückgegeben.', 502);
    const id = String(assetId);
    await this.selectAssets(frameId, [id]);
    if (opts.caption?.trim()) {
      await this.upsertCaption(id, frameId, opts.caption.trim()).catch(() => this.deps.warn('Unterschrift nicht gesetzt'));
    }
    if (opts.beam) await this.gotoAsset(frameId, id, 0).catch(() => this.deps.warn('Sofort-Anzeige fehlgeschlagen'));
    return { asset_id: id, local_identifier: localId };
  }
}
