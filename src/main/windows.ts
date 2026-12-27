import { join } from 'node:path';
import { BrowserWindow, type Rectangle, screen, shell } from 'electron';
import type { AppEvents } from '../shared/api.ts';
import type { ImageItem, PipConfig } from '../shared/types.ts';

const PRELOAD = join(import.meta.dirname, '../preload/index.cjs');
const PIP_SIZE = { width: 540, height: 360 };
const PIP_MIN = { width: 220, height: 150 };

interface Pip {
  window: BrowserWindow;
  config: PipConfig;
  items: ImageItem[];
}

export class Windows {
  main: BrowserWindow | null = null;
  readonly pips = new Map<string, Pip>();
  private counter = 0;
  private readonly onPipBounds: (pip: PipConfig, bounds: Rectangle) => void;
  private readonly onMainClose: (open: PipConfig[]) => void;

  constructor(hooks: { onPipBounds: Windows['onPipBounds']; onMainClose: Windows['onMainClose'] }) {
    this.onPipBounds = hooks.onPipBounds;
    this.onMainClose = hooks.onMainClose;
  }

  private load(window: BrowserWindow, page: 'index' | 'pip'): Promise<void> {
    const dev = process.env['ELECTRON_RENDERER_URL'];
    return dev ? window.loadURL(`${dev}/${page}.html`) : window.loadFile(join(import.meta.dirname, `../renderer/${page}.html`));
  }

  private harden(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) void shell.openExternal(url);
      return { action: 'deny' };
    });
    window.webContents.on('will-navigate', (event) => event.preventDefault());
  }

  async openMain(title: string, dark: boolean): Promise<BrowserWindow> {
    const window = new BrowserWindow({
      width: 1420,
      height: 880,
      minWidth: 960,
      minHeight: 620,
      title,
      show: false,
      backgroundColor: dark ? '#0f1114' : '#f7f7f5',
      autoHideMenuBar: true,
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, spellcheck: false }
    });
    this.main = window;
    window.removeMenu();
    this.harden(window);
    window.once('ready-to-show', () => window.show());
    window.on('enter-full-screen', () => this.send('fullscreen', true));
    window.on('leave-full-screen', () => this.send('fullscreen', false));
    window.on('close', () => {
      this.rememberPips();
      for (const pip of this.pips.values()) pip.window.destroy();
      this.pips.clear();
    });
    window.on('closed', () => {
      this.main = null;
    });
    await this.load(window, 'index');
    return window;
  }

  private remembered = false;
  /** Quitting closes the slideshows one by one, so only the first call sees all of them. */
  rememberPips(): void {
    if (this.remembered) return;
    this.remembered = true;
    this.onMainClose(this.openPipConfigs());
  }

  openPipConfigs(): PipConfig[] {
    return [...this.pips.values()].map(({ config, window }) => ({ ...config, ...window.getBounds() }));
  }

  /** Keeps a remembered position only while at least a corner of it is still on some display. */
  private place(config: PipConfig): Rectangle {
    const width = Math.max(PIP_MIN.width, config.width ?? PIP_SIZE.width);
    const height = Math.max(PIP_MIN.height, config.height ?? PIP_SIZE.height);
    if (config.x != null && config.y != null) {
      const { x, y } = config;
      const visible = screen.getAllDisplays().some(({ workArea: a }) => x < a.x + a.width - 40 && x + width > a.x + 40 && y >= a.y - 10 && y < a.y + a.height - 40);
      if (visible) return { x, y, width, height };
    }
    const area = screen.getPrimaryDisplay().workArea;
    const step = (this.counter % 8) * 34;
    return { x: area.x + 120 + step, y: area.y + 100 + step, width, height };
  }

  async openPip(config: PipConfig, items: ImageItem[]): Promise<string> {
    const bounds = this.place(config);
    const id = `pip-${++this.counter}`;
    const window = new BrowserWindow({
      ...bounds,
      minWidth: PIP_MIN.width,
      minHeight: PIP_MIN.height,
      title: config.title,
      frame: false,
      show: false,
      alwaysOnTop: true,
      maximizable: false,
      fullscreenable: false,
      backgroundColor: '#000000',
      webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false }
    });
    window.setAlwaysOnTop(true, 'screen-saver');
    const pip: Pip = { window, config: { ...config, window_id: id }, items };
    this.pips.set(id, pip);
    this.harden(window);

    let timer: NodeJS.Timeout | undefined;
    const remember = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!window.isDestroyed()) this.onPipBounds(pip.config, window.getBounds());
      }, 400);
    };
    window.on('move', remember);
    window.on('resize', remember);
    window.on('closed', () => {
      clearTimeout(timer);
      this.pips.delete(id);
    });
    window.once('ready-to-show', () => window.showInactive());
    await this.load(window, 'pip');
    return id;
  }

  pipOf(webContentsId: number): Pip | undefined {
    return [...this.pips.values()].find((p) => p.window.webContents.id === webContentsId);
  }

  focusMain(): void {
    if (!this.main) return;
    if (this.main.isMinimized()) this.main.restore();
    this.main.show();
    this.main.focus();
  }

  send<K extends keyof AppEvents>(event: K, payload: AppEvents[K]): void {
    for (const window of [this.main, ...[...this.pips.values()].map((p) => p.window)]) {
      if (window && !window.isDestroyed()) window.webContents.send('event', event, payload);
    }
  }
}
