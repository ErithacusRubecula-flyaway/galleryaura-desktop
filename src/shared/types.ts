/**
 * Data records shared by the core, the frame integration, the phone server and the UI.
 * Record fields stay snake_case because they mirror the SQLite columns and the backup format.
 */

// ---- Library ----

export interface Root {
  id: number;
  path: string;
  label: string;
  added_at: number;
  last_scanned_at: number | null;
  image_count: number;
}

export interface FrameBadge {
  frame_id: string;
  frame_name: string;
  state: 'selected' | 'excluded';
  asset_id: string | null;
}

export interface ImageItem {
  id: number;
  root_id: number;
  path: string;
  folder_path: string;
  filename: string;
  ext: string;
  size_bytes: number;
  mtime: number;
  ctime: number;
  width: number;
  height: number;
  thumb_hash: string;
  is_favorite: 0 | 1;
  last_viewed_at: number | null;
  collection_ids: number[];
  aura_frames: FrameBadge[];
}

export type LibraryView = 'all' | 'favorites' | 'recent' | 'folder' | 'collection' | 'unsorted';
export type SortBy = 'name' | 'mtime' | 'ctime' | 'size' | 'recent' | 'random';
export type SortOrder = 'asc' | 'desc';
export type Orientation = 'landscape' | 'portrait' | 'square' | 'gif';

export interface ImageQuery {
  view?: LibraryView;
  folder?: string | null;
  collection_id?: number | null;
  /** Include subfolders of `folder`. Default true. */
  recursive?: boolean;
  q?: string | null;
  orientation?: Orientation | null;
  aura_filter?: 'on_aura' | 'not_on_aura' | null;
  /** Minimum length of the longer edge in pixels, e.g. 1920 or 3840. */
  min_edge?: number | null;
  sort_by?: SortBy;
  sort_order?: SortOrder;
  seed?: number | null;
  offset?: number;
  /** 1..2000, default 200. */
  limit?: number;
}

export interface ImagePage {
  total: number;
  offset: number;
  limit: number;
  items: ImageItem[];
}

export interface FolderNode {
  name: string;
  path: string;
  root_id: number;
  direct_count: number;
  total_count: number;
  children: FolderNode[];
}

export interface LibraryStats {
  total_images: number;
  total_favorites: number;
  total_recent: number;
  total_roots: number;
  total_collections: number;
  total_unsorted: number;
}

export interface ScanStatus {
  running: boolean;
  phase: 'idle' | 'scanning' | 'thumbnails' | 'done' | 'cancelled' | 'error';
  /** Scan requests waiting behind the running one. */
  queued: number;
  roots_total: number;
  roots_done: number;
  files_scanned: number;
  files_added: number;
  files_updated: number;
  files_removed: number;
  thumbs_total: number;
  thumbs_done: number;
  current_folder: string;
  error: string | null;
  started_at: number | null;
  finished_at: number | null;
}

// ---- Groups ----

export type PlayMode = 'shuffle' | 'sorted';

export interface Collection {
  id: number;
  name: string;
  color: string;
  /** '1'..'9' or '0' */
  hotkey: string | null;
  folders: string[];
  include_subfolders: boolean;
  interval_seconds: number;
  mode: PlayMode;
  sort_by: 'name' | 'mtime' | 'ctime' | 'size';
  sort_order: SortOrder;
  pip_x: number | null;
  pip_y: number | null;
  pip_width: number | null;
  pip_height: number | null;
  created_at: number;
  updated_at: number;
  image_count: number;
}

export interface CollectionInput {
  name: string;
  color?: string;
  hotkey?: string | null;
  folders?: string[];
  include_subfolders?: boolean;
  interval_seconds?: number;
  mode?: PlayMode;
  sort_by?: Collection['sort_by'];
  sort_order?: SortOrder;
}

export interface AssignResult {
  collection_id: number;
  collection_name: string;
  added: number;
  removed: number;
  action: 'add' | 'remove' | 'noop';
}

// ---- File operations ----

export type ConflictResolution = 'move' | 'replace' | 'skip' | 'trash_source' | 'rename';
export type ConflictDefault = Exclude<ConflictResolution, 'move'>;

export interface ConflictDefaults {
  /** Byte-identical file at the target. */
  exact: ConflictDefault;
  /** Same name, different content. */
  diff: ConflictDefault;
}

export interface DiskFile {
  id: number | null;
  path: string;
  filename: string;
  size_bytes: number;
  width: number;
  height: number;
  mtime: number;
}

export interface MoveConflict {
  image_id: number;
  is_exact_duplicate: boolean;
  same_size: boolean;
  source: DiskFile;
  target: DiskFile;
}

export interface MovePreflight {
  target_folder: string;
  ready: { image_id: number; filename: string; src_path: string; dst_path: string }[];
  conflicts: MoveConflict[];
  same_folder: number;
  /** Files that are no longer on the disk. */
  missing: number;
}

export interface MoveAction {
  image_id: number;
  resolution: ConflictResolution;
}

export interface MoveResult {
  batch_id: string;
  moved: number;
  replaced: number;
  trashed: number;
  skipped: number;
  errors: string[];
}

export interface UndoResult {
  undone: number;
  batch_id: string | null;
  errors: string[];
}

// ---- Extensions ----

export interface ExtensionInfo {
  file: string;
  name: string;
  /** Why the file cannot be used, or null. */
  error: string | null;
}

// ---- Duplicates ----

export interface DuplicateGroup {
  kind: 'exact' | 'similar';
  /** Best candidate to keep first (largest resolution, then largest file). */
  items: ImageItem[];
}

export interface DuplicateStatus {
  running: boolean;
  done: number;
  total: number;
  finished_at: number | null;
  error: string | null;
  groups: DuplicateGroup[];
}

// ---- Session, settings, backup ----

export interface SessionTab {
  title: string;
  view: LibraryView | 'home' | 'aura' | 'duplicates';
  folder?: string | null;
  collection_id?: number | null;
  frame_id?: string | null;
  q?: string;
  orientation?: Orientation | null;
  aura_filter?: 'on_aura' | 'not_on_aura' | null;
  min_edge?: number | null;
  sort_by?: SortBy;
  sort_order?: SortOrder;
  recursive?: boolean;
  scroll?: number;
  /** How many photos were loaded, so that `scroll` can be reached again. */
  loaded?: number;
}

export interface PipConfig {
  window_id?: string;
  title: string;
  collection_id?: number | null;
  /** Used when no collection is given. */
  query?: ImageQuery;
  /** Explicit selection, wins over query. */
  image_ids?: number[];
  interval_seconds: number;
  mode: PlayMode;
  sort_by?: Collection['sort_by'];
  sort_order?: SortOrder;
  x?: number | null;
  y?: number | null;
  width?: number | null;
  height?: number | null;
}

export interface Session {
  tabs: SessionTab[];
  active_index: number;
  saved_pips: PipConfig[];
}

export interface BackupPayload {
  schema_version: 2;
  exported_at: string;
  collections: (Omit<CollectionInput, 'name'> & { name: string })[];
  collection_images: Record<string, string[]>;
  favorites: string[];
}

export interface BackupFile {
  filename: string;
  path: string;
  size_bytes: number;
  mtime: number;
}

export interface BackupImportSummary {
  collections: number;
  links: number;
  favorites: number;
}

/** Digits 1..9 mapped to a physical target folder (Alt+1..9). */
export type QuickTargets = Partial<Record<'1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9', string>>;

// ---- Digital photo frames (Aura) ----

export interface AuraFrame {
  id: string;
  name: string;
  /** Raw frame object as delivered by the service; fields vary by model. */
  [key: string]: unknown;
}

export interface AuraAsset {
  id: string;
  selected: boolean;
  caption: string | null;
  original_file_name: string | null;
  taken_at: string | null;
  width: number;
  height: number;
  rotation_cw: number;
  /** Already rewritten to a media:// URL the UI may load. */
  thumb_url: string | null;
  full_url: string | null;
  local_path?: string | null;
  local_image_id?: number | null;
  [key: string]: unknown;
}

export interface UploadProfile {
  label: string;
  max_edge: number;
  quality: number;
  [key: string]: unknown;
}

export interface AuraPreferences {
  default_frame_id: string | null;
  upload_profile: string;
  duplicate_policy: string;
}

export interface QueueSummary {
  paused: boolean;
  running: boolean;
  pending: number;
  uploading: number;
  done: number;
  failed: number;
  canceled: number;
  [key: string]: unknown;
}

export interface QueueJob {
  id: number;
  frame_id: string;
  local_image_id: number | null;
  local_path: string;
  status: string;
  error: string | null;
  [key: string]: unknown;
}

export interface GroupLink {
  collection_id: number;
  frame_id: string;
  sync_mode: 'additive' | 'exclusive_scene';
  [key: string]: unknown;
}

export interface AuraStatus {
  /** The unofficial direct connection is off until the user accepts the notice. */
  direct_enabled: boolean;
  authenticated: boolean;
  mock_mode: boolean;
  session_expired: boolean;
  email: string;
  user_name: string;
  user_id: string;
  preferences: AuraPreferences;
  upload_profiles: Record<string, UploadProfile>;
  queue: QueueSummary;
  group_links: GroupLink[];
}

export interface FrameSettingsPatch {
  name?: string;
  /** 15..86400 seconds */
  slideshow_interval?: number;
  slideshow_auto?: boolean;
  sort_mode?: string;
  auto_brightness?: boolean;
  /** 0..100 */
  brightness?: number;
  min_brightness?: number;
  max_brightness?: number;
  sense_motion?: boolean;
  gestures_on?: boolean;
  scheduled_display_sleep?: boolean;
  scheduled_display_on_at?: string;
  scheduled_display_off_at?: string;
  portrait_pairing_off?: boolean;
  live_photos_on?: boolean;
  thanks_on?: boolean;
  letterbox_style?: string;
  matting_color?: string;
}

/** Relative crop, all values 0..1. */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface UploadRequest {
  frame_id: string;
  image_ids: number[];
  caption?: string | null;
  crop?: CropRect | null;
  rotation_cw?: number;
  beam_immediately?: boolean;
  force_reupload?: boolean;
}

export interface UploadPreflight {
  frame_id: string;
  frame_name: string;
  frame_orientation: 'portrait' | 'landscape';
  portrait_pairing_off: boolean;
  total: number;
  new_count: number;
  already_selected: number;
  already_excluded: number;
  orientation_mismatch: number;
}

export interface FrameExportResult {
  folder: string;
  written: number;
  errors: string[];
}

// ---- Phone access ----

export interface MobileDevice {
  session_id: string;
  label: string;
  ip: string;
  created_at: number;
  last_seen_at: number;
  request_count: number;
}

export interface MobileStatus {
  running: boolean;
  lan_ip: string | null;
  port: number;
  url: string | null;
  /** One-time pairing link shown as QR code. */
  auth_url: string | null;
  qr_svg: string | null;
  auto_start: boolean;
  show_qr_on_start: boolean;
  devices: MobileDevice[];
  token_version: number;
  error: string | null;
}
