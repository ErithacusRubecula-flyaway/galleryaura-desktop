<script lang="ts">
  import { Check, FileOutput, Heart } from '@lucide/svelte';
  import type { ImageItem } from '@shared/types.ts';
  import { tick, untrack } from 'svelte';
  import { addFolder, copyFiles, favorite, onFrame } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { media } from '../lib/bridge.ts';
  import { drag } from '../lib/drag.svelte.ts';
  import { num, photos, tr } from '../lib/i18n.svelte.ts';
  import { arrange } from '../lib/layout.ts';
  import { imageMenu } from '../lib/menus.ts';
  import SelectionBar from './SelectionBar.svelte';

  let view = $state<HTMLElement>();
  let width = $state(0);
  let height = $state(0);
  let top = $state(0);
  let lasso = $state.raw<{ x: number; y: number; w: number; h: number } | null>(null);

  const PAD = 16;
  const plan = $derived(arrange(app.items, Math.max(0, width - PAD * 2), app.size, app.layout));
  const visible = $derived.by(() => {
    const from = top - 700, to = top + height + 700;
    const out: { item: ImageItem; x: number; y: number; w: number; h: number }[] = [];
    plan.cells.forEach((c, n) => { if (c.y + c.h > from && c.y < to) out.push({ item: app.items[n]!, ...c }); });
    return out;
  });
  const colors = $derived(new Map(app.groups.map((g) => [g.id, g])));

  $effect(() => {
    if (plan.height - top - height < 1800 && !app.loading && app.items.length < app.total) untrack(() => void app.more());
  });

  // Restore the scroll position once the first page of a tab is there.
  let restored = -1;
  $effect(() => {
    void app.active;
    if (!app.items.length || !view) return;
    untrack(() => {
      const { key, scroll } = app.tab;
      if (restored === key) return;
      restored = key;
      anchor = null;
      requestAnimationFrame(() => view?.scrollTo({ top: scroll ?? 0 }));
    });
  });
  // Bring the last viewed photo back into sight when the viewer closes.
  let last: { id: number; index: number } | null = null;
  $effect(() => {
    if (app.viewer) last = { id: app.viewer.ids[app.viewer.index]!, index: app.viewer.index };
    else if (last) {
      const { id, index } = last;
      last = null;
      void untrack(() => reveal(id, index));
    }
  });
  async function reveal(id: number, index: number) {
    await app.loadTo(index);
    await tick();
    const c = plan.cells[app.items.findIndex((i) => i.id === id)];
    if (c && view && (c.y + PAD < view.scrollTop || c.y + c.h + PAD > view.scrollTop + view.clientHeight)) view.scrollTo({ top: c.y - view.clientHeight / 3 });
  }
  // The topmost photo stays in place when size, layout or window width change.
  let anchor: { id: number; offset: number } | null = null;
  let held = -1;
  $effect(() => {
    void [app.size, app.layout, width];
    untrack(() => {
      const c = anchor && view ? plan.cells[app.items.findIndex((i) => i.id === anchor!.id)] : undefined;
      if (!c || !view) return;
      view.scrollTop = c.y - anchor!.offset;
      held = view.scrollTop;
    });
  });
  function scrolled() {
    top = view!.scrollTop;
    // While a tab is being switched the list is empty for a moment and jumps to 0.
    if (!app.items.length || restored !== app.tab.key) return;
    app.tab.scroll = top;
    app.saveSession();
    if (Math.abs(top - held) < 2) return;
    held = -1;
    const n = plan.cells.findIndex((c) => c.y + c.h + PAD > top);
    anchor = n < 0 || top < PAD ? null : { id: app.items[n]!.id, offset: plan.cells[n]!.y - top };
  }

  function click(event: MouseEvent, item: ImageItem) {
    if (event.shiftKey) app.range(item.id);
    else if (event.ctrlKey || app.selected.size) app.toggle(item.id);
    else void app.view(item.id);
  }
  const payload = (item: ImageItem) => {
    const ids = app.selected.has(item.id) ? app.picked() : [item.id];
    const chosen = new Set(ids);
    return { kind: 'images' as const, ids, cover: item, folders: app.items.filter((i) => chosen.has(i.id)).map((i) => i.folder_path) };
  };

  function startLasso(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('.tile, button') || event.offsetX > view!.clientWidth) return;
    const box = view!.getBoundingClientRect();
    const at = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - box.left, y: e.clientY - box.top + view!.scrollTop });
    const from = at(event);
    const before = event.ctrlKey ? [...app.selected] : [];
    let last: PointerEvent = event;
    const update = () => {
      const p = at(last);
      const area = { x: Math.min(p.x, from.x), y: Math.min(p.y, from.y), w: Math.abs(p.x - from.x), h: Math.abs(p.y - from.y) };
      if (!lasso && Math.hypot(area.w, area.h) < 6) return;
      lasso = area;
      app.selected.clear();
      before.forEach((id) => app.selected.add(id));
      plan.cells.forEach((c, n) => {
        if (c.x + PAD < area.x + area.w && c.x + PAD + c.w > area.x && c.y + PAD < area.y + area.h && c.y + PAD + c.h > area.y) app.selected.add(app.items[n]!.id);
      });
    };
    // Keeps scrolling while the pointer rests at the edge.
    const roll = setInterval(() => {
      if (!lasso) return;
      const d = last.clientY < box.top + 30 ? -18 : last.clientY > box.bottom - 30 ? 18 : 0;
      if (d) { view!.scrollTop += d; update(); }
    }, 16);
    const onMove = (e: PointerEvent) => { last = e; update(); };
    const stop = () => {
      clearInterval(roll);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('blur', stop);
      if (!lasso && !event.ctrlKey) app.selected.clear();
      lasso = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('blur', stop);
  }

  const empty = $derived.by(() => {
    const t = app.tab;
    if (!app.tree.length) return tr('Noch keine Ordner in der Bibliothek.', 'No folders in the library yet.');
    if (t.q) return tr(`Kein Treffer für „${t.q}“.`, `No match for “${t.q}”.`);
    if (t.orientation || t.aura_filter || t.min_edge) return tr('Kein Bild passt zu diesen Filtern.', 'No photo matches these filters.');
    if (t.view === 'collection') return tr('Diese Gruppe ist leer. Ziehe Bilder darauf oder nutze ihre Zifferntaste.', 'This group is empty. Drop photos on it or use its number key.');
    if (t.view === 'favorites') return tr('Noch keine Favoriten. Ein Klick auf das Herz genügt.', 'No favourites yet. One click on the heart is enough.');
    if (t.view === 'recent') return tr('Noch nichts angesehen.', 'Nothing viewed yet.');
    if (t.view === 'unsorted') return tr('Alles ist einsortiert.', 'Everything is sorted.');
    return tr('Hier liegen keine Bilder.', 'There are no photos here.');
  });
</script>

<div class="wrap">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="view" bind:this={view} bind:clientWidth={width} bind:clientHeight={height} onscroll={scrolled} onpointerdown={startLasso}>
    {#if app.items.length}
      <div class="canvas" style:height="{plan.height + PAD * 2}px">
        {#each visible as { item, x, y, w, h } (item.id)}
          {const on = $derived(app.selected.has(item.id))}
          <div class={['tile', { on, any: app.selected.size }]} style:transform="translate({x + PAD}px, {y + PAD}px)" style:width="{w}px" style:height="{h}px" data-id={item.id} oncontextmenu={(e) => imageMenu(e, item)}>
            <button class="photo" onclick={(e) => click(e, item)} ondblclick={() => app.view(item.id)} onpointerdown={(e) => drag.start(e, () => payload(item))} aria-label={item.filename}>
              <img src={media.thumb(item)} alt="" loading="lazy" draggable="false" />
            </button>
            <button class="pick" onclick={(e) => (e.shiftKey ? app.range(item.id) : app.toggle(item.id))} role="checkbox" aria-checked={on} aria-label={tr(`${item.filename} auswählen`, `Select ${item.filename}`)}>{#if on}<Check size={14} strokeWidth={3} />{/if}</button>
            <button class={['heart', { fav: item.is_favorite }]} onclick={() => favorite([item.id], !item.is_favorite)} aria-pressed={!!item.is_favorite} aria-label={tr('Favorit', 'Favourite')} title={tr('Favorit', 'Favourite')}><Heart size={16} fill={item.is_favorite ? 'currentColor' : 'none'} /></button>
            <button class="out" onpointerdown={(e) => drag.start(e, () => payload(item), { out: true, onClick: () => copyFiles(payload(item).ids) })} onkeydown={(e) => e.key === 'Enter' && copyFiles([item.id])} aria-label={tr('Datei herausziehen oder kopieren', 'Drag file out or copy')} title={tr('Ziehen: Datei in andere Programme kopieren. Klick: in die Zwischenablage', 'Drag: copy file to other apps. Click: to the clipboard')}><FileOutput size={15} /></button>
            <div class="info"><span class="cut">{item.filename}</span><small>{item.width ? `${item.width} × ${item.height}` : item.ext.slice(1).toUpperCase()}</small></div>
            <div class="marks">
              {#each item.collection_ids.slice(0, 5) as id}{#if colors.get(id)}<i style:background={colors.get(id)!.color} title={colors.get(id)!.name}></i>{/if}{/each}
              {#if item.aura_frames.length}<b class={{ off: !onFrame(item) && item.aura_frames.every((f) => f.state === 'excluded') }} title={item.aura_frames.map((f) => f.frame_name + (f.state === 'excluded' ? tr(' (ausgeblendet)', ' (hidden)') : '')).join(', ')}>{tr('Rahmen', 'Frame')}</b>{/if}
            </div>
          </div>
        {/each}
        {#if lasso}<div class="lasso" style:left="{lasso.x}px" style:top="{lasso.y}px" style:width="{lasso.w}px" style:height="{lasso.h}px"></div>{/if}
      </div>
      <p class="end faint">{app.items.length < app.total ? tr(`${num(app.items.length)} von ${photos(app.total)}`, `${num(app.items.length)} of ${photos(app.total)}`) : photos(app.total)}</p>
    {:else if app.loading}<p class="empty">{tr('Lade Bilder', 'Loading photos')}</p>
    {:else}<div class="empty"><p>{empty}</p>{#if !app.tree.length}<button class="btn primary" onclick={() => addFolder()}>{tr('Ordner hinzufügen', 'Add folder')}</button>{/if}</div>{/if}
  </div>
  {#if app.selected.size}<SelectionBar />{/if}
</div>

<style>
  .wrap { position: relative; min-height: 0; }
  .view { scrollbar-gutter: stable; position: relative; height: 100%; overflow: auto; overflow-anchor: none; }
  .canvas { position: relative; }
  .tile { position: absolute; border-radius: 6px; background: var(--raised); contain: layout style; }
  .photo { display: block; width: 100%; height: 100%; padding: 0; border: 0; border-radius: inherit; background: none; overflow: hidden; }
  .photo:focus-visible { outline-offset: 2px; }
  img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .tile.on::after { content: ''; position: absolute; inset: 0; border: 3px solid var(--accent); border-radius: inherit; pointer-events: none; }
  .pick, .heart, .out { position: absolute; display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: rgb(0 0 0 / 0.55); color: #fff; opacity: 0; }
  .pick { top: 7px; left: 7px; width: 24px; height: 24px; border: 2px solid #fff; }
  .heart { top: 5px; right: 5px; }
  .out { top: 37px; right: 5px; cursor: grab; }
  .tile:hover :is(.pick, .heart, .out), .tile:focus-within :is(.pick, .heart, .out), .tile.any .pick, .heart.fav { opacity: 1; }
  .on .pick { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
  .heart.fav { color: #ff7d8a; }
  .info { position: absolute; right: 0; bottom: 0; left: 0; display: grid; padding: 22px 9px 7px; border-radius: 0 0 6px 6px; background: linear-gradient(transparent, rgb(0 0 0 / 0.78)); color: #fff; font-size: 12px; opacity: 0; pointer-events: none; }
  .tile:hover .info, .tile:focus-within .info { opacity: 1; }
  .marks { position: absolute; bottom: 7px; left: 8px; display: flex; align-items: center; gap: 4px; }
  .tile:hover .marks, .tile:focus-within .marks { bottom: 44px; }
  .marks i { width: 11px; height: 11px; border: 2px solid #fff; border-radius: 50%; }
  .marks b { padding: 1px 6px; border-radius: 4px; background: #e8a33d; color: #1d1405; font-size: 11px; font-weight: 600; }
  .marks b.off { background: rgb(0 0 0 / 0.65); color: #fff; }
  .lasso { position: absolute; border: 1px solid var(--accent); background: var(--accent-soft); pointer-events: none; }
  .end { padding: 0 0 72px; text-align: center; }
  .empty { height: 100%; }
</style>
