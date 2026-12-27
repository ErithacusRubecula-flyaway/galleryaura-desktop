import {
  ArrowDownToLine, ArrowUpRight, Copy, Crop, Eye, EyeOff, FolderInput, FolderOpen, FolderPlus, Folders, Heart, Mail, MonitorPlay, Pencil, PictureInPicture2, Puzzle,
  RefreshCw, Scissors, Send, Trash2, Undo2, Unlink
} from '@lucide/svelte';
import type * as T from '@shared/types.ts';
import * as act from './actions.ts';
import { app, baseName } from './app.svelte.ts';
import { api } from './bridge.ts';
import { num, tr } from './i18n.svelte.ts';
import { attempt, type MenuEntry, type MenuItem, overlay } from './overlay.svelte.ts';

const compact = (items: (MenuEntry | false | undefined)[]): MenuEntry[] => items.filter((i) => i !== false && i !== undefined) as MenuEntry[];
const key = (g: T.Collection) => (g.hotkey ? { hint: tr(`Strg+${g.hotkey}`, `Ctrl+${g.hotkey}`) } : {});

/** With several frames the entry opens a list, with one it acts at once. */
function perFrame(label: string, icon: MenuItem['icon'], run: (frameId?: string) => unknown, hint?: string): MenuItem {
  const base = { label, ...(icon ? { icon } : {}), ...(hint ? { hint } : {}) };
  return app.frames.length > 1 ? { ...base, items: app.frames.map((f) => ({ label: f.name, action: () => run(f.id) })) } : { ...base, action: () => run() };
}

function folderItems(nodes: T.FolderNode[], pick: (path: string) => unknown): MenuEntry[] {
  return nodes.map((n) =>
    n.children.length
      ? { label: n.name, icon: FolderOpen, hint: num(n.total_count), items: () => [{ label: tr(`Hierher: ${n.name}`, `Here: ${n.name}`), icon: ArrowDownToLine, action: () => pick(n.path) }, null, ...folderItems(n.children, pick)] }
      : { label: n.name, icon: FolderOpen, hint: num(n.total_count), action: () => pick(n.path) }
  );
}

export function imageMenu(event: MouseEvent, image: T.ImageItem): void {
  const many = app.selected.has(image.id) && app.selected.size > 1;
  const ids = many ? app.picked() : [image.id];
  const images = many ? app.items.filter((i) => app.selected.has(i.id)) : [image];
  const n = many ? ` (${num(ids.length)})` : '';
  const there = !many && act.onFrame(image);
  const fav = images.every((i) => i.is_favorite);
  overlay.openMenu(event, compact([
    { label: tr('Groß ansehen', 'View large'), icon: Eye, action: () => app.view(image.id) },
    many && ids.length <= 4 && { label: tr('Nebeneinander vergleichen', 'Compare side by side'), icon: Folders, hint: 'C', action: () => (app.compare = images) },
    null,
    { label: (fav ? tr('Aus Favoriten nehmen', 'Remove from favourites') : tr('Zu Favoriten', 'Add to favourites')) + n, icon: Heart, action: () => act.favorite(ids, !fav) },
    ...app.groups.slice(0, 8).map((g) => ({ label: tr(`Gruppe: ${g.name}`, `Group: ${g.name}`), color: g.color, ...key(g), action: () => act.assign(g, ids) })),
    null,
    { label: tr('Verschieben nach', 'Move to') + n, icon: FolderInput, items: () => folderItems(app.tree, (folder) => act.move(ids, folder)) },
    !many && { label: tr('Umbenennen', 'Rename'), icon: Pencil, hint: 'F2', action: () => act.rename(image) },
    { label: (many ? tr('Dateien kopieren', 'Copy files') : tr('Datei kopieren', 'Copy file')) + n, icon: Copy, hint: tr('Strg+C', 'Ctrl+C'), action: () => act.copyFiles(ids) },
    { label: tr('Dateipfad kopieren', 'Copy file path'), icon: Copy, action: () => navigator.clipboard.writeText(images.map((i) => i.path).join('\n')) },
    { label: tr('Im Explorer zeigen', 'Show in Explorer'), icon: FolderOpen, action: () => api.desktop.reveal(image.id) },
    null,
    {
      label: tr('Bilderrahmen', 'Photo frame') + n, icon: Send,
      items: () => compact([
        there && { label: tr('Vom Rahmen zurückholen', 'Take off the frame'), icon: Undo2, hint: 'A', action: () => act.recall(ids) },
        many
          ? perFrame(tr('An Rahmen senden', 'Send to frame'), Send, (f) => act.sendToFrame(ids, f ? { frame_id: f } : {}))
          : perFrame(there ? tr('Neu zuschneiden und senden', 'Crop and send again') : tr('Zuschneiden und senden', 'Crop and send'), Crop, (f) => editor(image, f), there ? undefined : 'A'),
        many && perFrame(tr('Mit Bildunterschrift senden', 'Send with caption'), Pencil, (f) => act.sendWithCaption(ids, f)),
        perFrame(tr('Jetzt auf dem Rahmen zeigen', 'Show on the frame now'), MonitorPlay, (f) => act.frameAction([image], { beam: true, ...(f ? { frameId: f } : {}) }), tr('Umschalt+A', 'Shift+A')),
        null,
        { label: tr('Für den Web-Uploader vorbereiten', 'Prepare for the web uploader'), icon: ArrowDownToLine, action: () => act.exportForFrame(ids, 'web') },
        { label: tr('Als E-Mail-Entwürfe vorbereiten', 'Prepare as email drafts'), icon: Mail, action: () => act.exportForFrame(ids, 'mail') }
      ])
    },
    app.extensions.some((e) => !e.error) && {
      label: tr('Erweiterungen', 'Extensions') + n, icon: Puzzle,
      items: () => app.extensions.filter((e) => !e.error).map((e) => ({ label: e.name, action: () => act.runExtension(e, ids) }))
    },
    null,
    { label: tr('In den Papierkorb', 'Move to recycle bin') + n, icon: Trash2, hint: tr('Entf', 'Del'), danger: true, action: () => act.trash(ids) }
  ]));
}
export function editor(image: T.ImageItem, frameId?: string): void {
  const id = frameId ?? app.frame?.id;
  if (!app.aura?.authenticated || !id) app.login = true;
  else app.editor = { image, frameId: id, beam: false };
}

export function folderMenu(event: MouseEvent, node: T.FolderNode, isRoot: boolean): void {
  overlay.openMenu(event, compact([
    { label: tr('In neuem Tab öffnen', 'Open in new tab'), icon: ArrowUpRight, action: () => app.open({ view: 'folder', folder: node.path }, true) },
    { label: tr('Als Diashow starten', 'Start slideshow'), icon: PictureInPicture2, action: () => act.folderShow(node.path) },
    { label: tr('Im Explorer öffnen', 'Open in Explorer'), icon: FolderOpen, action: () => api.desktop.revealFolder(node.path) },
    { label: tr('Neu einlesen', 'Scan again'), icon: RefreshCw, action: () => api.scan.startFolder(node.path, true) },
    null,
    { label: tr('Neue Gruppe aus diesem Ordner', 'New group from this folder'), icon: Folders, action: () => (app.groupForm = { id: null, folders: [node.path], name: node.name }) },
    { label: tr('Mit Gruppe verknüpfen', 'Link to group'), icon: Folders, disabled: !app.groups.length, items: () => app.groups.map((g) => ({ label: g.name, color: g.color, ...key(g), action: () => api.groups.addFolder(g.id, node.path) })) },
    {
      label: tr('Als Schnellziel festlegen', 'Use as quick target'), icon: FolderInput,
      items: () => (['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const).map((d) => ({ label: `Alt+${d}`, hint: app.targets[d] ? baseName(app.targets[d]) : tr('frei', 'free'), action: async () => (app.targets = await api.settings.setQuickTarget(d, node.path)) }))
    },
    null,
    { label: tr('Neuer Unterordner', 'New subfolder'), icon: FolderPlus, action: () => act.createFolder(node.path) },
    { label: tr('Umbenennen', 'Rename'), icon: Pencil, action: () => act.renameFolder(node) },
    isRoot && { label: tr('Aus Bibliothek entfernen', 'Remove from library'), icon: Unlink, action: () => act.removeRoot(node.root_id, node.name) },
    { label: tr('In den Papierkorb', 'Move to recycle bin'), icon: Trash2, danger: true, action: () => act.trashFolder(node) }
  ]));
}

export function groupMenu(event: MouseEvent, group: T.Collection): void {
  overlay.openMenu(event, [
    { label: tr('Als Diashow starten', 'Start slideshow'), icon: PictureInPicture2, action: () => act.groupShow(group) },
    { label: tr('In neuem Tab öffnen', 'Open in new tab'), icon: ArrowUpRight, action: () => app.open({ view: 'collection', collection_id: group.id }, true) },
    { label: tr('Bearbeiten', 'Edit'), icon: Pencil, action: () => (app.groupForm = { id: group.id }) },
    null,
    perFrame(tr('An Rahmen senden', 'Send to frame'), Send, (f) => act.syncGroup(group, 'additive', f)),
    perFrame(tr('Nur diese Gruppe auf dem Rahmen zeigen', 'Show only this group on the frame'), EyeOff, (f) => act.syncGroup(group, 'exclusive_scene', f)),
    null,
    { label: tr('In Ordner kopieren', 'Copy to folder'), icon: Copy, action: () => act.exportGroup(group, 'copy') },
    { label: tr('In Ordner verschieben', 'Move to folder'), icon: Scissors, action: () => act.exportGroup(group, 'move') },
    null,
    { label: tr('Gruppe löschen', 'Delete group'), icon: Trash2, danger: true, action: () => act.deleteGroup(group) }
  ]);
}

export const run = (work: () => Promise<unknown>) => void attempt(work);
