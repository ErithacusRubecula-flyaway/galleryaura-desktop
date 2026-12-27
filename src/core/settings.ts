import { AppError } from '../shared/api.ts';
import type { ConflictDefault, ConflictDefaults, PipConfig, QuickTargets, Session, SessionTab } from '../shared/types.ts';
import type { Ctx } from './context.ts';
import { all, get, run } from './db.ts';
import { normalizePath } from './util.ts';

export function getSetting(ctx: Ctx, key: string): string | null;
export function getSetting(ctx: Ctx, key: string, fallback: string): string;
export function getSetting(ctx: Ctx, key: string, fallback: string | null = null): string | null {
  return get<{ value: string }>(ctx.db, 'SELECT value FROM settings WHERE key = ?', key)?.value ?? fallback;
}

export function setSetting(ctx: Ctx, key: string, value: string): void {
  run(ctx.db, 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', key, String(value));
}

export function getJson<T>(ctx: Ctx, key: string, fallback: T): T {
  try {
    const raw = getSetting(ctx, key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Default is true: files stay read-only until the user unlocks. */
export const isSafeMode = (ctx: Ctx): boolean => getSetting(ctx, 'safe_mode', '1') !== '0';

export function requireWritable(ctx: Ctx): void {
  if (isSafeMode(ctx)) throw new AppError('safe_mode', 'Schreibschutz (Safe Mode) ist aktiv. Bitte zuerst entsperren.');
}

const CONFLICT_VALUES: readonly string[] = ['skip', 'replace', 'trash_source', 'rename'];

export function conflictDefaults(ctx: Ctx): ConflictDefaults {
  return {
    exact: getSetting(ctx, 'conflict_default_exact', 'trash_source') as ConflictDefault,
    diff: getSetting(ctx, 'conflict_default_diff', 'skip') as ConflictDefault,
  };
}

export function settingsApi(ctx: Ctx) {
  const quickTargets = () => getJson<QuickTargets>(ctx, 'quick_targets', {});
  return {
    safeMode: () => isSafeMode(ctx),
    setSafeMode(enabled: boolean) {
      setSetting(ctx, 'safe_mode', enabled ? '1' : '0');
      return enabled;
    },
    conflictDefaults: () => conflictDefaults(ctx),
    setConflictDefaults(patch: Partial<ConflictDefaults>) {
      const entries = Object.entries(patch).filter(([, v]) => v !== undefined);
      if (entries.some(([k, v]) => !['exact', 'diff'].includes(k) || !CONFLICT_VALUES.includes(v))) {
        throw new AppError('invalid_input', 'Unbekannte Konfliktvorgabe.');
      }
      for (const [k, v] of entries) setSetting(ctx, `conflict_default_${k}`, v);
      return conflictDefaults(ctx);
    },
    quickTargets,
    setQuickTarget(digit: keyof QuickTargets, folder: string | null) {
      if (!/^[1-9]$/.test(digit)) throw new AppError('invalid_input', 'Schnellziel muss zwischen 1 und 9 liegen.');
      const targets = quickTargets();
      if (folder) targets[digit] = normalizePath(folder);
      else delete targets[digit];
      setSetting(ctx, 'quick_targets', JSON.stringify(targets));
      return targets;
    },
    getUi() {
      const out: Record<string, unknown> = {};
      for (const r of all<{ key: string }>(ctx.db, "SELECT key FROM settings WHERE substr(key, 1, 3) = 'ui.'")) {
        out[r.key.slice(3)] = getJson<unknown>(ctx, r.key, null);
      }
      return out;
    },
    setUi(key: string, value: unknown) {
      if (!key) throw new AppError('invalid_input', 'Leerer Einstellungsname.');
      if (value === undefined) run(ctx.db, 'DELETE FROM settings WHERE key = ?', `ui.${key}`);
      else setSetting(ctx, `ui.${key}`, JSON.stringify(value));
    },
    session(): Session {
      const saved = getJson<{ tabs?: SessionTab[]; active_index?: number } | null>(ctx, 'saved_session_tabs', null);
      const pips = getJson<PipConfig[] | null>(ctx, 'saved_session_pips', null);
      return {
        tabs: Array.isArray(saved?.tabs) ? saved.tabs : [],
        active_index: Number(saved?.active_index ?? 0) || 0,
        saved_pips: Array.isArray(pips) ? pips : [],
      };
    },
    saveTabs(tabs: SessionTab[], activeIndex: number) {
      setSetting(ctx, 'saved_session_tabs', JSON.stringify({ tabs, active_index: activeIndex }));
    },
    savePips(pips: PipConfig[]) {
      setSetting(ctx, 'saved_session_pips', JSON.stringify(pips));
    },
  };
}
