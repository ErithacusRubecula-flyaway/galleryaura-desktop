import type { QuickTargets } from '@shared/types.ts';
import { assign, copyFiles, currentShow, frameAction, quickMove, rename, trash, undo } from './actions.ts';
import { app } from './app.svelte.ts';
import { api } from './bridge.ts';
import { tr } from './i18n.svelte.ts';
import { attempt, overlay } from './overlay.svelte.ts';

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName) || (target instanceof HTMLInputElement && !/^(checkbox|radio|range|button)$/.test(target.type)));

/** What a shortcut acts on: the photo in the viewer, otherwise the selection. */
const current = (): number[] => (app.viewer ? [app.viewer.ids[app.viewer.index]!] : app.listing ? app.picked() : []);

/** Shortcuts of the main window. The viewer handles its own plain keys. */
export function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented) return;
  const { key, ctrlKey, altKey, shiftKey } = event;
  const use = (work: () => unknown) => {
    event.preventDefault();
    void attempt(async () => work());
  };
  if (key === 'F11') return use(() => api.desktop.toggleFullscreen());
  if (app.modal) return;
  if (key === 'Escape' && overlay.menu) return use(() => (overlay.menu = null));
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];

  if (ctrlKey && !altKey) {
    if (digit) {
      return use(() => {
        const group = app.groups.find((g) => g.hotkey === digit);
        if (!group) return overlay.toast(tr(`Strg+${digit} gehört noch zu keiner Gruppe.`, `Ctrl+${digit} is not linked to a group yet.`));
        const ids = current();
        return ids.length ? assign(group, ids) : app.open({ view: 'collection', collection_id: group.id });
      });
    }
    if (key === 'Tab') return use(() => !app.viewer && app.cycle(shiftKey ? -1 : 1));
    if (app.viewer && key.toLowerCase() !== 'c' && key.toLowerCase() !== 'z') return;
    switch (key.toLowerCase()) {
      case 't': return use(() => app.open({ view: 'home' }, true));
      case 'w': return use(() => app.close(app.active));
      case 'f': return use(() => { const box = document.getElementById('search') as HTMLInputElement | null; box?.focus(); box?.select(); });
    }
    if (typing(event.target)) return;
    switch (key.toLowerCase()) {
      case 'a': return use(() => app.listing && app.selectAll());
      case 'z': return use(undo);
      case 'c': if (!getSelection()?.toString() && current().length) use(() => copyFiles(current()));
    }
    return;
  }
  if (typing(event.target)) {
    if (key === 'Escape') (event.target as HTMLElement).blur();
    return;
  }
  if (altKey) {
    if (digit && digit !== '0') use(() => (current().length ? quickMove(digit as keyof QuickTargets, current()) : overlay.toast(tr('Erst Bilder auswählen', 'Select photos first'))));
    return;
  }
  if (key.toLowerCase() === 'f') return use(() => api.desktop.toggleFullscreen());
  if (app.viewer) return;
  const ids = current();
  const images = () => api.library.imagesByIds(ids);
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case 'Escape': return use(() => (app.fullscreen ? api.desktop.exitFullscreen() : app.selected.clear()));
    case 'Delete': return ids.length ? use(() => trash(ids)) : undefined;
    case 'F2': return ids.length === 1 ? use(async () => rename((await images())[0]!)) : undefined;
    case 'a': return ids.length ? use(async () => frameAction(shiftKey ? (await images()).slice(0, 1) : await images(), { beam: shiftKey })) : undefined;
    case 'c': return ids.length >= 2 && ids.length <= 4 ? use(async () => (app.compare = await images())) : undefined;
    case 'p': return use(currentShow);
  }
}

/** The mouse back button closes the topmost surface instead of doing nothing. */
export function onMouse(event: MouseEvent): void {
  if (event.button !== 3) return;
  event.preventDefault();
  if (app.editor) app.editor = null;
  else if (app.compare) app.compare = null;
  else if (app.viewer) app.viewer = null;
}
