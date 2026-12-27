import type * as T from '@shared/types.ts';
import { app, baseName, inside, same } from './app.svelte.ts';
import { api } from './bridge.ts';
import { foreign, photos, tr } from './i18n.svelte.ts';
import { attempt, fail, overlay } from './overlay.svelte.ts';

const undoAction = () => ({ label: tr('Rückgängig', 'Undo'), run: () => undo() });

/** Files stay untouched while the lock is on. The main process enforces the same rule. */
export function unlocked(): boolean {
  if (!app.safe) return true;
  overlay.toast(tr('Schreibschutz ist an.', 'Files are protected.'), { action: { label: tr('Bearbeiten erlauben', 'Allow editing'), run: () => setSafe(false) } });
  return false;
}
export const setSafe = (on: boolean) => attempt(async () => {
  app.safe = await api.settings.setSafeMode(on);
});

// ---- Files ----

export async function trash(ids: number[]): Promise<boolean> {
  if (!ids.length || !unlocked()) return false;
  if (ids.length > 1 && !(await overlay.confirm(tr('In den Papierkorb?', 'Move to recycle bin?'), tr(`${photos(ids.length)} kommen in den Windows-Papierkorb.`, `${photos(ids.length)} will go to the Windows recycle bin.`), tr('In den Papierkorb', 'Move to bin'), true))) return false;
  const result = await attempt(() => api.files.trash(ids));
  if (!result) return false;
  ids.forEach((id) => app.selected.delete(id));
  if (result.errors.length) fail(result.errors.slice(0, 3).map(foreign).join('\n'));
  else overlay.toast(tr(`${photos(result.trashed)} im Papierkorb`, `${photos(result.trashed)} in the recycle bin`));
  return result.trashed > 0;
}

export async function rename(image: T.ImageItem): Promise<void> {
  if (!unlocked()) return;
  const name = await overlay.prompt(tr('Bild umbenennen', 'Rename photo'), { value: image.filename, label: tr('Neuer Name', 'New name'), stem: true }, tr('Umbenennen', 'Rename'));
  if (!name || name === image.filename) return;
  const result = await attempt(() => api.files.rename(image.id, name));
  if (result) overlay.toast(tr(`Umbenannt in ${result.filename}`, `Renamed to ${result.filename}`), { action: undoAction() });
}

export async function undo(): Promise<void> {
  if (!unlocked()) return;
  const result = await attempt(() => api.files.undo());
  if (!result) return;
  if (result.errors.length) fail(result.errors.slice(0, 3).map(foreign).join('\n'));
  else overlay.toast(result.undone ? tr(`${result.undone} Aktion(en) rückgängig gemacht`, `${result.undone} action(s) undone`) : tr('Nichts zum Rückgängigmachen', 'Nothing to undo'));
}

export async function move(ids: number[], folder: string): Promise<void> {
  if (!ids.length || !unlocked()) return;
  await attempt(async () => {
    const check = await api.files.preflightMove(ids, folder);
    let actions: T.MoveAction[] = check.ready.map((r) => ({ image_id: r.image_id, resolution: 'move' }));
    if (check.conflicts.length) {
      const choice = await new Promise<T.MoveAction[] | null>((done) => (app.conflict = { check, done }));
      app.conflict = null;
      if (!choice) return;
      actions = [...actions, ...choice];
    }
    if (check.missing) fail(tr(`${check.missing} Dateien liegen nicht mehr auf der Platte`, `${check.missing} files are no longer on the disk`));
    if (!actions.length) return check.same_folder ? overlay.toast(tr('Alles liegt schon in diesem Ordner', 'Everything is already in this folder')) : undefined;
    const r = await api.files.executeMove(actions, folder);
    ids.forEach((id) => app.selected.delete(id));
    const parts = [
      r.moved && tr(`${r.moved} verschoben`, `${r.moved} moved`),
      r.replaced && tr(`${r.replaced} ersetzt`, `${r.replaced} replaced`),
      r.trashed && tr(`${r.trashed} Duplikate im Papierkorb`, `${r.trashed} duplicates binned`),
      r.skipped && tr(`${r.skipped} übersprungen`, `${r.skipped} skipped`),
      check.same_folder && tr(`${check.same_folder} schon dort`, `${check.same_folder} already there`)
    ].filter(Boolean);
    overlay.toast(`${parts.join(' · ')} → ${baseName(folder)}`, r.moved + r.replaced ? { action: undoAction() } : {});
    if (r.errors.length) fail(r.errors.slice(0, 3).map(foreign).join('\n'));
  });
}

export async function quickMove(digit: keyof T.QuickTargets, ids: number[]): Promise<void> {
  const folder = app.targets[digit];
  if (folder) return move(ids, folder);
  overlay.toast(tr(`Alt+${digit} hat noch keinen Zielordner.`, `Alt+${digit} has no target folder yet.`), { action: { label: tr('Festlegen', 'Set up'), run: () => (app.settings = 'folders') } });
}

export const copyFiles = (ids: number[]) => attempt(async () => {
  if (!ids.length) return;
  const { count } = await api.desktop.copyFiles(ids);
  overlay.toast(tr(`${photos(count)} kopiert, jetzt einfügen mit Strg+V`, `${photos(count)} copied, paste with Ctrl+V`));
});

// ---- Folders ----

export const addFolder = (path?: string) => attempt(async () => {
  const folder = path ?? (await api.desktop.pickFolder(tr('Ordner hinzufügen', 'Add folder')));
  if (!folder) return;
  const root = await api.library.addRoot(folder);
  overlay.toast(tr(`${root.label} wird eingelesen`, `Reading ${root.label}`));
});

export async function createFolder(parent: string): Promise<void> {
  if (!unlocked()) return;
  const name = await overlay.prompt(tr(`Neuer Ordner in ${baseName(parent)}`, `New folder in ${baseName(parent)}`), { value: '', label: tr('Name', 'Name') }, tr('Anlegen', 'Create'));
  if (name) await attempt(() => api.files.createFolder(parent, name));
}
export async function renameFolder(node: T.FolderNode): Promise<void> {
  if (!unlocked()) return;
  const name = await overlay.prompt(tr('Ordner umbenennen', 'Rename folder'), { value: baseName(node.path), label: tr('Neuer Name', 'New name') }, tr('Umbenennen', 'Rename'));
  if (!name || name === baseName(node.path)) return;
  const r = await attempt(() => api.files.renameFolder(node.path, name));
  if (!r) return;
  for (const tab of app.tabs) {
    if (same(tab.folder, r.old_path)) tab.folder = r.new_path;
    else if (tab.folder && inside(tab.folder, r.old_path)) tab.folder = r.new_path + tab.folder.slice(r.old_path.length);
  }
  await app.reload();
  overlay.toast(tr('Ordner umbenannt', 'Folder renamed'), { action: undoAction() });
}
export async function trashFolder(node: T.FolderNode): Promise<void> {
  if (!unlocked()) return;
  const ok = await overlay.confirm(tr(`„${node.name}“ in den Papierkorb?`, `Move “${node.name}” to the recycle bin?`), tr(`Der ganze Ordner mit ${photos(node.total_count)} und allen anderen Dateien darin kommt in den Windows-Papierkorb.`, `The whole folder with ${photos(node.total_count)} and every other file in it goes to the Windows recycle bin.`), tr('Ordner in den Papierkorb', 'Move folder to bin'), true);
  if (ok) await attempt(() => api.files.trashFolder(node.path));
}
export async function removeRoot(id: number, name: string): Promise<void> {
  if (await overlay.confirm(tr(`„${name}“ aus der Bibliothek entfernen?`, `Remove “${name}” from the library?`), tr('Die Dateien bleiben auf der Festplatte. Favoriten dieses Ordners gehen verloren.', 'Files stay on disk. Favourites of this folder are lost.'), tr('Entfernen', 'Remove'), true)) await attempt(() => api.library.removeRoot(id));
}

// ---- Groups and favourites ----

export const assign = (group: T.Collection, ids: number[], mode: 'add' | 'toggle' = 'toggle') => attempt(async () => {
  if (!ids.length) return;
  const r = await api.groups.assign(group.id, ids, mode);
  if (r.action === 'remove') overlay.toast(tr(`${r.removed} aus ${group.name} entfernt`, `${r.removed} removed from ${group.name}`));
  else overlay.toast(r.added ? `+${r.added} → ${group.name}` : tr(`Schon in ${group.name}`, `Already in ${group.name}`));
});
export const favorite = (ids: number[], on: boolean) => attempt(() => api.library.setFavorite(ids, on));
export async function deleteGroup(group: T.Collection): Promise<void> {
  if (!(await overlay.confirm(tr(`Gruppe „${group.name}“ löschen?`, `Delete group “${group.name}”?`), tr('Die Bilder selbst bleiben erhalten.', 'The photos themselves stay.'), tr('Löschen', 'Delete'), true))) return;
  await attempt(() => api.groups.remove(group.id));
  if (app.tab.collection_id === group.id) app.open({ view: 'home' });
}
export async function exportGroup(group: T.Collection, mode: 'copy' | 'move'): Promise<void> {
  if (mode === 'move' && !unlocked()) return;
  const folder = await attempt(() => api.desktop.pickFolder(tr(`Zielordner für ${group.name}`, `Target folder for ${group.name}`)));
  if (!folder) return;
  const r = await attempt(() => api.groups.exportTo(group.id, folder, mode));
  if (!r) return;
  overlay.toast(`${photos(r.done)} → ${baseName(folder)}`);
  if (r.errors.length) fail(r.errors.slice(0, 3).map(foreign).join('\n'));
}

// ---- Slideshow windows ----

export const slideshow = (patch: Partial<T.PipConfig> & { title: string }) => attempt(() => api.desktop.openPip({ interval_seconds: 5, mode: 'shuffle', ...patch }));
export const groupShow = (g: T.Collection) => slideshow({ title: g.name, collection_id: g.id, interval_seconds: g.interval_seconds, mode: g.mode, sort_by: g.sort_by, sort_order: g.sort_order });
export const folderShow = (folder: string) => slideshow({ title: baseName(folder), query: { view: 'folder', folder, recursive: true } });
export function currentShow(): unknown {
  const { tab } = app;
  const group = tab.view === 'collection' && !tab.q ? app.groups.find((g) => g.id === tab.collection_id) : undefined;
  if (group) return groupShow(group);
  if (!app.listing) return overlay.toast(tr('Öffne zuerst Bilder, einen Ordner oder eine Gruppe.', 'Open photos, a folder or a group first.'));
  const by = tab.sort_by ?? 'name';
  const plain = by === 'random' || by === 'recent';
  return slideshow({ title: app.title(tab), query: app.query(tab), mode: by === 'random' ? 'shuffle' : 'sorted', sort_by: plain ? 'name' : by, sort_order: tab.sort_order ?? 'asc' });
}

// ---- Photo frames ----

export const onFrame = (image: T.ImageItem, frameId = app.frame?.id) => image.aura_frames.some((f) => f.frame_id === frameId);

function frameReady(frameId?: string): string | null {
  if (!app.aura?.authenticated) {
    app.login = true;
    return null;
  }
  const id = frameId ?? app.frame?.id;
  if (!id) overlay.toast(tr('Kein Bilderrahmen gefunden', 'No photo frame found'), { error: true });
  return id ?? null;
}

export async function sendToFrame(ids: number[], opts: Partial<Omit<T.UploadRequest, 'image_ids'>> = {}): Promise<void> {
  const frame_id = frameReady(opts.frame_id);
  if (!frame_id || !ids.length) return;
  await attempt(async () => {
    if (ids.length > 10) {
      const p = await api.aura.preflight(frame_id, ids);
      const text = tr(
        `Neu: ${p.new_count}. Schon aktiv: ${p.already_selected}. Ausgeblendet: ${p.already_excluded}. Anderes Format als der Rahmen: ${p.orientation_mismatch}.`,
        `New: ${p.new_count}. Already active: ${p.already_selected}. Hidden: ${p.already_excluded}. Different orientation than the frame: ${p.orientation_mismatch}.`
      );
      if (!(await overlay.confirm(tr(`${photos(p.total)} an ${p.frame_name} senden?`, `Send ${photos(p.total)} to ${p.frame_name}?`), text, tr('Senden', 'Send')))) return;
    }
    const r = await api.aura.upload({ ...opts, frame_id, image_ids: ids });
    app.queue = r.queue;
    overlay.toast(r.beamed_directly ? tr('Wird jetzt auf dem Rahmen gezeigt', 'Now showing on the frame') : tr(`${photos(r.queued)} in der Warteschlange`, `${photos(r.queued)} queued`));
  });
}

export async function recall(ids: number[], frameId = app.frame?.id): Promise<void> {
  if (!frameId) return;
  const r = await attempt(() => api.aura.recallImages(frameId, ids));
  if (r) overlay.toast(tr(`${photos(r.removed_image_ids.length)} vom Rahmen geholt. Deine Dateien bleiben.`, `${photos(r.removed_image_ids.length)} taken off the frame. Your files stay.`));
}

/** One photo opens the crop editor, several go straight out, photos already there are taken back. */
export async function frameAction(images: T.ImageItem[], opts: { beam?: boolean; frameId?: string } = {}): Promise<void> {
  const frameId = frameReady(opts.frameId);
  const first = images[0];
  if (!frameId || !first) return;
  if (opts.beam) {
    if (onFrame(first, frameId)) return sendToFrame([first.id], { frame_id: frameId, beam_immediately: true });
    app.editor = { image: first, frameId, beam: true };
  } else if (images.every((i) => onFrame(i, frameId))) await recall(images.map((i) => i.id), frameId);
  else if (images.length === 1) app.editor = { image: first, frameId, beam: false };
  else await sendToFrame(images.map((i) => i.id), { frame_id: frameId });
}

export async function sendWithCaption(ids: number[], frameId?: string): Promise<void> {
  const caption = await overlay.prompt(tr('Bildunterschrift für alle', 'Caption for all'), { value: '', label: tr('Text', 'Text'), optional: true }, tr('Senden', 'Send'));
  if (caption !== null) await sendToFrame(ids, { ...(frameId ? { frame_id: frameId } : {}), caption: caption || null });
}

export async function syncGroup(group: T.Collection, mode: 'additive' | 'exclusive_scene', target?: string): Promise<void> {
  const frameId = frameReady(target);
  if (!frameId) return;
  if (mode === 'exclusive_scene' && !(await overlay.confirm(tr(`Nur noch „${group.name}“ zeigen?`, `Show only “${group.name}”?`), tr('Alle anderen Fotos auf dem Rahmen werden ausgeblendet. Du kannst sie jederzeit wieder einblenden.', 'Every other photo on the frame gets hidden. You can show them again at any time.'), tr('Nur diese zeigen', 'Show only these')))) return;
  const r = await attempt(() => api.aura.syncGroup(group.id, frameId, mode));
  if (r) overlay.toast(tr(`${r.queued_uploads} werden gesendet, ${r.reselected} wieder eingeblendet, ${r.excluded_others} ausgeblendet`, `${r.queued_uploads} sending, ${r.reselected} shown again, ${r.excluded_others} hidden`));
}

/** Official ways: prepared files for the web uploader, or mail drafts. */
export async function runExtension(extension: T.ExtensionInfo, ids: number[]): Promise<void> {
  const done = await attempt(() => api.extensions.run(extension.file, ids));
  if (done?.message) overlay.toast(done.message);
}

export async function exportForFrame(ids: number[], kind: 'web' | 'mail'): Promise<void> {
  let email = '';
  if (kind === 'mail') {
    const answer = await overlay.prompt(tr('E-Mail-Adresse des Rahmens', 'Email address of the frame'), { value: String(app.frame?.['email_address'] ?? ''), label: 'E-Mail', type: 'email' }, tr('Weiter', 'Next'));
    if (!answer) return;
    email = answer;
  }
  const folder = await attempt(() => api.desktop.pickFolder(tr('Wohin mit den fertigen Dateien?', 'Where should the prepared files go?')));
  if (!folder) return;
  const r = await attempt(() => (kind === 'web' ? api.aura.exportForWebUploader(ids, folder) : api.aura.exportMailDrafts(ids, folder, email)));
  if (!r) return;
  overlay.toast(tr(`${r.written} Dateien fertig`, `${r.written} files ready`), { action: { label: tr('Ordner öffnen', 'Open folder'), run: () => attempt(() => api.desktop.openPath(r.folder)) } });
  if (r.errors.length) fail(r.errors.slice(0, 3).map(foreign).join('\n'));
}
