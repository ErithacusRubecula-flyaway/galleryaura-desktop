<script lang="ts">
  import { ChevronLeft, ChevronRight, Crop, Expand, FileOutput, FolderOpen, Heart, Info, MonitorPlay, PictureInPicture2, RotateCcw, RotateCw, Send, Trash2, Undo2, X } from '@lucide/svelte';
  import type { ImageItem } from '@shared/types.ts';
  import { onMount } from 'svelte';
  import { assign, copyFiles, favorite, folderShow, frameAction, onFrame, rename, trash } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api, media, on } from '../lib/bridge.ts';
  import { drag } from '../lib/drag.svelte.ts';
  import { frameRatio } from '../lib/frames.ts';
  import { bytes, date, num, tr } from '../lib/i18n.svelte.ts';
  import { imageMenu, run } from '../lib/menus.ts';
  import { attempt, overlay } from '../lib/overlay.svelte.ts';

  const cache = new Map<number, ImageItem>();
  const warm = new Map<number, HTMLImageElement>();
  let image = $state.raw<ImageItem | null>(null);
  let stage = $state<HTMLElement>();
  let W = $state(0), H = $state(0);
  let natural = $state.raw({ id: 0, w: 0, h: 0 });
  let broken = $state(false);
  let scale = $state(1), x = $state(0), y = $state(0), turn = $state(0);
  let info = $state(false), clean = $state(false), mask = $state(false);

  const viewer = $derived(app.viewer!);
  const id = $derived(viewer.ids[viewer.index]!);
  const side = $derived(turn % 180 !== 0);
  const size = $derived(natural.id === id ? natural : { w: image?.width ?? 0, h: image?.height ?? 0 });
  const fit = $derived(size.w && size.h ? Math.min(1, W / (side ? size.h : size.w), H / (side ? size.w : size.h)) : 1);
  const actual = $derived(1 / devicePixelRatio / fit);
  const sent = $derived(image ? onFrame(image) : false);
  const crop = $derived(frameRatio(app.frame));

  async function load(target: number) {
    const near = [-3, -2, -1, 0, 1, 2, 3].map((d) => viewer.ids[(viewer.index + d + viewer.ids.length) % viewer.ids.length]!);
    const missing = [...new Set(near)].filter((n) => !cache.has(n));
    if (missing.length) (await attempt(() => api.library.imagesByIds(missing)))?.forEach((i) => cache.set(i.id, i));
    if (target !== id) return;
    const found = cache.get(target);
    if (!found) return drop(target);
    image = found;
    for (const n of near) {
      if (warm.has(n)) continue;
      const img = new Image();
      img.src = media.image(n);
      warm.set(n, img);
    }
    for (const n of warm.keys()) if (warm.size > 28 && !near.includes(n)) warm.delete(n);
  }
  $effect(() => {
    const now = id;
    scale = 1; x = 0; y = 0; turn = 0; broken = false;
    void load(now);
    const t = setTimeout(() => void api.library.markViewed(now).catch(() => {}), 250);
    return () => clearTimeout(t);
  });
  onMount(() => {
    const again = () => { cache.clear(); void load(id); };
    const off = [on('library-changed', again), on('groups-changed', again)];
    stage?.focus();
    return () => {
      off.forEach((f) => f());
      // Viewing changed the history, so the counter and that view need fresh data.
      setTimeout(() => void attempt(() => Promise.all([app.loadSide(), app.tab.view === 'recent' ? app.refresh() : null])), 300);
    };
  });

  const close = () => (app.viewer = null);
  function drop(gone: number) {
    const ids = viewer.ids.filter((n) => n !== gone);
    if (!ids.length) return close();
    app.viewer = { ids, index: Math.min(viewer.index, ids.length - 1) };
  }
  const go = (step: number) => { viewer.index = (viewer.index + step + viewer.ids.length) % viewer.ids.length; };
  function zoom(next: number, at?: { x: number; y: number }) {
    next = Math.min(10, Math.max(0.25, next));
    if (Math.abs(next - 1) < 0.04) next = 1;
    const cx = at ? at.x - W / 2 : 0, cy = at ? at.y - H / 2 : 0;
    x = next <= 1 ? 0 : cx - ((cx - x) * next) / scale;
    y = next <= 1 ? 0 : cy - ((cy - y) * next) / scale;
    scale = next;
  }
  const original = () => (Math.abs(scale - actual) < 0.01 ? zoom(1) : zoom(actual));
  async function bin() {
    const gone = id;
    if (await trash([gone])) drop(gone);
  }
  const fav = () => image && favorite([image.id], !image.is_favorite);

  let locked = 0;
  function wheel(event: WheelEvent) {
    event.preventDefault();
    const box = stage!.getBoundingClientRect();
    if (event.ctrlKey) return zoom(Math.max(0.5, scale * (event.deltaY < 0 ? 1.18 : 1 / 1.18)), { x: event.clientX - box.left, y: event.clientY - box.top });
    if (event.timeStamp - locked < 35 || !event.deltaY) return;
    locked = event.timeStamp;
    go(event.deltaY > 0 ? 1 : -1);
  }
  function press(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    const { clientX: x0, clientY: y0 } = event;
    const from = { x, y };
    const current = image;
    const move = (e: PointerEvent) => {
      if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth - 1 || e.clientY >= innerHeight - 1) {
        stop();
        if (current) void drag.out([current.id]);
      } else if (scale > 1) { x = from.x + e.clientX - x0; y = from.y + e.clientY - y0; }
    };
    const up = (e: PointerEvent) => {
      stop();
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (scale > 1) return;
      if (Math.abs(dx) > 55 && Math.abs(dy) < 90) go(dx < 0 ? 1 : -1);
      else if (Math.hypot(dx, dy) < 5 && !(event.target as Element).closest('img')) close();
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('blur', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('blur', stop);
  }

  function key(event: KeyboardEvent) {
    if (app.modal || overlay.menu || event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    // Space and Enter belong to a focused button.
    if ((event.key === ' ' || event.key === 'Enter') && (event.target as Element).closest?.('button')) return;
    const table: Record<string, () => unknown> = {
      ArrowRight: () => go(1), ' ': () => go(1), ArrowLeft: () => go(-1), Backspace: () => go(-1),
      Home: () => (viewer.index = 0), End: () => (viewer.index = viewer.ids.length - 1),
      z: () => (viewer.index = Math.floor(Math.random() * viewer.ids.length)),
      '+': () => zoom(scale * 1.2), '=': () => zoom(scale * 1.2), '-': () => zoom(scale / 1.2),
      '1': original, '0': () => { zoom(1); turn = 0; }, '*': () => { zoom(1); turn = 0; },
      r: () => (turn += 90), l: () => (turn -= 90), i: () => (info = !info), h: () => (clean = !clean), v: fav,
      Delete: bin, F2: () => image && rename(image), a: () => image && frameAction([image], { beam: event.shiftKey }),
      p: () => image && folderShow(image.folder_path),
      Escape: () => (app.fullscreen ? run(() => api.desktop.exitFullscreen()) : close())
    };
    const action = table[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }
</script>

<svelte:window onkeydown={key} />

<div class={['box', { clean, info }]} role="dialog" aria-modal="true" aria-label={image?.filename ?? tr('Großansicht', 'Viewer')}>
  <header>
    <div class="name"><strong class="cut">{image?.filename ?? ''}</strong><span class="muted">{num(viewer.index + 1)} / {num(viewer.ids.length)}</span></div>
    <div class="chips">{#each app.groups.filter((g) => image?.collection_ids.includes(g.id)) as g (g.id)}<button class="btn small" onclick={() => image && assign(g, [image.id])} title={tr(`Aus ${g.name} entfernen`, `Remove from ${g.name}`)}><i style:background={g.color}></i>{g.name}{#if g.hotkey}<kbd>{g.hotkey}</kbd>{/if}</button>{/each}</div>
    <button class={['icon', { on: image?.is_favorite }]} onclick={fav} title={tr('Favorit (V)', 'Favourite (V)')} aria-label={tr('Favorit', 'Favourite')} aria-pressed={!!image?.is_favorite}><Heart size={18} fill={image?.is_favorite ? 'currentColor' : 'none'} /></button>
    <button class="icon" onclick={() => (turn -= 90)} title={tr('Ansicht nach links drehen (L)', 'Rotate view left (L)')} aria-label={tr('Nach links drehen', 'Rotate left')}><RotateCcw size={18} /></button>
    <button class="icon" onclick={() => (turn += 90)} title={tr('Ansicht nach rechts drehen (R)', 'Rotate view right (R)')} aria-label={tr('Nach rechts drehen', 'Rotate right')}><RotateCw size={18} /></button>
    <button class="btn small" onclick={original} title={tr('Originalgröße (1), einpassen (0)', 'Actual size (1), fit (0)')}>{num(Math.round((scale / actual) * 100))} %</button>
    <button class={['icon', { on: mask }]} onclick={() => (mask = !mask)} title={tr('Ausschnitt des Rahmens anzeigen', 'Show what the frame would crop')} aria-label={tr('Rahmenausschnitt', 'Frame crop')} aria-pressed={mask}><Crop size={18} /></button>
    <button class="btn small" onclick={() => image && frameAction([image])} title={tr('Taste A', 'Key A')}>{#if sent}<Undo2 size={15} />{tr('Vom Rahmen holen', 'Take off frame')}{:else}<Send size={15} />{tr('An Rahmen', 'To frame')}{/if}</button>
    {#if app.frames.length}<button class="icon" onclick={() => image && frameAction([image], { beam: true })} title={tr('Jetzt auf dem Rahmen zeigen (Umschalt+A)', 'Show on the frame now (Shift+A)')} aria-label={tr('Jetzt auf dem Rahmen zeigen', 'Show on the frame now')}><MonitorPlay size={18} /></button>{/if}
    <button class="icon" onclick={() => image && folderShow(image.folder_path)} title={tr('Ordner als Diashow (P)', 'Slideshow of this folder (P)')} aria-label={tr('Diashow', 'Slideshow')}><PictureInPicture2 size={18} /></button>
    <button class="icon" onpointerdown={(e) => image && drag.start(e, () => ({ kind: 'images', ids: [id], cover: image!, folders: [] }), { out: true })} onclick={() => copyFiles([id])} title={tr('Ziehen: Datei in andere Programme. Klick: kopieren', 'Drag: file to other apps. Click: copy')} aria-label={tr('Datei kopieren', 'Copy file')}><FileOutput size={18} /></button>
    <button class="icon" onclick={() => run(() => api.desktop.reveal(id))} title={tr('Im Explorer zeigen', 'Show in Explorer')} aria-label={tr('Im Explorer zeigen', 'Show in Explorer')}><FolderOpen size={18} /></button>
    <button class={['icon', { on: info }]} onclick={() => (info = !info)} title={tr('Info (I)', 'Info (I)')} aria-label="Info" aria-pressed={info}><Info size={18} /></button>
    <button class="icon" onclick={() => run(() => api.desktop.toggleFullscreen())} title={tr('Vollbild (F)', 'Full screen (F)')} aria-label={tr('Vollbild', 'Full screen')}><Expand size={18} /></button>
    <button class="icon danger" onclick={bin} title={tr('In den Papierkorb (Entf)', 'Move to recycle bin (Del)')} aria-label={tr('In den Papierkorb', 'Move to recycle bin')}><Trash2 size={18} /></button>
    <button class="icon" onclick={close} title={tr('Schließen (Esc)', 'Close (Esc)')} aria-label={tr('Schließen', 'Close')}><X size={20} /></button>
  </header>

  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_no_noninteractive_tabindex -->
  <div class="stage" tabindex="-1" bind:this={stage} bind:clientWidth={W} bind:clientHeight={H} onwheel={wheel} onpointerdown={press} oncontextmenu={(e) => image && imageMenu(e, image)}
    ondblclick={(e) => { if ((e.target as Element).closest('button')) return; const b = stage!.getBoundingClientRect(); zoom(scale === 1 ? 2.2 : 1, { x: e.clientX - b.left, y: e.clientY - b.top }); }}>
    {#key id}
      <img src={media.image(id)} alt={image?.filename ?? ''} draggable="false" class={{ grab: scale > 1 }} hidden={broken}
        onload={(e) => (natural = { id, w: (e.currentTarget as HTMLImageElement).naturalWidth, h: (e.currentTarget as HTMLImageElement).naturalHeight })} onerror={() => (broken = true)}
        style:width="{size.w * fit}px" style:height="{size.h * fit}px" style:transform="translate(-50%, -50%) translate({x}px, {y}px) rotate({turn}deg) scale({scale})" />
    {/key}
    {#if broken}<p class="broken">{tr('Dieses Bild lässt sich nicht öffnen.', 'This photo cannot be opened.')}</p>{/if}
    {#if mask}<div class="mask" style:aspect-ratio={crop.ratio} style={crop.ratio > W / H ? 'width:78%' : 'height:78%'}><span>{app.frame?.name ?? tr('Rahmen', 'Frame')} · {crop.label}</span></div>{/if}
    {#if viewer.ids.length > 1}
      <button class="nav prev" onclick={() => go(-1)} aria-label={tr('Vorheriges Bild', 'Previous photo')}><ChevronLeft size={30} /></button>
      <button class="nav next" onclick={() => go(1)} aria-label={tr('Nächstes Bild', 'Next photo')}><ChevronRight size={30} /></button>
    {/if}
  </div>

  {#if info && image}
    <aside>
      <h2>Info</h2>
      <dl>
        <dt>{tr('Datei', 'File')}</dt><dd>{image.filename}</dd>
        <dt>{tr('Auflösung', 'Resolution')}</dt><dd>{image.width} × {image.height}</dd>
        <dt>{tr('Größe', 'Size')}</dt><dd>{bytes(image.size_bytes)}</dd>
        <dt>{tr('Geändert', 'Modified')}</dt><dd>{date(image.mtime)}</dd>
        <dt>{tr('Erstellt', 'Created')}</dt><dd>{date(image.ctime)}</dd>
        <dt>{tr('Gruppen', 'Groups')}</dt><dd>{app.groups.filter((g) => image!.collection_ids.includes(g.id)).map((g) => g.name).join(', ') || '–'}</dd>
        <dt>{tr('Rahmen', 'Frames')}</dt><dd>{image.aura_frames.map((f) => f.frame_name + (f.state === 'excluded' ? tr(' (ausgeblendet)', ' (hidden)') : '')).join(', ') || '–'}</dd>
        <dt>{tr('Ordner', 'Folder')}</dt><dd>{image.folder_path}</dd>
      </dl>
    </aside>
  {/if}
  <footer><span class="cut grow">{image?.path ?? ''}</span>{#if image}<span>{image.width} × {image.height} · {bytes(image.size_bytes)} · {date(image.mtime)}</span>{/if}</footer>
</div>

<style>
  .box { position: fixed; inset: 0; z-index: 50; display: grid; grid-template: 'h h' 52px 's i' minmax(0, 1fr) 'f f' 30px / minmax(0, 1fr) auto; background: var(--bg); }
  .clean { grid-template-rows: 0 minmax(0, 1fr) 0; background: #000; }
  .clean :is(header, footer, .nav, aside) { display: none; }
  header { grid-area: h; display: flex; align-items: center; gap: 4px; padding: 0 12px 0 18px; }
  .name { display: flex; align-items: baseline; gap: 10px; min-width: 80px; white-space: nowrap; }
  .chips { display: flex; flex: 1; gap: 4px; min-width: 0; padding: 0 10px; overflow: hidden; }
  .chips i { width: 9px; height: 9px; border-radius: 50%; }
  .danger { color: var(--danger); }
  .stage { position: relative; grid-area: s; overflow: hidden; outline: 0; }
  .clean .stage { grid-area: 1 / 1 / 4 / 3; }
  img { position: absolute; top: 50%; left: 50%; max-width: none; }
  .grab { cursor: grab; }
  .nav { position: absolute; top: 50%; display: grid; place-items: center; width: 44px; height: 72px; padding: 0; border: 0; border-radius: 8px; background: rgb(0 0 0 / 0.45); color: #fff; opacity: 0; transform: translateY(-50%); }
  .stage:hover .nav, .nav:focus-visible { opacity: 1; }
  .prev { left: 14px; }
  .next { right: 14px; }
  .mask { position: absolute; top: 50%; left: 50%; border: 2px solid var(--accent); box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.6); pointer-events: none; transform: translate(-50%, -50%); }
  .mask span { position: absolute; top: 8px; left: 8px; padding: 2px 8px; border-radius: 4px; background: var(--accent); color: var(--on-accent); font-weight: 600; }
  .broken { display: grid; place-items: center; height: 100%; color: var(--muted); }
  aside { grid-area: i; width: 290px; padding: 18px 20px; border-left: 1px solid var(--line); background: var(--panel); overflow: auto; user-select: text; }
  dl { margin: 12px 0 0; }
  dt { color: var(--muted); font-size: 12px; }
  dd { margin: 0 0 12px; overflow-wrap: anywhere; }
  footer { grid-area: f; display: flex; align-items: center; gap: 16px; padding: 0 18px; color: var(--muted); font-size: 12px; white-space: nowrap; user-select: text; }
</style>
