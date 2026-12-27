<script lang="ts">
  import { RotateCw } from '@lucide/svelte';
  import type { CropRect } from '@shared/types.ts';
  import { sendToFrame } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { media } from '../lib/bridge.ts';
  import { centred, FULL, isFull, moved, resized, scaled } from '../lib/crop.ts';
  import { frameRatio } from '../lib/frames.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import Modal from './Modal.svelte';

  const { image, frameId: first, beam: asked } = app.editor!;
  let frameId = $state(first);
  let caption = $state('');
  let beam = $state(asked);
  let turn = $state(0);
  let preset = $state('frame');
  let natural = $state({ w: image.width || 4, h: image.height || 3 });
  let area = $state<HTMLElement>();
  const target = $derived(frameRatio(app.frames.find((f) => f.id === frameId)));
  const side = $derived(turn % 180 !== 0);
  const dim = $derived(side ? { w: natural.h, h: natural.w } : natural);
  const picture = $derived(dim.w / dim.h);
  const presets = $derived([['frame', tr(`Rahmen ${target.label}`, `Frame ${target.label}`), target.ratio], ['full', tr('Ganzes Bild', 'Whole photo'), 0], ['4:3', '4:3', 4 / 3], ['16:9', '16:9', 16 / 9], ['4:5', '4:5', 4 / 5], ['1:1', '1:1', 1]] as [string, string, number][]);
  const ratio = $derived(presets.find((p) => p[0] === preset)![2]);
  let crop = $state<CropRect>(FULL);
  $effect(() => { crop = ratio ? centred(ratio, picture) : FULL; });
  const pixels = $derived({ w: Math.round(crop.w * dim.w), h: Math.round(crop.h * dim.h) });
  const box = $derived.by(() => { const s = Math.min(620 / dim.w, 440 / dim.h); return { w: dim.w * s, h: dim.h * s }; });

  function grab(event: PointerEvent, corner?: string) {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const r = area!.getBoundingClientRect();
    const start = $state.snapshot(crop);
    const move = (e: PointerEvent) => {
      crop = corner
        ? resized(start, corner, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, ratio ? ratio / picture : null)
        : moved(start, (e.clientX - event.clientX) / r.width, (e.clientY - event.clientY) / r.height);
    };
    const stop = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }
  function nudge(e: KeyboardEvent) {
    const d = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[e.key];
    if (d) crop = moved(crop, d[0]!, d[1]!);
    else if (e.key === '+') crop = scaled(crop, 1 / 1.08);
    else if (e.key === '-') crop = scaled(crop, 1.08);
    else return;
    e.preventDefault();
  }
  const close = () => (app.editor = null);
  function send() {
    const c = $state.snapshot(crop);
    const cut = isFull(c) ? null : c;
    const angle = ((turn % 360) + 360) % 360;
    close();
    void sendToFrame([image.id], { frame_id: frameId, caption: caption.trim() || null, crop: cut, rotation_cw: angle, beam_immediately: beam, force_reupload: Boolean(cut || angle) });
  }
</script>

<Modal title={tr('Foto für den Rahmen zuschneiden', 'Crop photo for the frame')} width={940} {close}>
  <div class="layout">
    <div class="work" onwheel={(e) => { e.preventDefault(); crop = scaled(crop, e.deltaY > 0 ? 1.08 : 1 / 1.08); }}>
      <div class="area" bind:this={area} style:width="{box.w}px" style:height="{box.h}px">
        <img src={media.image(image.id)} alt={image.filename} draggable="false" onload={(e) => (natural = { w: (e.currentTarget as HTMLImageElement).naturalWidth, h: (e.currentTarget as HTMLImageElement).naturalHeight })} style:width="{side ? box.h : box.w}px" style:height="{side ? box.w : box.h}px" style:transform="translate(-50%, -50%) rotate({turn}deg)" />
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div class="crop" role="group" tabindex="0" aria-label={tr('Ausschnitt, mit Pfeiltasten verschieben, mit Plus und Minus skalieren', 'Crop, move with arrow keys, scale with plus and minus')} onkeydown={nudge} onpointerdown={(e) => grab(e)} style:left="{crop.x * 100}%" style:top="{crop.y * 100}%" style:width="{crop.w * 100}%" style:height="{crop.h * 100}%">
          {#each ["nw", "ne", "sw", "se"] as c}<span role="presentation" class={['corner', c]} onpointerdown={(e) => grab(e, c)}></span>{/each}
        </div>
      </div>
    </div>
    <form id="send" class="stack" onsubmit={(e) => { e.preventDefault(); send(); }}>
      {#if app.frames.length > 1}<label class="stack" style="gap:5px">{tr('Rahmen', 'Frame')}<select class="field" bind:value={frameId}>{#each app.frames as f}<option value={f.id}>{f.name}</option>{/each}</select></label>{/if}
      <div><h3>{tr('Ausschnitt', 'Crop')}</h3><div class="presets">{#each presets as [v, l]}<button type="button" class={['btn', 'small', { on: preset === v }]} onclick={() => { preset = v; crop = ratio ? centred(ratio, picture) : FULL; }}>{l}</button>{/each}</div></div>
      <div class="row"><button type="button" class="btn small" onclick={() => (turn += 90)}><RotateCw size={14} />{tr('90° drehen', 'Rotate 90°')}</button><button type="button" class="btn small" onclick={() => { turn = 0; preset = 'frame'; crop = centred(target.ratio, natural.w / natural.h); }}>{tr('Zurücksetzen', 'Reset')}</button></div>
      <p class="muted">{pixels.w} × {pixels.h} px{#if Math.max(pixels.w, pixels.h) < 1280}<br /><span class="low">{tr('Klein für einen Rahmen, kann unscharf wirken.', 'Small for a frame, may look soft.')}</span>{/if}</p>
      <label class="stack" style="gap:5px">{tr('Bildunterschrift', 'Caption')}<input class="field" data-focus bind:value={caption} placeholder={tr('optional', 'optional')} /></label>
      <label class="check"><input type="checkbox" bind:checked={beam} />{tr('Sofort auf dem Rahmen zeigen', 'Show on the frame right away')}</label>
    </form>
  </div>
  {#snippet footer()}<button class="btn" onclick={close}>{tr('Abbrechen', 'Cancel')}</button><button class="btn primary" form="send">{beam ? tr('Senden und zeigen', 'Send and show') : tr('Senden', 'Send')}</button>{/snippet}
</Modal>

<style>
  .layout { display: grid; grid-template-columns: 1fr 240px; gap: 22px; }
  .work { display: grid; place-items: center; min-height: 460px; border-radius: 8px; background: #000; overflow: hidden; }
  .area { position: relative; overflow: hidden; }
  img { position: absolute; top: 50%; left: 50%; max-width: none; }
  .crop { position: absolute; border: 2px solid var(--accent); box-shadow: 0 0 0 9999px rgb(0 0 0 / 0.6); cursor: move; }
  .crop::before, .crop::after { content: ''; position: absolute; border: 0 solid rgb(255 255 255 / 0.45); pointer-events: none; }
  .crop::before { inset: 0 33.33%; border-width: 0 1px; }
  .crop::after { inset: 33.33% 0; border-width: 1px 0; }
  .corner { position: absolute; width: 16px; height: 16px; border-radius: 3px; background: var(--accent); }
  .nw { top: -2px; left: -2px; cursor: nwse-resize; }
  .ne { top: -2px; right: -2px; cursor: nesw-resize; }
  .sw { bottom: -2px; left: -2px; cursor: nesw-resize; }
  .se { right: -2px; bottom: -2px; cursor: nwse-resize; }
  form { align-content: start; }
  h3 { margin-bottom: 6px; }
  .presets { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
  .low { color: var(--accent-text); }
</style>
