<script lang="ts">
  import { ChevronRight, Folder, FolderOpen, Play } from '@lucide/svelte';
  import type { FolderNode } from '@shared/types.ts';
  import { folderShow } from '../lib/actions.ts';
  import { app, same } from '../lib/app.svelte.ts';
  import { drag } from '../lib/drag.svelte.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import { folderMenu } from '../lib/menus.ts';
  import Tree from './Tree.svelte';

  let { nodes, open, depth = 0 }: { nodes: FolderNode[]; open: Set<string>; depth?: number } = $props();
  const flip = (path: string) => (open.delete(path) ? undefined : open.add(path));
</script>

{#each nodes as node (node.path)}
  {const current = $derived(app.tab.view === 'folder' && same(app.tab.folder, node.path))}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class={['item', { current, target: drag.target?.type === 'folder' && drag.target.id === node.path }]} style:padding-left="{4 + depth * 14}px"
    data-drop="folder" data-drop-id={node.path} oncontextmenu={(e) => folderMenu(e, node, depth === 0)}
    onpointerdown={(e) => !(e.target as Element).closest('[data-own]') && drag.start(e, () => ({ kind: 'folder', path: node.path }))}>
    <button data-own class={['twist', { open: open.has(node.path) }]} style:visibility={node.children.length ? 'visible' : 'hidden'} onclick={() => flip(node.path)} aria-label={tr(`${node.name} auf- oder zuklappen`, `Expand or collapse ${node.name}`)} aria-expanded={open.has(node.path)}><ChevronRight size={14} /></button>
    <button class="name" title={node.path} onclick={() => app.open({ view: 'folder', folder: node.path })} onauxclick={(e) => e.button === 1 && app.open({ view: 'folder', folder: node.path }, true)}>
      {#if current}<FolderOpen size={16} />{:else}<Folder size={16} />{/if}<span class="cut">{node.name}</span>
    </button>
    <button data-own class="icon small act" onclick={() => folderShow(node.path)} title={tr('Als Diashow starten', 'Start slideshow')} aria-label={tr(`${node.name} als Diashow`, `Slideshow of ${node.name}`)}><Play size={13} /></button>
    <small>{num(node.total_count)}</small>
  </div>
  {#if open.has(node.path) && node.children.length}<Tree nodes={node.children} {open} depth={depth + 1} />{/if}
{/each}

<style>
  .item { display: flex; align-items: center; height: 30px; padding-right: 8px; border-radius: 6px; }
  .item:hover { background: var(--raised); }
  .current { background: var(--accent-soft); color: var(--accent-text); }
  .target { outline: 2px solid var(--accent); outline-offset: -2px; }
  .twist { display: grid; place-items: center; width: 20px; height: 26px; padding: 0; border: 0; background: none; color: var(--faint); }
  .twist.open :global(svg) { transform: rotate(90deg); }
  .name { display: flex; flex: 1; align-items: center; gap: 7px; min-width: 0; height: 100%; padding: 0; border: 0; background: none; text-align: left; }
  .name :global(svg) { color: var(--faint); }
  .current .name :global(svg) { color: inherit; }
  .act { display: none; }
  .item:hover .act, .item:focus-within .act { display: grid; }
  small { padding-left: 6px; color: var(--faint); font-variant-numeric: tabular-nums; }
</style>
