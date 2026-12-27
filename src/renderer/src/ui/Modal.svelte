<script lang="ts">
  import { X } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import { tr } from '../lib/i18n.svelte.ts';
  import { overlay } from '../lib/overlay.svelte.ts';

  let { title, close, width = 520, side = false, children, footer }: { title: string; close: () => void; width?: number; side?: boolean; children: Snippet; footer?: Snippet } = $props();
  let box = $state<HTMLElement>();
  let down = false;

  const me = Symbol('dialog');
  $effect(() => {
    overlay.dialogs.push(me);
    const before = document.activeElement as HTMLElement | null;
    (box?.querySelector<HTMLElement>('[data-focus]') ?? box)?.focus();
    return () => {
      overlay.dialogs.splice(overlay.dialogs.indexOf(me), 1);
      before?.focus?.();
    };
  });
  // On the window, because a redraw inside the dialog may drop the focus.
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || overlay.dialogs.at(-1) !== me) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    close();
  }
  function keys(event: KeyboardEvent) {
    if (event.key === 'Tab') {
      const all = [...box!.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex="0"]')].filter((e) => !e.matches(':disabled') && e.offsetParent);
      const edge = event.shiftKey ? all[0] : all.at(-1);
      if (document.activeElement === edge || document.activeElement === box) {
        event.preventDefault();
        (event.shiftKey ? all.at(-1) : all[0])?.focus();
      }
    }
  }
</script>

<svelte:window onkeydowncapture={escape} />

<!-- Closes only when the press also began on the backdrop, so selecting text never closes it. -->
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class={['back', { side }]} onpointerdown={(e) => (down = e.target === e.currentTarget)} onclick={(e) => down && e.target === e.currentTarget && close()} onkeydown={keys}>
  <div class="box" role="dialog" aria-modal="true" aria-label={title} tabindex="-1" bind:this={box} style:width="{width}px">
    <header><h2 class="cut grow">{title}</h2><button class="icon" onclick={close} title={tr('Schließen (Esc)', 'Close (Esc)')} aria-label={tr('Schließen', 'Close')}><X size={18} /></button></header>
    <div class="body">{@render children()}</div>
    {#if footer}<footer>{@render footer()}</footer>{/if}
  </div>
</div>

<style>
  .back { position: fixed; inset: 0; z-index: 60; display: grid; place-items: center; padding: 24px; background: rgb(0 0 0 / 0.55); }
  .box { display: flex; flex-direction: column; max-width: 100%; max-height: calc(100vh - 48px); border: 1px solid var(--line-strong); border-radius: 12px; background: var(--panel); box-shadow: var(--shadow); outline: 0; animation: in 0.14s ease-out; }
  .side { place-items: stretch end; padding: 0; }
  .side .box { max-height: 100vh; border-radius: 0; border-width: 0 0 0 1px; }
  header { display: flex; align-items: center; gap: 8px; padding: 14px 14px 10px 20px; }
  .body { flex: 1; min-height: 0; overflow: auto; padding: 6px 20px 20px; }
  footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; padding: 14px 20px; border-top: 1px solid var(--line); }
  @keyframes in { from { opacity: 0; transform: translateY(6px); } }
</style>
