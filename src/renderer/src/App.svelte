<script lang="ts">
  import { addFolder } from './lib/actions.ts';
  import { app } from './lib/app.svelte.ts';
  import { drag } from './lib/drag.svelte.ts';
  import { i18n, tr } from './lib/i18n.svelte.ts';
  import { onKey, onMouse } from './lib/keys.ts';
  import { attempt } from './lib/overlay.svelte.ts';
  import Cockpit from './ui/Cockpit.svelte';
  import Compare from './ui/Compare.svelte';
  import ConflictDialog from './ui/ConflictDialog.svelte';
  import Duplicates from './ui/Duplicates.svelte';
  import FrameView from './ui/FrameView.svelte';
  import Grid from './ui/Grid.svelte';
  import GroupDialog from './ui/GroupDialog.svelte';
  import Home from './ui/Home.svelte';
  import Lightbox from './ui/Lightbox.svelte';
  import Login from './ui/Login.svelte';
  import Overlays from './ui/Overlays.svelte';
  import SendEditor from './ui/SendEditor.svelte';
  import Settings from './ui/Settings.svelte';
  import Sidebar from './ui/Sidebar.svelte';
  import Tabs from './ui/Tabs.svelte';
  import Toolbar from './ui/Toolbar.svelte';

  let failed = $state('');
  let system = $state(matchMedia('(prefers-color-scheme: light)').matches);
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => (system = e.matches));
  app.start().catch((e: unknown) => (failed = e instanceof Error ? e.message : String(e)));
  $effect(() => {
    document.documentElement.dataset['theme'] = app.theme === 'system' ? (system ? 'light' : 'dark') : app.theme;
    document.documentElement.lang = i18n.lang;
  });

  // Folders dropped from Explorer become library folders. A file stands for its folder.
  let dropping = $state(false);
  const foreign = (e: DragEvent) => !drag.outside && Boolean(e.dataTransfer?.types.includes('Files'));
  function over(e: DragEvent) {
    e.preventDefault();
    if (foreign(e)) dropping = true;
    else if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    dropping = false;
    if (!foreign(e)) return;
    const paths = [...(e.dataTransfer?.files ?? [])].map((f) => window.bridge.pathForFile(f)).filter(Boolean);
    void attempt(async () => { for (const p of paths) await addFolder(p); });
  }
</script>

<svelte:window onkeydown={onKey} onmouseup={onMouse} ondragover={over} ondragleave={(e) => !e.relatedTarget && (dropping = false)} ondrop={drop} />

{#if app.ready}
  <div class="shell" inert={Boolean(app.viewer || app.compare)}>
    <Sidebar />
    <main>
      <Tabs />
      <Toolbar />
      <div class="content">
        {#if app.tab.view === 'home'}<Home />{:else if app.tab.view === 'aura'}{#key app.tab.frame_id}<FrameView />{/key}{:else if app.tab.view === 'duplicates'}<Duplicates />{:else}<Grid />{/if}
      </div>
    </main>
  </div>
  {#if app.viewer}<Lightbox />{/if}
  {#if app.compare}<Compare />{/if}
  {#if app.settings}<Settings />{/if}
  {#if app.groupForm}<GroupDialog />{/if}
  {#if app.conflict}<ConflictDialog />{/if}
  {#if app.cockpit}<Cockpit />{/if}
  {#if app.editor}<SendEditor />{/if}
  {#if app.login}<Login />{/if}
{:else}<div class="empty" style="height:100%">{failed || tr('Galerie wird geöffnet', 'Opening gallery')}</div>{/if}
<Overlays />
{#if dropping}<div class="dropzone"><strong>{tr('Loslassen, um den Ordner hinzuzufügen', 'Release to add the folder')}</strong></div>{/if}

<style>
  .shell { display: grid; grid-template-columns: 252px minmax(0, 1fr); height: 100%; }
  main { display: grid; grid-template-rows: auto auto minmax(0, 1fr); min-width: 0; min-height: 0; }
  .content { display: grid; grid-template-rows: minmax(0, 1fr); min-height: 0; }
  .dropzone { position: fixed; inset: 10px; z-index: 98; display: grid; place-items: center; border: 3px dashed var(--accent); border-radius: 14px; background: rgb(0 0 0 / 0.7); color: #fff; font-size: 20px; pointer-events: none; }
</style>
