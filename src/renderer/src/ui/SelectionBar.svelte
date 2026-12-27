<script lang="ts">
  import { ChevronDown, Columns2, Copy, FolderInput, Heart, MonitorPlay, Send, Trash2, Undo2, X } from '@lucide/svelte';
  import { assign, copyFiles, favorite, frameAction, move, onFrame, trash } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { drag } from '../lib/drag.svelte.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import { run } from '../lib/menus.ts';
  import { attempt, overlay } from '../lib/overlay.svelte.ts';

  const images = $derived(app.items.filter((i) => app.selected.has(i.id)));
  const back = $derived(images.length === app.selected.size && images.length > 0 && images.every((i) => onFrame(i)));
  /** Select-all can reach beyond the loaded tiles, so ask for the rest. */
  const all = () => (images.length === app.selected.size ? Promise.resolve(images) : api.library.imagesByIds(app.picked()));
  const groups = (e: MouseEvent) => overlay.openMenu(e, app.groups.map((g) => ({ label: g.name, color: g.color, ...(g.hotkey ? { hint: tr(`Strg+${g.hotkey}`, `Ctrl+${g.hotkey}`) } : {}), action: () => assign(g, app.picked()) })));
  async function pickTarget() {
    const folder = await attempt(() => api.desktop.pickFolder(tr('Verschieben nach', 'Move to')));
    if (folder) await move(app.picked(), folder);
  }
</script>

<div class="bar" role="toolbar" aria-label={tr('Auswahl', 'Selection')}>
  <strong>{tr(`${num(app.selected.size)} ausgewählt`, `${num(app.selected.size)} selected`)}</strong>
  <span class="sep"></span>
  {#each app.groups.filter((g) => g.hotkey).slice(0, 5) as g (g.id)}
    <button class="btn small" onclick={() => assign(g, app.picked())} title={tr(`${g.name} (Strg+${g.hotkey})`, `${g.name} (Ctrl+${g.hotkey})`)}><i style:background={g.color}></i><span class="cut">{g.name}</span></button>
  {/each}
  <button class="btn small" onclick={groups} disabled={!app.groups.length}>{tr('Gruppe', 'Group')}<ChevronDown size={13} /></button>
  <span class="sep"></span>
  <button class="icon" onclick={() => favorite(app.picked(), true)} title={tr('Zu Favoriten', 'Add to favourites')} aria-label={tr('Zu Favoriten', 'Add to favourites')}><Heart size={17} /></button>
  {#if app.selected.size >= 2 && app.selected.size <= 4}<button class="icon" onclick={() => run(async () => (app.compare = await all()))} title={tr('Vergleichen (C)', 'Compare (C)')} aria-label={tr('Vergleichen', 'Compare')}><Columns2 size={17} /></button>{/if}
  <button class="icon" onclick={pickTarget} title={tr('In Ordner verschieben', 'Move to folder')} aria-label={tr('In Ordner verschieben', 'Move to folder')}><FolderInput size={17} /></button>
  <button class="icon" onpointerdown={(e) => images[0] && drag.start(e, () => ({ kind: 'images', ids: app.picked(), cover: images[0]!, folders: [] }), { out: true })} onclick={() => copyFiles(app.picked())} title={tr('Klick: Dateien kopieren. Ziehen: in andere Programme', 'Click: copy files. Drag: to other apps')} aria-label={tr('Dateien kopieren', 'Copy files')}><Copy size={17} /></button>
  <button class="icon" onclick={() => run(async () => frameAction(await all()))} title={back ? tr('Vom Rahmen zurückholen (A)', 'Take off the frame (A)') : tr('An Rahmen senden (A)', 'Send to frame (A)')} aria-label={back ? tr('Vom Rahmen zurückholen', 'Take off the frame') : tr('An Rahmen senden', 'Send to frame')}>{#if back}<Undo2 size={17} />{:else}<Send size={17} />{/if}</button>
  {#if app.frames.length}<button class="icon" onclick={() => run(async () => frameAction((await all()).slice(0, 1), { beam: true }))} title={tr('Erstes Bild jetzt auf dem Rahmen zeigen', 'Show the first photo on the frame now')} aria-label={tr('Jetzt auf dem Rahmen zeigen', 'Show on the frame now')}><MonitorPlay size={17} /></button>{/if}
  <button class="icon danger" onclick={() => trash(app.picked())} title={tr('In den Papierkorb (Entf)', 'Move to recycle bin (Del)')} aria-label={tr('In den Papierkorb', 'Move to recycle bin')}><Trash2 size={17} /></button>
  <span class="sep"></span>
  <button class="icon" onclick={() => app.selected.clear()} title={tr('Auswahl aufheben (Esc)', 'Clear selection (Esc)')} aria-label={tr('Auswahl aufheben', 'Clear selection')}><X size={17} /></button>
</div>

<style>
  .bar { position: absolute; bottom: 18px; left: 50%; z-index: 20; display: flex; align-items: center; gap: 4px; max-width: calc(100% - 32px); padding: 6px 8px 6px 16px; border: 1px solid var(--line-strong); border-radius: 12px; background: var(--panel); box-shadow: var(--shadow); transform: translateX(-50%); white-space: nowrap; }
  .sep { width: 1px; height: 20px; margin: 0 6px; background: var(--line-strong); }
  i { width: 9px; height: 9px; border-radius: 50%; }
  .btn .cut { max-width: 90px; }
  .danger { color: var(--danger); }
</style>
