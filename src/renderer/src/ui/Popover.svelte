<script lang="ts">
  import type { Snippet } from 'svelte';
  let { label, title, on = false, right = false, icon, children }: { label: string; title?: string; on?: boolean; right?: boolean; icon: Snippet; children: Snippet } = $props();
  let open = $state(false);
  let root = $state<HTMLElement>();
</script>

<svelte:window onpointerdown={(e) => open && !root?.contains(e.target as Node) && (open = false)} />
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="root" bind:this={root} onkeydown={(e) => { if (e.key === 'Escape' && open) { e.stopPropagation(); open = false; } }}>
  <button class={['btn', { on: on || open }]} onclick={() => (open = !open)} aria-expanded={open} title={title ?? label}>{@render icon()}<span>{label}</span></button>
  {#if open}<div class={['pop', { right }]}>{@render children()}</div>{/if}
</div>

<style>
  .root { position: relative; }
  .pop { position: absolute; z-index: 30; top: calc(100% + 6px); left: 0; display: grid; gap: 14px; width: max-content; min-width: 250px; max-width: 420px; padding: 14px; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--panel); box-shadow: var(--shadow); }
  .right { right: 0; left: auto; }
</style>
