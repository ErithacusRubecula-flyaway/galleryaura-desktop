<script lang="ts">
  import { Plus, X } from '@lucide/svelte';
  import { app } from '../lib/app.svelte.ts';
  import { tr } from '../lib/i18n.svelte.ts';
</script>

<div class="tabs" role="tablist">
  {#each app.tabs as tab, n (tab.key)}
    <div class={['tab', { on: n === app.active }]}>
      <button role="tab" aria-selected={n === app.active} title={tab.folder ?? app.title(tab)} onclick={() => app.go(n)} onauxclick={(e) => e.button === 1 && app.close(n)}><span class="cut">{app.title(tab)}</span></button>
      <button class="x" onclick={() => app.close(n)} title={tr('Schließen (Strg+W)', 'Close (Ctrl+W)')} aria-label={tr(`Tab ${app.title(tab)} schließen`, `Close tab ${app.title(tab)}`)}><X size={13} /></button>
    </div>
  {/each}
  <button class="icon small" onclick={() => app.open({ view: 'home' }, true)} title={tr('Neuer Tab (Strg+T)', 'New tab (Ctrl+T)')} aria-label={tr('Neuer Tab', 'New tab')}><Plus size={16} /></button>
</div>

<style>
  .tabs { display: flex; align-items: end; gap: 2px; height: 38px; padding: 0 12px; background: var(--side); overflow: hidden; }
  .tab { display: flex; flex: 0 1 190px; align-items: center; min-width: 60px; height: 32px; border-radius: 8px 8px 0 0; color: var(--muted); }
  .tab:hover { background: var(--raised); }
  .tab.on { background: var(--bg); color: var(--text); }
  .tab [role='tab'] { flex: 1; min-width: 0; height: 100%; padding: 0 4px 0 12px; border: 0; background: none; text-align: left; }
  .tab [role='tab'] span { display: block; }
  .x { display: grid; place-items: center; width: 22px; height: 22px; margin-right: 5px; padding: 0; border: 0; border-radius: 5px; background: none; color: var(--faint); }
  .x:hover { background: var(--line-strong); color: var(--text); }
  .tabs > .icon { margin: 0 0 4px 4px; }
</style>
