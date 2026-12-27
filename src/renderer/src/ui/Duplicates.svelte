<script lang="ts">
  import { Columns2, FolderOpen } from '@lucide/svelte';
  import type { DuplicateGroup } from '@shared/types.ts';
  import { SvelteSet } from 'svelte/reactivity';
  import { trash } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api, media, on } from '../lib/bridge.ts';
  import { bytes, date, num, photos, tr } from '../lib/i18n.svelte.ts';
  import { imageMenu, run } from '../lib/menus.ts';
  import { attempt } from '../lib/overlay.svelte.ts';
  import { onMount } from 'svelte';

  let similar = $state(true);
  let shown = $state(60);
  const drop = new SvelteSet<number>();
  const status = $derived(app.duplicates);
  const groups = $derived((status?.groups ?? []).filter((g) => g.items.length > 1));
  const saving = $derived(groups.flatMap((g) => g.items).filter((i) => drop.has(i.id)).reduce((s, i) => s + i.size_bytes, 0));
  onMount(() => {
    const load = () => void attempt(async () => (app.duplicates = await api.duplicates.status()));
    load();
    return on('library-changed', load);
  });
  const start = () => run(async () => { drop.clear(); shown = 60; app.duplicates = await api.duplicates.start({ similar }); });
  // Only identical files are marked in bulk. Similar photos are a decision for a person.
  const mark = () => groups.filter((g) => g.kind === 'exact').forEach((g) => g.items.slice(1).forEach((i) => drop.add(i.id)));
  const whole = (g: DuplicateGroup) => g.items.every((i) => drop.has(i.id));
  async function bin() {
    if (await trash([...drop])) drop.clear();
  }
</script>

<div class="page">
  <section class="row wrap bar">
    <button class="btn primary" onclick={start} disabled={status?.running}>{groups.length ? tr('Erneut suchen', 'Search again') : tr('Duplikate suchen', 'Find duplicates')}</button>
    <label class="check"><input type="checkbox" bind:checked={similar} disabled={status?.running} />{tr('Auch ähnliche Bilder (andere Größe oder Komprimierung)', 'Also similar photos (other size or compression)')}</label>
    <span class="grow"></span>
    {#if groups.some((g) => g.kind === 'exact')}<button class="btn" onclick={mark}>{tr('Identische markieren, bestes behalten', 'Mark identical, keep the best')}</button>{/if}
    {#if drop.size}<button class="btn" onclick={() => drop.clear()}>{tr('Markierung aufheben', 'Clear marks')}</button><button class="btn danger" onclick={bin}>{tr(`${num(drop.size)} in den Papierkorb (${bytes(saving)})`, `Move ${num(drop.size)} to recycle bin (${bytes(saving)})`)}</button>{/if}
  </section>
  {#if status?.running}<div class="row"><progress class="grow" value={status.done} max={status.total || 1}></progress><span class="muted">{num(status.done)} / {num(status.total)}</span><button class="btn small" onclick={() => run(() => api.duplicates.stop())}>{tr('Stopp', 'Stop')}</button></div>{/if}
  {#if status?.error}<p style="color:var(--danger)">{status.error}</p>{/if}

  {#each groups.slice(0, shown) as g (g.items[0]!.id + g.kind)}
    <section class="group">
      <header><h3 class="grow">{g.kind === 'exact' ? tr('Identische Dateien', 'Identical files') : tr('Ähnliche Bilder', 'Similar photos')} <span class="muted">{photos(g.items.length)}</span></h3>{#if whole(g)}<span class="warn">{tr('Alle markiert, es bliebe keines übrig', 'All marked, none would remain')}</span>{/if}<button class="btn small" onclick={() => (app.compare = g.items.slice(0, 4))}><Columns2 size={14} />{tr('Vergleichen', 'Compare')}</button></header>
      <div class="items">
        {#each g.items as i, n (i.id)}
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class={['item', { drop: drop.has(i.id) }]} oncontextmenu={(e) => imageMenu(e, i)}>
            <button class="pic" onclick={() => app.view(i.id)} aria-label={tr(`${i.filename} groß ansehen`, `View ${i.filename} large`)}><img src={media.thumb(i)} alt="" loading="lazy" /></button>
            <strong class="cut" title={i.path}>{i.filename}</strong>
            <span class="muted">{i.width} × {i.height} · {bytes(i.size_bytes)}</span><span class="muted">{date(i.mtime)}</span>
            <span class="faint cut" title={i.folder_path}>{i.folder_path}</span>
            <div class="row"><label class="check grow"><input type="checkbox" checked={drop.has(i.id)} onchange={() => (drop.has(i.id) ? drop.delete(i.id) : drop.add(i.id))} />{tr('Wegwerfen', 'Discard')}</label>{#if n === 0}<span class="best">{tr('Beste Fassung', 'Best version')}</span>{/if}<button class="icon small" onclick={() => run(() => api.desktop.reveal(i.id))} aria-label={tr('Im Explorer zeigen', 'Show in Explorer')} title={tr('Im Explorer zeigen', 'Show in Explorer')}><FolderOpen size={14} /></button></div>
          </div>
        {/each}
      </div>
    </section>
  {/each}
  {#if groups.length > shown}<button class="btn" onclick={() => (shown += 60)}>{tr(`Weitere anzeigen (${groups.length - shown})`, `Show more (${groups.length - shown})`)}</button>{/if}
  {#if !groups.length && !status?.running}<div class="empty"><p>{status?.finished_at ? tr('Keine Duplikate gefunden.', 'No duplicates found.') : tr('Findet gleiche und ähnliche Bilder in allen Ordnern. Gelöscht wird nur, was du selbst markierst.', 'Finds identical and similar photos in all folders. Only what you mark yourself is removed.')}</p></div>{/if}
</div>

<style>
  .page { display: grid; align-content: start; gap: 18px; height: 100%; padding: 18px 24px 40px; overflow: auto; }
  .group { padding-top: 14px; border-top: 1px solid var(--line); }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
  .items { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px; }
  .item { display: grid; gap: 2px; min-width: 0; }
  .pic { height: 150px; margin-bottom: 6px; padding: 0; border: 0; border-radius: 6px; background: var(--raised); overflow: hidden; }
  .pic img { width: 100%; height: 100%; object-fit: contain; }
  .drop .pic { opacity: 0.35; }
  .best { color: var(--ok); font-weight: 600; }
  .warn { color: var(--danger); }
  progress { accent-color: var(--accent); }
</style>
