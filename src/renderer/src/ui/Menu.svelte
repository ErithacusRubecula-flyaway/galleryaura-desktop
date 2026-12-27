<script lang="ts">
  import { ChevronRight } from '@lucide/svelte';
  import type { MenuEntry, MenuItem } from '../lib/overlay.svelte.ts';
  import { attempt } from '../lib/overlay.svelte.ts';
  import Menu from './Menu.svelte';

  let { x, y, items, flip = 0, close }: { x: number; y: number; items: MenuEntry[]; flip?: number; close: () => void } = $props();
  let el = $state<HTMLElement>();
  let w = $state(0);
  let h = $state(0);
  let sub = $state.raw<{ index: number; x: number; y: number; width: number; items: MenuEntry[] } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const left = $derived(x + w > innerWidth - 8 ? Math.max(8, (flip ? x - flip : x) - w) : x);
  const top = $derived(Math.max(8, Math.min(y, innerHeight - h - 8)));

  // A short pause lets the pointer cross neighbours on its way into the submenu.
  function hover(item: MenuItem, index: number, target: HTMLElement) {
    clearTimeout(timer);
    timer = setTimeout(() => show(item, index, target), sub ? 160 : 60);
  }
  function show(item: MenuItem, index: number, target: HTMLElement) {
    if (!item.items) return void (sub = null);
    const box = target.getBoundingClientRect();
    sub = { index, x: box.right - 2, y: box.top - 5, width: box.width - 4, items: typeof item.items === 'function' ? item.items() : item.items };
  }
  function run(item: MenuItem, index: number, target: HTMLElement) {
    if (item.items && !item.action) return show(item, index, target);
    close();
    void attempt(async () => item.action?.());
  }
  function keys(event: KeyboardEvent) {
    const all = [...(el?.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') all[(at + 1) % all.length]?.focus();
    else if (event.key === 'ArrowUp') all[(at - 1 + all.length) % all.length]?.focus();
    else if (event.key === 'ArrowRight') (document.activeElement as HTMLElement)?.dataset['sub'] && (document.activeElement as HTMLElement).click();
    else if (event.key === 'ArrowLeft' && sub) sub = null;
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  $effect(() => {
    if (!flip) el?.focus();
    return () => clearTimeout(timer);
  });
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="menu" role="menu" tabindex="-1" bind:this={el} bind:clientWidth={w} bind:clientHeight={h} style:left="{left}px" style:top="{top}px" onkeydown={keys}>
  {#each items as item, index}
    {#if item}
      <button
        role="menuitem" class={{ danger: item.danger, open: sub?.index === index }} disabled={item.disabled} data-sub={item.items ? 1 : undefined}
        onpointerenter={(e) => hover(item, index, e.currentTarget)} onclick={(e) => run(item, index, e.currentTarget)}>
        {#if item.color}<i style:background={item.color}></i>{:else if item.icon}<item.icon size={15} />{:else}<span></span>{/if}
        <span class="cut">{item.label}</span>
        {#if item.items || item.hint}<small>{item.hint}{#if item.items}<ChevronRight size={14} />{/if}</small>{/if}
      </button>
    {:else}<hr />{/if}
  {:else}<p class="muted">–</p>{/each}
</div>
{#if sub}{#key sub}<Menu x={sub.x} y={sub.y} items={sub.items} flip={sub.width} {close} />{/key}{/if}

<style>
  .menu { position: fixed; z-index: 90; min-width: 210px; max-width: 340px; max-height: calc(100vh - 16px); overflow: auto; padding: 5px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel); box-shadow: var(--shadow); outline: 0; }
  button { display: grid; grid-template-columns: 16px 1fr auto; align-items: center; gap: 9px; width: 100%; height: 30px; padding: 0 9px; border: 0; border-radius: 5px; background: none; text-align: left; }
  button:hover:not(:disabled), button:focus, .open { background: var(--raised); outline: 0; }
  button.danger { color: var(--danger); }
  i { width: 10px; height: 10px; margin: 3px; border-radius: 50%; }
  small { display: flex; align-items: center; gap: 4px; color: var(--faint); }
  small :global(svg) { color: var(--text); }
  hr { margin: 5px 4px; border: 0; border-top: 1px solid var(--line); }
  p { padding: 6px 10px; }
</style>
