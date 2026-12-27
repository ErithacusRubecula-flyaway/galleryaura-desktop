import type { ImageItem } from '@shared/types.ts';
import { assign, move, sendToFrame } from './actions.ts';
import { app, baseName, same } from './app.svelte.ts';
import { api } from './bridge.ts';
import { photos, tr } from './i18n.svelte.ts';
import { attempt, overlay } from './overlay.svelte.ts';

type Payload = { kind: 'images'; ids: number[]; cover: ImageItem; folders: string[] } | { kind: 'folder'; path: string };
type Target = { type: 'folder' | 'group' | 'frame'; id: string };

/**
 * Pointer based dragging inside the window. Leaving the window or holding Alt hands the
 * photos to Windows as a real file drag, which always copies and never moves originals.
 *
 * Drop targets carry data-drop="folder|group|frame" and data-drop-id.
 */
class Drag {
  payload = $state.raw<Payload | null>(null);
  target = $state.raw<Target | null>(null);
  x = $state(0);
  y = $state(0);
  hint = $state('');
  /** Set while Windows runs our own file drag, so the window does not treat it as a new folder. */
  outside = $state(false);
  private expand: ReturnType<typeof setTimeout> | undefined;
  onExpand: ((path: string) => void) | null = null;

  start(event: PointerEvent, make: () => Payload, opts: { out?: boolean; onClick?: () => void } = {}): void {
    if (event.button !== 0) return;
    const { clientX: x0, clientY: y0 } = event;
    const limit = opts.out || event.altKey ? 4 : 6;
    let live = false;

    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('keydown', onKey, true);
      clearTimeout(this.expand);
      this.payload = null;
      this.target = null;
      if (!live) return;
      // Swallow the click that ends a drag. It fires right after pointerup or never.
      const trap = (e: Event) => e.stopPropagation();
      window.addEventListener('click', trap, true);
      setTimeout(() => window.removeEventListener('click', trap, true), 0);
    };
    const leave = () => {
      const payload = this.payload ?? make();
      stop();
      if (payload.kind === 'images') void this.out(payload.ids);
    };
    const onMove = (e: PointerEvent) => {
      if (!live) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < limit) return;
        live = true;
        if (opts.out || e.altKey) return leave();
        this.payload = make();
      }
      this.x = e.clientX;
      this.y = e.clientY;
      if (this.payload?.kind === 'images' && (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth - 1 || e.clientY >= innerHeight - 1)) return leave();
      this.over(e.clientX, e.clientY);
    };
    const onUp = () => {
      const { payload, target } = this;
      const dragged = live;
      stop();
      if (!dragged) opts.onClick?.();
      else if (payload && target) void this.drop(payload, target);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !live) return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    window.addEventListener('keydown', onKey, true);
  }

  async out(ids: number[]): Promise<void> {
    this.outside = true;
    const count = await attempt(() => window.bridge.dragOut(ids));
    this.outside = false;
    if (count === 0) overlay.toast(tr('Keine vorhandenen Dateien gefunden', 'No existing files found'), { error: true });
  }

  private over(x: number, y: number): void {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-drop]');
    const next = el ? ({ type: el.dataset['drop'], id: el.dataset['dropId'] } as Target) : null;
    const { payload } = this;
    if (next?.type !== this.target?.type || next?.id !== this.target?.id) {
      clearTimeout(this.expand);
      if (next?.type === 'folder') this.expand = setTimeout(() => this.onExpand?.(next.id), 480);
      this.target = next && payload && this.accepts(payload, next) ? next : null;
    }
    this.hint = this.describe();
  }
  private accepts(payload: Payload, target: Target): boolean {
    return payload.kind === 'folder' ? target.type === 'group' : target.type !== 'folder' || payload.folders.some((f) => !same(f, target.id));
  }
  private describe(): string {
    const { payload, target } = this;
    if (!payload) return '';
    if (!target) return payload.kind === 'images' ? tr('Auf Ordner, Gruppe oder Rahmen ziehen. Aus dem Fenster: kopieren', 'Drop on a folder, group or frame. Outside the window: copy') : tr('Auf eine Gruppe ziehen', 'Drop on a group');
    if (target.type === 'group') {
      const name = app.groups.find((g) => String(g.id) === target.id)?.name ?? '';
      return payload.kind === 'folder' ? tr(`Mit ${name} verknüpfen`, `Link to ${name}`) : tr(`Zu ${name} hinzufügen`, `Add to ${name}`);
    }
    if (target.type === 'frame') return tr(`An ${app.frames.find((f) => f.id === target.id)?.name ?? ''} senden`, `Send to ${app.frames.find((f) => f.id === target.id)?.name ?? ''}`);
    const there = payload.kind === 'images' ? payload.folders.filter((f) => same(f, target.id)).length : 0;
    return tr(`Nach ${baseName(target.id)} verschieben`, `Move to ${baseName(target.id)}`) + (there ? tr(` (${there} schon dort)`, ` (${there} already there)`) : '');
  }
  private async drop(payload: Payload, target: Target): Promise<void> {
    if (target.type === 'group') {
      const group = app.groups.find((g) => String(g.id) === target.id);
      if (!group) return;
      if (payload.kind === 'images') return void (await assign(group, payload.ids, 'add'));
      if (await attempt(() => api.groups.addFolder(group.id, payload.path))) overlay.toast(tr(`${baseName(payload.path)} mit ${group.name} verknüpft`, `${baseName(payload.path)} linked to ${group.name}`));
    } else if (payload.kind === 'images') {
      if (target.type === 'folder') await move(payload.ids, target.id);
      else await sendToFrame(payload.ids, { frame_id: target.id });
    }
  }
  label(): string {
    const { payload } = this;
    if (!payload) return '';
    if (payload.kind === 'folder') return baseName(payload.path);
    return payload.ids.length === 1 ? payload.cover.filename : photos(payload.ids.length);
  }
}
export const drag = new Drag();
