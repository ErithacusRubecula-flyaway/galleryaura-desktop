import { SvelteSet } from 'svelte/reactivity';
import type * as T from '@shared/types.ts';
import { api, on } from './bridge.ts';
import { i18n, tr } from './i18n.svelte.ts';
import { attempt, fail, overlay } from './overlay.svelte.ts';

export interface Tab extends T.SessionTab {
  key: number;
  seed: number;
}
export type Panel = 'general' | 'folders' | 'phone' | 'frames' | 'shortcuts' | 'extensions';

const PAGE = 240;
const seed = () => Math.floor(Math.random() * 1e9);
export const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
export const inside = (path: string, folder: string) => path.toLowerCase().startsWith(folder.toLowerCase().replace(/\\$/, '') + '\\');
export const baseName = (path: string) => path.replace(/\\+$/, '').split('\\').pop() || path;

class App {
  ready = $state(false);
  tabs = $state<Tab[]>([]);
  active = $state(0);
  stats = $state.raw<T.LibraryStats | null>(null);
  tree = $state.raw<T.FolderNode[]>([]);
  groups = $state.raw<T.Collection[]>([]);
  extensions = $state.raw<T.ExtensionInfo[]>([]);
  scan = $state.raw<T.ScanStatus | null>(null);
  safe = $state(true);
  targets = $state.raw<T.QuickTargets>({});
  mobile = $state.raw<T.MobileStatus | null>(null);
  aura = $state.raw<T.AuraStatus | null>(null);
  frames = $state.raw<T.AuraFrame[]>([]);
  queue = $state.raw<T.QueueSummary | null>(null);
  duplicates = $state.raw<T.DuplicateStatus | null>(null);
  fullscreen = $state(false);
  savedPips = $state.raw<T.PipConfig[]>([]);

  // Preferences
  theme = $state<'system' | 'light' | 'dark'>('system');
  layout = $state<'grid' | 'masonry'>('grid');
  size = $state(200);

  // Current photo list
  items = $state.raw<T.ImageItem[]>([]);
  total = $state(0);
  loading = $state(false);
  selected = new SvelteSet<number>();
  anchor: number | null = null;

  // Surfaces
  viewer = $state<{ ids: number[]; index: number } | null>(null);
  compare = $state.raw<T.ImageItem[] | null>(null);
  settings = $state<Panel | null>(null);
  groupForm = $state.raw<{ id: number | null; folders?: string[]; name?: string } | null>(null);
  conflict = $state.raw<{ check: T.MovePreflight; done: (actions: T.MoveAction[] | null) => void } | null>(null);
  login = $state(false);
  cockpit = $state<string | null>(null);
  editor = $state.raw<{ image: T.ImageItem; frameId: string; beam: boolean } | null>(null);

  private keys = 0;
  private request = 0;
  private saving: ReturnType<typeof setTimeout> | undefined;

  tab = $derived<Tab>(this.tabs[this.active] ?? this.newTab());
  listing = $derived(!['home', 'aura', 'duplicates'].includes(this.tab.view));
  frame = $derived(this.frames.find((f) => f.id === this.aura?.preferences.default_frame_id) ?? this.frames[0] ?? null);
  modal = $derived(Boolean(this.compare || this.settings || this.groupForm || this.conflict || this.login || this.cockpit || this.editor || overlay.ask));

  newTab(patch: Partial<T.SessionTab> = {}): Tab {
    const view = patch.view ?? 'home';
    return {
      title: '', q: '', orientation: null, aura_filter: null, min_edge: null, recursive: true, scroll: 0,
      sort_by: view === 'recent' ? 'recent' : 'name', sort_order: 'asc', ...patch, view, key: ++this.keys, seed: seed()
    };
  }

  title(tab: T.SessionTab): string {
    if (tab.q?.trim() && !['home', 'aura', 'duplicates'].includes(tab.view)) return tr(`Suche: ${tab.q}`, `Search: ${tab.q}`);
    switch (tab.view) {
      case 'home': return tr('Startseite', 'Home');
      case 'favorites': return tr('Favoriten', 'Favourites');
      case 'recent': return tr('Zuletzt angesehen', 'Recently viewed');
      case 'unsorted': return tr('Unsortiert', 'Unsorted');
      case 'duplicates': return tr('Duplikate', 'Duplicates');
      case 'collection': return this.groups.find((g) => g.id === tab.collection_id)?.name ?? tr('Gruppe', 'Group');
      case 'folder': return baseName(tab.folder ?? '');
      case 'aura': return this.frames.find((f) => f.id === tab.frame_id)?.name ?? tr('Bilderrahmen', 'Photo frame');
      default: return tr('Alle Bilder', 'All photos');
    }
  }

  query(tab: Tab = this.tab): T.ImageQuery {
    return {
      view: tab.view as T.LibraryView, folder: tab.folder ?? null, collection_id: tab.collection_id ?? null, recursive: tab.recursive ?? true,
      q: tab.q || null, orientation: tab.orientation ?? null, aura_filter: tab.aura_filter ?? null, min_edge: tab.min_edge ?? null,
      sort_by: tab.sort_by ?? 'name', sort_order: tab.sort_order ?? 'asc', seed: tab.seed
    };
  }

  // ---- Start ----

  async start(): Promise<void> {
    // Listen first: the phone server may come up while the first answers are still on their way.
    this.listen();
    const [ui, session, safe, targets, aura, mobile, scan] = await Promise.all([
      api.settings.getUi(), api.settings.session(), api.settings.safeMode(), api.settings.quickTargets(), api.aura.status(), api.mobile.status(), api.scan.status()
    ]);
    if (ui['lang'] === 'de' || ui['lang'] === 'en') i18n.lang = ui['lang'];
    if (ui['theme'] === 'light' || ui['theme'] === 'dark') this.theme = ui['theme'];
    if (ui['layout'] === 'masonry') this.layout = 'masonry';
    if (typeof ui['size'] === 'number') this.size = Math.min(340, Math.max(120, ui['size']));
    Object.assign(this, { safe, targets, aura, savedPips: session.saved_pips });
    this.queue ??= aura.queue;
    this.mobile ??= mobile;
    this.scan ??= scan;
    await Promise.all([this.loadSide(), this.loadFrames(), this.loadExtensions()]);
    this.tabs = session.tabs.length ? session.tabs.map((t) => this.newTab(t)) : [this.newTab()];
    this.active = Math.min(Math.max(0, session.active_index), this.tabs.length - 1);
    this.ready = true;
    await this.reload();
    if (this.savedPips.length && this.tab.view !== 'home') overlay.toast(tr('Beim letzten Mal waren Diashows offen', 'Slideshows were open last time'), { action: { label: tr('Wieder öffnen', 'Open again'), run: () => this.restorePips() } });
    if (mobile.auto_start && mobile.show_qr_on_start) this.settings = 'phone';
  }

  private listen(): void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      if (!this.ready) return;
      clearTimeout(timer);
      timer = setTimeout(() => void attempt(() => Promise.all([this.loadSide(), this.refresh()])), 250);
    };
    on('library-changed', refresh);
    // Back from the editor: a new or changed extension is there at once.
    window.addEventListener('focus', () => void this.loadExtensions());
    window.addEventListener('pagehide', () => this.ready && this.writeSession());
    on('groups-changed', refresh);
    on('scan', (s) => {
      const finished = this.scan?.running && !s.running;
      this.scan = s;
      if (!finished) return;
      if (s.phase === 'error') fail(s.error ?? tr('Einlesen fehlgeschlagen', 'Scan failed'));
      else overlay.toast(tr(`Eingelesen: ${s.files_added} neu, ${s.files_removed} entfernt`, `Scan done: ${s.files_added} new, ${s.files_removed} removed`));
      refresh();
    });
    on('backup-failed', ({ message }) => fail(tr(`Die automatische Sicherung ist fehlgeschlagen: ${message}`, `The automatic backup failed: ${message}`)));
    on('duplicates', (d) => (this.duplicates = d));
    on('aura-queue', (q) => (this.queue = q));
    on('aura-changed', () => void this.loadFrames());
    on('mobile', (m) => (this.mobile = m));
    on('mobile-connected', (d) => overlay.toast(tr(`Neues Gerät verbunden: ${d.label}`, `New device connected: ${d.label}`)));
    on('fullscreen', (f) => (this.fullscreen = f));
    on('open-image', ({ image_id }) => void attempt(async () => {
      const image = await api.library.image(image_id);
      this.open({ view: 'folder', folder: image.folder_path, recursive: false }, true);
      await this.view(image_id);
    }));
  }

  /** Offered on the home page and, when another tab is in front, as a message. Only the first click counts. */
  restorePips(): Promise<void> {
    return attempt(async () => {
      if (!this.savedPips.length) return;
      const n = await api.desktop.restorePips();
      this.savedPips = [];
      overlay.toast(tr(`${n} Diashow-Fenster geöffnet`, `${n} slideshow windows opened`));
    }).then(() => undefined);
  }

  async loadExtensions(): Promise<void> {
    this.extensions = await api.extensions.list().catch(() => []);
  }

  async loadSide(): Promise<void> {
    [this.stats, this.tree, this.groups] = await Promise.all([api.library.stats(), api.library.tree(), api.groups.list()]);
  }

  async loadFrames(refresh = false): Promise<void> {
    this.aura = await api.aura.status();
    this.queue = this.aura.queue;
    if (!this.aura.authenticated) {
      this.frames = [];
      return;
    }
    const { frames, warning } = await api.aura.frames(refresh);
    // The first listing picks the default frame.
    if (frames.length && !this.aura.preferences.default_frame_id) this.aura = await api.aura.status();
    this.frames = frames;
    if (warning) overlay.toast(warning, { error: true });
  }

  // ---- Photo list ----

  /** New list from the top. */
  async reload(): Promise<void> {
    this.items = [];
    this.total = 0;
    this.selected.clear();
    this.anchor = null;
    this.saveSession();
    if (this.listing) await this.fetch(0, Math.max(PAGE, this.tab.scroll ? (this.tab.loaded ?? 0) : 0));
    else this.request++;
  }

  /** Same list, same scroll position, fresh data. */
  async refresh(): Promise<void> {
    if (!this.listing) return;
    await this.fetch(0, Math.max(PAGE, this.items.length));
    const alive = new Set(this.items.map((i) => i.id));
    if (this.items.length >= this.total) for (const id of [...this.selected]) if (!alive.has(id)) this.selected.delete(id);
  }

  async more(): Promise<void> {
    if (!this.loading && this.items.length < this.total) await this.fetch(this.items.length, PAGE);
  }

  /** Loads up to a position of the current view, e.g. the photo the viewer was closed at. */
  async loadTo(index: number): Promise<void> {
    if (index >= this.items.length && index < this.total) await this.fetch(this.items.length, index + PAGE - this.items.length);
  }

  private async fetch(offset: number, limit: number): Promise<void> {
    const ticket = ++this.request;
    this.loading = true;
    try {
      const found: T.ImageItem[] = [];
      let total = 0;
      do {
        const page = await api.library.images({ ...this.query(), offset: offset + found.length, limit: Math.min(2000, limit - found.length) });
        if (ticket !== this.request) return;
        found.push(...page.items);
        total = page.total;
        if (!page.items.length) break;
      } while (found.length < limit && offset + found.length < total);
      const known = new Set(offset ? this.items.map((i) => i.id) : []);
      const fresh = found.filter((i) => !known.has(i.id));
      this.items = offset ? [...this.items, ...fresh] : found;
      this.total = total;
      const tab = this.tabs[this.active];
      if (tab) tab.loaded = this.items.length;
      // The list shifted while it was being read (a scan is adding photos): read it again in one go.
      if (fresh.length < found.length) void this.refresh();
    } catch (error) {
      if (ticket === this.request) fail(error);
    } finally {
      if (ticket === this.request) this.loading = false;
    }
  }

  // ---- Tabs ----

  open(patch: Partial<T.SessionTab>, fresh = false): void {
    const tab = this.newTab(patch);
    if (fresh) {
      this.tabs.push(tab);
      this.active = this.tabs.length - 1;
    } else this.tabs[this.active] = tab;
    void this.reload();
  }
  change(patch: Partial<Tab>): void {
    Object.assign(this.tabs[this.active]!, patch, { scroll: 0, loaded: 0 });
    void this.reload();
  }
  /** A search belongs to the tab it was typed in, even if another one is in front by now. */
  search(key: number, q: string): void {
    if (key === this.tab.key) return this.listing ? this.change({ q }) : q.trim() ? this.open({ view: 'all', q }) : undefined;
    const tab = this.tabs.find((t) => t.key === key);
    if (tab && !['home', 'aura', 'duplicates'].includes(tab.view)) Object.assign(tab, { q, scroll: 0, loaded: 0 });
    this.saveSession();
  }
  openFrame(id: string, fresh = false): void {
    const at = this.tabs.findIndex((t) => t.view === 'aura' && t.frame_id === id);
    if (at >= 0 && !fresh) this.go(at);
    else this.open({ view: 'aura', frame_id: id }, fresh || this.tab.view !== 'home');
  }
  go(index: number): void {
    if (index === this.active || !this.tabs[index]) return;
    this.active = index;
    void this.reload();
  }
  cycle(step: number): void {
    this.go((this.active + step + this.tabs.length) % this.tabs.length);
  }
  close(index: number): void {
    if (this.tabs.length === 1) return this.open({ view: 'home' });
    const current = index === this.active;
    this.tabs.splice(index, 1);
    if (index < this.active || this.active >= this.tabs.length) this.active--;
    if (current) void this.reload();
    else this.saveSession();
  }
  saveSession(): void {
    if (!this.ready) return;
    clearTimeout(this.saving);
    this.saving = setTimeout(() => this.writeSession(), 300);
  }
  private writeSession(): void {
    clearTimeout(this.saving);
    const tabs = $state.snapshot(this.tabs).map(({ key: _k, seed: _s, ...tab }) => ({ ...tab, title: this.title(tab) }));
    api.settings.saveTabs(tabs, this.active).catch(fail);
  }

  setUi(key: 'theme' | 'layout' | 'size' | 'lang', value: string | number): void {
    if (key === 'lang') i18n.lang = value as 'de' | 'en';
    else (this as Record<string, unknown>)[key] = value;
    api.settings.setUi(key, value).catch(fail);
  }

  // ---- Selection ----

  toggle(id: number): void {
    if (!this.selected.delete(id)) this.selected.add(id);
    this.anchor = id;
  }
  range(id: number): void {
    const a = this.items.findIndex((i) => i.id === this.anchor);
    const b = this.items.findIndex((i) => i.id === id);
    if (a < 0) return this.toggle(id);
    for (const item of this.items.slice(Math.min(a, b), Math.max(a, b) + 1)) this.selected.add(item.id);
  }
  /** Everything the current view contains, not only what is loaded. */
  async selectAll(): Promise<void> {
    for (const id of await api.library.imageIds(this.query())) this.selected.add(id);
  }
  /** Selection in view order. */
  picked(): number[] {
    const order = new Map(this.items.map((i, n) => [i.id, n]));
    return [...this.selected].sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
  }

  // ---- Viewer ----

  async view(id: number): Promise<void> {
    const tab = this.tab;
    let ids = this.listing ? await api.library.imageIds(this.query(tab)) : [id];
    if (!ids.includes(id)) ids = [id];
    this.viewer = { ids, index: ids.indexOf(id) };
  }
}

export const app = new App();
