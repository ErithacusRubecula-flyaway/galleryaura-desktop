<script lang="ts">
  import { ArrowUpRight, ChevronLeft, ChevronRight, Contrast, Minus, Pause, Pin, Play, Plus, Trash2, X } from '@lucide/svelte';
  import type { Collection, ImageItem } from '@shared/types.ts';
  import { onMount } from 'svelte';
  import { api, media } from './lib/bridge.ts';
  import { i18n, num, tr } from './lib/i18n.svelte.ts';

  const STEPS = [1, 2, 3, 5, 8, 10, 15, 20, 30, 60];
  let title = $state('');
  let items = $state.raw<ImageItem[]>([]);
  let index = $state(0);
  let seconds = $state(5);
  let playing = $state(true), blur = $state(true), top = $state(true), bars = $state(false), loaded = $state(false);
  let progress = $state(0);
  let toast = $state.raw<{ text: string; color?: string } | null>(null);
  let groups: Collection[] = [];
  let shown = 0, hide: ReturnType<typeof setTimeout> | undefined, fade: ReturnType<typeof setTimeout> | undefined, wheelAt = 0;
  const image = $derived(items[index]);

  function say(text: string, color?: string) {
    toast = { text, ...(color ? { color } : {}) };
    clearTimeout(fade);
    fade = setTimeout(() => (toast = null), 2200);
  }
  const attempt = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { say(e instanceof Error ? e.message : String(e)); } };
  const go = (step: number) => { if (items.length) index = (index + step + items.length) % items.length; shown = performance.now(); progress = 0; };
  function awake() { bars = true; clearTimeout(hide); hide = setTimeout(() => (bars = false), 2600); }
  function tempo(d: number) {
    if (d > 0) seconds = STEPS.find((s) => s > seconds) ?? Math.min(300, seconds + 10);
    else seconds = seconds > 60 ? Math.max(60, seconds - 10) : ([...STEPS].reverse().find((s) => s < seconds) ?? Math.max(0.5, seconds - 0.5));
    void attempt(() => api.pip.setInterval(seconds));
  }
  const bin = () => image && attempt(async () => {
    const gone = image!.id;
    const r = await api.files.trash([gone]);
    if (r.errors.length) return say(r.errors[0]!);
    items = items.filter((i) => i.id !== gone);
    if (index >= items.length) index = 0;
    say(tr('Im Papierkorb', 'In the recycle bin'));
  });
  const assign = (digit: string) => image && attempt(async () => {
    groups = await api.groups.list();
    const group = groups.find((g) => g.hotkey === digit);
    if (!group) return say(tr(`Strg+${digit} ist frei`, `Ctrl+${digit} is free`));
    const r = await api.groups.assign(group.id, [image!.id], 'toggle');
    say(r.action === 'remove' ? tr(`Aus ${group.name} entfernt`, `Removed from ${group.name}`) : `+ ${group.name}`, group.color);
  });

  onMount(() => {
    void attempt(async () => {
      const ui = await api.settings.getUi();
      if (ui['lang'] === 'de' || ui['lang'] === 'en') i18n.lang = ui['lang'];
      const config = await api.pip.config();
      ({ title, items } = config);
      seconds = config.interval_seconds;
      document.title = title;
      loaded = true;
      shown = performance.now();
    });
    // Clock based, so a throttled background window still keeps time.
    const tick = setInterval(() => {
      if (!playing || items.length < 2) return void (shown = performance.now() - progress * seconds * 1000);
      progress = Math.min(1, (performance.now() - shown) / (seconds * 1000));
      if (progress >= 1) go(1);
    }, 100);
    return () => { clearInterval(tick); };
  });
  $effect(() => { if (items.length > 1) new Image().src = media.image(items[(index + 1) % items.length]!.id); });

  // Moves the window by hand: a CSS drag region would swallow wheel and double-click.
  async function press(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    const start = { x: event.screenX, y: event.screenY };
    const el = event.currentTarget as HTMLElement;
    el.setPointerCapture(event.pointerId);
    const from = await api.pip.position();
    const move = (e: PointerEvent) => void api.pip.moveTo(Math.round(from.x + e.screenX - start.x), Math.round(from.y + e.screenY - start.y));
    const stop = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', stop); el.removeEventListener('pointercancel', stop); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', stop);
    el.addEventListener('pointercancel', stop);
  }
  function key(e: KeyboardEvent) {
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
    if (e.ctrlKey && digit) { e.preventDefault(); return void assign(digit); }
    const table: Record<string, () => unknown> = { ArrowRight: () => go(1), ArrowLeft: () => go(-1), ' ': () => (playing = !playing), Delete: bin, Escape: () => api.pip.close(), '+': () => tempo(1), '-': () => tempo(-1) };
    const action = !e.ctrlKey && table[e.key];
    if (!action) return;
    e.preventDefault();
    action();
  }
</script>

<svelte:window onkeydown={key} />
<svelte:document onmouseleave={() => { clearTimeout(hide); bars = false; }} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['pip', { bars }]} onpointermove={awake} onpointerdown={press} onfocusin={awake} onwheel={(e) => { if (e.timeStamp - wheelAt > 50 && e.deltaY) { wheelAt = e.timeStamp; go(e.deltaY > 0 ? 1 : -1); } }}>
  {#if image}
    {#if blur}<img class="back" src={media.thumb(image)} alt="" draggable="false" />{/if}
    <img class="photo" src={media.image(image.id)} alt={image.filename} draggable="false" />
  {:else}<p>{loaded ? tr('Keine Bilder in dieser Diashow.', 'No photos in this slideshow.') : tr('Lade Diashow', 'Loading slideshow')}</p>{/if}
  <header><strong class="cut">{title}</strong><span>{items.length ? `${num(index + 1)} / ${num(items.length)}` : ''}</span><i></i>
    <button class={{ on: blur }} onclick={() => (blur = !blur)} title={tr('Hintergrund unscharf oder schwarz', 'Blurred or black background')} aria-label={tr('Hintergrund wechseln', 'Switch background')}><Contrast size={15} /></button>
    <button class={{ on: top }} onclick={() => attempt(async () => (top = await api.pip.toggleOnTop()))} title={tr('Immer im Vordergrund', 'Always on top')} aria-label={tr('Immer im Vordergrund', 'Always on top')} aria-pressed={top}><Pin size={15} /></button>
    <button onclick={() => image && attempt(() => api.pip.openInMain(image!.id))} title={tr('Im Hauptfenster öffnen', 'Open in main window')} aria-label={tr('Im Hauptfenster öffnen', 'Open in main window')}><ArrowUpRight size={15} /></button>
    <button onclick={() => api.pip.close()} title={tr('Schließen (Esc)', 'Close (Esc)')} aria-label={tr('Schließen', 'Close')}><X size={16} /></button></header>
  <footer>
    <button onclick={() => go(-1)} aria-label={tr('Zurück', 'Previous')} title={tr('Zurück (←)', 'Previous (←)')}><ChevronLeft size={18} /></button>
    <button onclick={() => (playing = !playing)} aria-label={playing ? tr('Anhalten', 'Pause') : tr('Weiter abspielen', 'Play')} title={tr('Leertaste', 'Space')}>{#if playing}<Pause size={16} />{:else}<Play size={16} />{/if}</button>
    <button onclick={() => go(1)} aria-label={tr('Weiter', 'Next')} title={tr('Weiter (→)', 'Next (→)')}><ChevronRight size={18} /></button><i></i>
    <button onclick={() => tempo(-1)} aria-label={tr('Kürzer zeigen', 'Shorter')} title={tr('Kürzer zeigen', 'Shorter')}><Minus size={14} /></button><span>{num(seconds)} s</span><button onclick={() => tempo(1)} aria-label={tr('Länger zeigen', 'Longer')} title={tr('Länger zeigen', 'Longer')}><Plus size={14} /></button>
    <button onclick={bin} aria-label={tr('In den Papierkorb', 'Move to recycle bin')} title={tr('In den Papierkorb (Entf)', 'Move to recycle bin (Del)')}><Trash2 size={15} /></button>
  </footer>
  <div class="time" style:width="{progress * 100}%"></div>
  {#if toast}<div class="say" role="status">{#if toast.color}<b style:background={toast.color}></b>{/if}{toast.text}</div>{/if}
</div>

<style>
  .pip { position: fixed; inset: 0; overflow: hidden; background: #000; color: #fff; cursor: move; }
  img { position: absolute; inset: 0; width: 100%; height: 100%; }
  .back { inset: -30px; width: calc(100% + 60px); height: calc(100% + 60px); object-fit: cover; filter: blur(24px) brightness(0.55); }
  .photo { object-fit: contain; }
  p { display: grid; place-items: center; height: 100%; color: #b5b9bf; }
  header, footer { position: absolute; right: 0; left: 0; display: flex; align-items: center; gap: 3px; padding: 6px 8px; opacity: 0; transition: opacity 0.15s; }
  header { top: 0; padding: 6px 6px 22px 12px; background: linear-gradient(rgb(0 0 0 / 0.8), transparent); }
  footer { bottom: 0; padding-top: 22px; background: linear-gradient(transparent, rgb(0 0 0 / 0.8)); }
  .bars :is(header, footer) { opacity: 1; }
  .pip:not(.bars) :is(header, footer) { pointer-events: none; }
  i { flex: 1; }
  span { padding: 0 6px; font-size: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  button { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: none; color: #fff; }
  button:hover { background: rgb(255 255 255 / 0.18); }
  button.on { color: #e8a33d; }
  .time { position: absolute; bottom: 0; left: 0; height: 2px; background: #e8a33d; }
  .say { position: absolute; bottom: 48px; left: 50%; display: flex; align-items: center; gap: 8px; max-width: 90%; padding: 6px 12px; border-radius: 6px; background: rgb(0 0 0 / 0.8); transform: translateX(-50%); }
  .say b { width: 10px; height: 10px; border-radius: 50%; }
</style>
