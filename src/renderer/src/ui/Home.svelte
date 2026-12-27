<script lang="ts">
  import { Folder, FolderPlus, Play, Plus, X } from '@lucide/svelte';
  import type { ImageItem } from '@shared/types.ts';
  import { addFolder, groupShow } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api, media } from '../lib/bridge.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import { groupMenu, run } from '../lib/menus.ts';
  import { attempt } from '../lib/overlay.svelte.ts';

  let covers = $state.raw<Record<string, ImageItem[]>>({});
  $effect(() => {
    const roots = app.tree, groups = app.groups;
    void attempt(async () => {
      const entries = await Promise.all([
        ...roots.slice(0, 24).map(async (r) => [r.path, (await api.library.images({ view: 'folder', folder: r.path, sort_by: 'mtime', sort_order: 'desc', limit: 3 })).items] as const),
        ...groups.slice(0, 24).map(async (g) => [`g${g.id}`, (await api.library.images({ view: 'collection', collection_id: g.id, sort_by: 'mtime', sort_order: 'desc', limit: 3 })).items] as const)
      ]);
      covers = Object.fromEntries(entries);
    });
  });
</script>

{#snippet strip(key: string)}<span class="strip">{#each covers[key] ?? [] as i (i.id)}<img src={media.thumb(i)} alt="" />{:else}<Folder size={30} />{/each}</span>{/snippet}

<div class="home">
  {#if app.savedPips.length}
    <div class="note">
      <span class="grow">{tr('Beim letzten Mal waren Diashows offen: ', 'Slideshows were open last time: ')}<strong>{app.savedPips.slice(0, 4).map((p) => p.title).join(', ')}{app.savedPips.length > 4 ? tr(` und ${app.savedPips.length - 4} weitere`, ` and ${app.savedPips.length - 4} more`) : ''}</strong></span>
      <button class="btn small" onclick={() => run(async () => { await api.desktop.restorePips(); app.savedPips = []; })}>{tr('Wieder öffnen', 'Open again')}</button>
      <button class="icon small" onclick={() => run(async () => { await api.desktop.clearSavedPips(); app.savedPips = []; })} aria-label={tr('Verwerfen', 'Dismiss')}><X size={15} /></button>
    </div>
  {/if}

  {#if !app.tree.length}
    <section class="first">
      <h1>{tr('Welche Bilder möchtest du sehen?', 'Which photos do you want to see?')}</h1>
      <p class="muted">{tr('Füge einen Ordner hinzu oder ziehe ihn aus dem Explorer ins Fenster. Deine Dateien bleiben, wo sie sind, und verlassen den PC nicht.', 'Add a folder or drag one in from Explorer. Your files stay where they are and never leave this PC.')}</p>
      <button class="btn primary" onclick={() => addFolder()}><FolderPlus size={16} />{tr('Ordner hinzufügen', 'Add folder')}</button>
    </section>
  {:else}
    <section>
      <header><h2>{tr('Ordner', 'Folders')}</h2><button class="btn small" onclick={() => addFolder()}><FolderPlus size={14} />{tr('Ordner hinzufügen', 'Add folder')}</button></header>
      <div class="cards">{#each app.tree as r (r.path)}<button class="card" onclick={() => app.open({ view: 'folder', folder: r.path })} title={r.path}>{@render strip(r.path)}<span class="cap"><strong class="cut">{r.name}</strong><small>{num(r.total_count)}</small></span></button>{/each}</div>
    </section>
    <section>
      <header><h2>{tr('Gruppen', 'Groups')}</h2><button class="btn small" onclick={() => (app.groupForm = { id: null })}><Plus size={14} />{tr('Neue Gruppe', 'New group')}</button></header>
      {#if app.groups.length}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="cards">{#each app.groups as g (g.id)}<div class="card" oncontextmenu={(e) => groupMenu(e, g)}>
          <button class="cover" onclick={() => app.open({ view: 'collection', collection_id: g.id })} aria-label={g.name}>{@render strip(`g${g.id}`)}</button>
          <span class="cap"><i style:background={g.color}></i><strong class="cut">{g.name}</strong><small>{num(g.image_count)}</small>{#if g.hotkey}<kbd>{tr('Strg', 'Ctrl')}+{g.hotkey}</kbd>{/if}<button class="icon small" onclick={() => groupShow(g)} title={tr('Als Diashow starten', 'Start slideshow')} aria-label={tr(`${g.name} als Diashow`, `Slideshow of ${g.name}`)}><Play size={14} /></button></span>
        </div>{/each}</div>
      {:else}<p class="muted">{tr('Markiere Bilder und drücke Strg+1, um sie zu sammeln. Eine Gruppe kann auch ganze Ordner enthalten und als Diashow laufen.', 'Select photos and press Ctrl+1 to collect them. A group can also contain whole folders and run as a slideshow.')}</p>{/if}
    </section>
  {/if}
</div>

<style>
  .home { height: 100%; padding: 28px 32px 60px; overflow: auto; }
  section { margin-bottom: 36px; }
  header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
  .first { display: grid; justify-items: start; gap: 14px; max-width: 520px; margin: 12vh auto 0; }
  .first h1 { font-size: 26px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 14px; }
  .card { display: block; padding: 0; border: 1px solid var(--line); border-radius: 10px; background: var(--panel); overflow: hidden; text-align: left; }
  .card:hover { border-color: var(--line-strong); }
  .cover { display: block; width: 100%; padding: 0; border: 0; background: none; }
  .strip { display: grid; grid-template-columns: 2fr 1fr; grid-template-rows: 1fr 1fr; gap: 2px; height: 140px; background: var(--raised); color: var(--faint); }
  .strip img { width: 100%; height: 100%; min-height: 0; object-fit: cover; }
  .strip img:first-child { grid-row: 1 / 3; }
  .strip img:only-child { grid-column: 1 / 3; }
  .strip img:nth-child(2):last-child { grid-row: 1 / 3; }
  .strip > :global(svg) { grid-area: 1 / 1 / 3 / 3; margin: auto; }
  .cap { display: flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; }
  .cap strong { flex: 1; font-weight: 600; }
  .cap i { width: 10px; height: 10px; border-radius: 50%; }
  small { color: var(--muted); }
  .note { display: flex; align-items: center; gap: 10px; margin-bottom: 24px; padding: 10px 12px 10px 16px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel); }
</style>
