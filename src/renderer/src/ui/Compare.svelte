<script lang="ts">
  import { Heart, Trash2, X } from '@lucide/svelte';
  import { favorite, trash } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api, media, on } from '../lib/bridge.ts';
  import { bytes, date, num, tr } from '../lib/i18n.svelte.ts';
  import { attempt } from '../lib/overlay.svelte.ts';
  import { onMount } from 'svelte';

  let scale = $state(1), x = $state(0), y = $state(0);
  let root = $state<HTMLElement>();
  const images = $derived(app.compare!);
  const close = () => (app.compare = null);
  const best = $derived({ pixels: Math.max(...images.map((i) => i.width * i.height)), bytes: Math.max(...images.map((i) => i.size_bytes)) });
  onMount(() => {
    root?.focus();
    return on('library-changed', () => void attempt(async () => {
      const fresh = await api.library.imagesByIds(images.map((i) => i.id));
      app.compare = fresh.length > 1 ? fresh : null;
    }));
  });
  // All pictures zoom and pan together, relative to their own size, so the same detail stays in view.
  function wheel(event: WheelEvent) {
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const next = Math.min(12, Math.max(1, scale * (event.deltaY < 0 ? 1.2 : 1 / 1.2)));
    const cx = (event.clientX - box.left) / box.width - 0.5, cy = (event.clientY - box.top) / box.height - 0.5;
    x = next === 1 ? 0 : cx - ((cx - x) * next) / scale;
    y = next === 1 ? 0 : cy - ((cy - y) * next) / scale;
    scale = next;
  }
  function press(event: PointerEvent) {
    if (event.button !== 0 || scale === 1) return;
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const from = { x, y, cx: event.clientX, cy: event.clientY };
    const move = (e: PointerEvent) => { x = from.x + (e.clientX - from.cx) / box.width; y = from.y + (e.clientY - from.cy) / box.height; };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="compare" role="dialog" aria-modal="true" aria-label={tr('Vergleich', 'Compare')} tabindex="-1" bind:this={root} onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }}>
  <header><h2 class="grow">{tr('Vergleich', 'Compare')}</h2><span class="muted">{tr('Mausrad zoomt alle Bilder gemeinsam, Ziehen verschiebt.', 'Scroll zooms all photos together, drag to pan.')}</span>{#if scale > 1}<button class="btn small" onclick={() => { scale = 1; x = 0; y = 0; }}>{tr('Einpassen', 'Fit')}</button>{/if}<button class="icon" onclick={close} aria-label={tr('Schließen', 'Close')} title={tr('Schließen (Esc)', 'Close (Esc)')}><X size={20} /></button></header>
  <div class="grid" style:grid-template-columns="repeat({images.length === 4 ? 2 : images.length}, minmax(0, 1fr))">
    {#each images as i (i.id)}
      <figure>
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class={['pane', { grab: scale > 1 }]} onwheel={wheel} onpointerdown={press}><img src={media.image(i.id)} alt={i.filename} draggable="false" style:transform="translate({x * 100}%, {y * 100}%) scale({scale})" /></div>
        <figcaption>
          <div class="grow"><strong class="cut">{i.filename}</strong><span class="muted"><b class={{ best: i.width * i.height === best.pixels }}>{i.width} × {i.height}</b> · <b class={{ best: i.size_bytes === best.bytes }}>{bytes(i.size_bytes)}</b> · {date(i.mtime)}</span><span class="faint cut" title={i.folder_path}>{i.folder_path}</span></div>
          <button class={['icon', { on: i.is_favorite }]} onclick={() => favorite([i.id], !i.is_favorite)} aria-label={tr('Favorit', 'Favourite')} title={tr('Favorit', 'Favourite')}><Heart size={17} fill={i.is_favorite ? 'currentColor' : 'none'} /></button>
          <button class="btn small danger" onclick={() => trash([i.id])}><Trash2 size={14} />{tr('Papierkorb', 'Recycle bin')}</button>
        </figcaption>
      </figure>
    {/each}
  </div>
</div>

<style>
  .compare { position: fixed; inset: 0; z-index: 55; display: grid; grid-template-rows: 52px minmax(0, 1fr); background: var(--bg); outline: 0; }
  header { display: flex; align-items: center; gap: 12px; padding: 0 12px 0 20px; }
  .grid { display: grid; grid-auto-rows: minmax(0, 1fr); gap: 2px; min-height: 0; }
  figure { display: grid; grid-template-rows: minmax(0, 1fr) auto; margin: 0; min-height: 0; background: var(--panel); }
  .pane { min-height: 0; overflow: hidden; background: #000; }
  .grab { cursor: grab; }
  img { display: block; width: 100%; height: 100%; object-fit: contain; }
  figcaption { display: flex; align-items: center; gap: 8px; padding: 9px 12px; }
  figcaption div { display: grid; }
  b { font-weight: 400; }
  .best { color: var(--ok); font-weight: 600; }
</style>
