<script lang="ts">
  import { X } from '@lucide/svelte';
  import { drag } from '../lib/drag.svelte.ts';
  import { tr } from '../lib/i18n.svelte.ts';
  import { overlay } from '../lib/overlay.svelte.ts';
  import { media } from '../lib/bridge.ts';
  import Menu from './Menu.svelte';
  import Modal from './Modal.svelte';

  let value = $state('');
  let field = $state<HTMLInputElement>();
  $effect(() => {
    const input = overlay.ask?.input;
    if (!input || !field) return;
    value = input.value;
    const dot = input.stem ? input.value.lastIndexOf('.') : -1;
    queueMicrotask(() => field?.type !== 'email' && field?.setSelectionRange(0, dot > 0 ? dot : input.value.length));
  });
  const closeMenu = () => (overlay.menu = null);
</script>

<svelte:window onblur={closeMenu} onresize={closeMenu} />

{#if overlay.menu}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="catch" onpointerdown={closeMenu} oncontextmenu={(e) => { e.preventDefault(); closeMenu(); }}></div>
  {#key overlay.menu}<Menu {...overlay.menu} close={closeMenu} />{/key}
{/if}

{#if overlay.ask}
  {const ask = $derived(overlay.ask)}
  <Modal title={ask.title} width={440} close={() => overlay.answer(null)}>
    <form id="ask" class="stack" onsubmit={(e) => { e.preventDefault(); overlay.answer(ask.input ? value.trim() : ''); }}>
      {#if ask.text}<p class="muted">{ask.text}</p>{/if}
      {#if ask.input}
        <label class="stack" style="gap:5px">{ask.input.label}
          <input class="field" data-focus type={ask.input.type ?? 'text'} bind:value bind:this={field} required={!ask.input.optional} spellcheck="false" />
        </label>
      {/if}
    </form>
    {#snippet footer()}
      <button class="btn" onclick={() => overlay.answer(null)}>{tr('Abbrechen', 'Cancel')}</button>
      <button class="btn {ask.danger ? 'danger' : 'primary'}" form="ask" data-focus={ask.input ? undefined : ''}>{ask.ok}</button>
    {/snippet}
  </Modal>
{/if}

<div class="toasts" role="status" aria-live="polite">
  {#each overlay.toasts as toast (toast.id)}
    <div class={['toast', { error: toast.error }]}>
      <span>{toast.text}</span>
      {#if toast.action}<button class="btn small" onclick={() => { overlay.dismiss(toast.id); toast.action?.run(); }}>{toast.action.label}</button>{/if}
      <button class="icon small" onclick={() => overlay.dismiss(toast.id)} aria-label={tr('Schließen', 'Close')}><X size={14} /></button>
    </div>
  {/each}
</div>

{#if drag.payload}
  <div class="ghost" style:left="{drag.x + 14}px" style:top="{drag.y + 14}px">
    {#if drag.payload.kind === 'images'}<img src={media.thumb(drag.payload.cover)} alt="" />{/if}
    <div><strong class="cut">{drag.label()}</strong><span class={{ hit: drag.target }}>{drag.hint}</span></div>
  </div>
{/if}

<style>
  .catch { position: fixed; inset: 0; z-index: 89; }
  .toasts { position: fixed; z-index: 95; bottom: 84px; left: 50%; display: grid; justify-items: center; gap: 8px; transform: translateX(-50%); pointer-events: none; }
  .toast { display: flex; align-items: center; gap: 10px; max-width: 620px; padding: 8px 8px 8px 16px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--raised); box-shadow: var(--shadow); white-space: pre-line; pointer-events: auto; }
  .toast.error { border-color: var(--danger); }
  .ghost { position: fixed; z-index: 99; display: flex; align-items: center; gap: 10px; max-width: 380px; padding: 6px 12px 6px 6px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel); box-shadow: var(--shadow); pointer-events: none; }
  .ghost img { width: 48px; height: 48px; border-radius: 5px; object-fit: cover; }
  .ghost div { display: grid; min-width: 0; padding-left: 4px; }
  .ghost span { color: var(--muted); font-size: 12px; }
  .ghost .hit { color: var(--accent-text); font-weight: 600; }
</style>
