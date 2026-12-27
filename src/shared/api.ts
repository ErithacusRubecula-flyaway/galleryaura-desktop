/**
 * The contract between UI and main process. Every method is reachable over ONE IPC channel
 * as `section.method`; there is no local HTTP server, so web pages cannot reach it.
 * The implementations may be sync or async, callers always await.
 */
import type * as T from './types.ts';

type M<A extends unknown[], R> = (...args: A) => R | Promise<R>;

export interface CoreApi {
  library: {
    stats: M<[], T.LibraryStats>;
    roots: M<[], T.Root[]>;
    /** Accepts a file too (uses its folder). Queues a scan unless autoScan is false. */
    addRoot: M<[path: string, opts?: { label?: string; autoScan?: boolean }], T.Root>;
    removeRoot: M<[rootId: number], void>;
    tree: M<[], T.FolderNode[]>;
    images: M<[query: T.ImageQuery], T.ImagePage>;
    /** Every id of a query in order, for select-all, lightbox and slideshows. */
    imageIds: M<[query: T.ImageQuery], number[]>;
    image: M<[imageId: number], T.ImageItem>;
    imagesByIds: M<[imageIds: number[]], T.ImageItem[]>;
    setFavorite: M<[imageIds: number[], favorite: boolean], { updated: number }>;
    markViewed: M<[imageId: number], void>;
    removeFromLibrary: M<[imageIds: number[]], { removed: number }>;
  };
  scan: {
    start: M<[rootIds?: number[]], T.ScanStatus>;
    startFolder: M<[folder: string, recursive?: boolean], T.ScanStatus>;
    stop: M<[], T.ScanStatus>;
    status: M<[], T.ScanStatus>;
  };
  groups: {
    list: M<[], T.Collection[]>;
    create: M<[input: T.CollectionInput], T.Collection>;
    /** Only given keys change; `hotkey: null` clears it. */
    update: M<[id: number, patch: Partial<T.CollectionInput>], T.Collection>;
    remove: M<[id: number], void>;
    assign: M<[id: number, imageIds: number[], mode: 'add' | 'remove' | 'toggle'], T.AssignResult>;
    addFolder: M<[id: number, folder: string], T.Collection>;
    removeFolder: M<[id: number, folder: string], T.Collection>;
    /** Remembers the slideshow window of a group. Minimum 220x150, no events. */
    setPipBounds: M<[id: number, bounds: { x: number; y: number; width: number; height: number }], void>;
    /** Copies or moves all images of a group into a real folder. */
    exportTo: M<[id: number, folder: string, mode: 'copy' | 'move'], { done: number; errors: string[] }>;
  };
  files: {
    preflightMove: M<[imageIds: number[], targetFolder: string], T.MovePreflight>;
    executeMove: M<[actions: T.MoveAction[], targetFolder: string], T.MoveResult>;
    trash: M<[imageIds: number[]], { trashed: number; errors: string[] }>;
    rename: M<[imageId: number, newFilename: string], { id: number; path: string; filename: string }>;
    undo: M<[], T.UndoResult>;
    createFolder: M<[parent: string, name: string], { path: string; name: string }>;
    renameFolder: M<[folder: string, newName: string], { old_path: string; new_path: string }>;
    /** `onlyIfEmpty` refuses as soon as anything lies inside, even in a subfolder. */
    trashFolder: M<[folder: string, onlyIfEmpty?: boolean], { images_removed: number }>;
    emptyFolders: M<[], string[]>;
  };
  duplicates: {
    start: M<[opts: { similar: boolean }], T.DuplicateStatus>;
    stop: M<[], T.DuplicateStatus>;
    status: M<[], T.DuplicateStatus>;
  };
  settings: {
    safeMode: M<[], boolean>;
    setSafeMode: M<[enabled: boolean], boolean>;
    conflictDefaults: M<[], T.ConflictDefaults>;
    setConflictDefaults: M<[patch: Partial<T.ConflictDefaults>], T.ConflictDefaults>;
    quickTargets: M<[], T.QuickTargets>;
    setQuickTarget: M<[digit: keyof T.QuickTargets, folder: string | null], T.QuickTargets>;
    /** Free UI preferences (thumbnail size, language, theme ...), stored under `ui.<key>`. */
    getUi: M<[], Record<string, unknown>>;
    setUi: M<[key: string, value: unknown], void>;
    session: M<[], T.Session>;
    saveTabs: M<[tabs: T.SessionTab[], activeIndex: number], void>;
    savePips: M<[pips: T.PipConfig[]], void>;
  };
  backup: {
    save: M<[], { path: string }>;
    list: M<[], T.BackupFile[]>;
    importPayload: M<[payload: unknown], T.BackupImportSummary>;
    /** Takes over a gallery_index.db of the Python version (2.x). The old file is only read. */
    importLegacyDb: M<[dbPath: string], { roots: number; images: number; collections: number; favorites: number }>;
  };
}

export interface AuraApi {
  aura: {
    status: M<[], T.AuraStatus>;
    /** Turns the unofficial direct connection on or off. Off also pauses the queue. */
    setDirectEnabled: M<[enabled: boolean], T.AuraStatus>;
    login: M<[email: string, password: string], T.AuraStatus>;
    enableDemo: M<[], T.AuraStatus>;
    logout: M<[], T.AuraStatus>;
    setPreferences: M<[patch: Partial<T.AuraPreferences>], T.AuraPreferences>;

    frames: M<[refresh?: boolean], { frames: T.AuraFrame[]; warning?: string }>;
    frame: M<[frameId: string, refresh?: boolean], T.AuraFrame>;
    updateFrame: M<[frameId: string, patch: T.FrameSettingsPatch], T.AuraFrame>;
    /** direction -1 previous, 1 next, 0 show `assetId`. */
    goto: M<[frameId: string, opts: { assetId?: string | null; direction?: -1 | 0 | 1 }], T.AuraFrame>;
    resort: M<[frameId: string, mode: 'shuffle' | 'chronological'], T.AuraFrame>;
    replay: M<[frameId: string, withSound?: boolean], void>;

    assets: M<
      [
        frameId: string,
        opts?: {
          filter?: 'selected' | 'excluded' | 'all';
          refresh?: boolean;
          q?: string;
          user_id?: string;
          orientation?: 'landscape' | 'portrait' | 'square';
        }
      ],
      { items: T.AuraAsset[]; counts: { selected: number; excluded: number; all: number } }
    >;
    showAssets: M<[frameId: string, assetIds: string[]], void>;
    hideAssets: M<[frameId: string, assetIds: string[]], void>;
    /** Blocked in safe mode. Local files are never touched. */
    removeAssets: M<[frameId: string, assetIds: string[]], void>;
    recallImages: M<[frameId: string, imageIds: number[]], { removed_image_ids: number[] }>;
    rotateAsset: M<[frameId: string, assetId: string, rotationCw: number], void>;
    setTakenAt: M<[frameId: string, assetId: string, takenAt: string, granularity?: string], void>;
    setCaption: M<[frameId: string, assetId: string, text: string], void>;

    activities: M<[frameId: string, limit?: number], Record<string, unknown>[]>;
    comment: M<[activityId: string, text: string], void>;

    preflight: M<[frameId: string, imageIds: number[]], T.UploadPreflight>;
    upload: M<[request: T.UploadRequest], { beamed_directly: boolean; queued: number; queue: T.QueueSummary }>;
    queue: M<[limit?: number], T.QueueSummary & { jobs: T.QueueJob[] }>;
    pauseQueue: M<[], T.QueueSummary>;
    resumeQueue: M<[], T.QueueSummary>;
    retryFailed: M<[], T.QueueSummary>;
    cancelUploads: M<[jobId?: number], T.QueueSummary>;
    clearFinished: M<[], T.QueueSummary>;

    syncGroup: M<
      [collectionId: number, frameId: string, mode: 'additive' | 'exclusive_scene'],
      { total_group_images: number; reselected: number; queued_uploads: number; excluded_others: number }
    >;
    reconcile: M<[frameId: string], { remote_total: number; matched: number }>;

    /** Official ways, usable without the direct connection. */
    exportForWebUploader: M<[imageIds: number[], folder: string], T.FrameExportResult>;
    /** One .eml draft per photo (frames accept one photo per mail). Nothing is sent. */
    exportMailDrafts: M<[imageIds: number[], folder: string, frameEmail: string], T.FrameExportResult>;
  };
}

export interface MobileApi {
  mobile: {
    status: M<[], T.MobileStatus>;
    start: M<[], T.MobileStatus>;
    stop: M<[], T.MobileStatus>;
    setOptions: M<[opts: { auto_start?: boolean; show_qr_on_start?: boolean }], T.MobileStatus>;
    revoke: M<[sessionId: string], T.MobileStatus>;
    revokeAll: M<[], T.MobileStatus>;
    rotateToken: M<[], T.MobileStatus>;
  };
}

/** Needs Electron, implemented in src/main. */
export interface DesktopApi {
  desktop: {
    pickFolder: M<[title?: string], string | null>;
    pickFile: M<[kind: 'backup' | 'legacy-db'], string | null>;
    readBackupFile: M<[path: string], unknown>;
    openBackupFolder: M<[], void>;
    reveal: M<[imageId: number], void>;
    revealFolder: M<[folder: string], void>;
    openPath: M<[folder: string], void>;
    copyFiles: M<[imageIds: number[]], { count: number }>;
    openExternal: M<[url: string], void>;
    toggleFullscreen: M<[], boolean>;
    exitFullscreen: M<[], boolean>;
    openPip: M<[config: T.PipConfig], { window_id: string }>;
    listPips: M<[], string[]>;
    restorePips: M<[], number>;
    clearSavedPips: M<[], void>;
    /** Unexpected errors of the interface, for app.log. */
    logError: M<[message: string], void>;
    appInfo: M<[], { version: string; dataDir: string; electron: string }>;
  };
  pip: {
    config: M<[], T.PipConfig & { items: T.ImageItem[] }>;
    toggleOnTop: M<[], boolean>;
    /** Moves the calling window, screen coordinates in DIP. */
    moveTo: M<[x: number, y: number], void>;
    position: M<[], { x: number; y: number }>;
    setInterval: M<[seconds: number], void>;
    openInMain: M<[imageId: number], void>;
    close: M<[], void>;
  };
}

/** Own scripts in the data folder, see docs/extensions.md. */
export interface ExtensionsApi {
  extensions: {
    list: M<[], T.ExtensionInfo[]>;
    run: M<[file: string, imageIds: number[]], { message: string | null }>;
    openFolder: M<[], void>;
    addExample: M<[], void>;
  };
}

export type Api = CoreApi & AuraApi & MobileApi & DesktopApi & ExtensionsApi;

/** Events pushed from main to the windows. */
export interface AppEvents {
  'scan': T.ScanStatus;
  /** Something in the library changed; views reload. */
  'library-changed': { reason: string };
  'groups-changed': null;
  /** The automatic backup could not be written. */
  'backup-failed': { message: string };
  'duplicates': T.DuplicateStatus;
  'aura-queue': T.QueueSummary;
  'aura-changed': { frame_id: string | null };
  'mobile': T.MobileStatus;
  'mobile-connected': T.MobileDevice;
  'open-image': { image_id: number };
  'fullscreen': boolean;
}

export type Emit = <K extends keyof AppEvents>(event: K, payload: AppEvents[K]) => void;

export type ErrorCode =
  | 'safe_mode'
  | 'not_found'
  | 'exists'
  | 'invalid_name'
  | 'invalid_input'
  | 'name_taken'
  | 'aura_disabled'
  | 'aura_auth'
  | 'aura_api'
  | 'network'
  | 'io'
  | 'extension'
  | 'internal';

/** The only error type that crosses the IPC border. `message` is German, the UI translates by `code`. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly detail: string | undefined;
  constructor(code: ErrorCode, message: string, detail?: string) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.detail = detail;
  }
}
