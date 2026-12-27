<script lang="ts">
  import { ChevronLeft, ChevronRight, Clock, CopyCheck, Heart, House, Images, Inbox, Pencil, Play, Plus, RefreshCw, Settings, Star } from '@lucide/svelte';
  import type { AuraFrame, SessionTab } from '@shared/types.ts';
  import { SvelteSet } from 'svelte/reactivity';
  import { APP_NAME } from '@shared/brand.ts';
  import { addFolder, groupShow } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { drag } from '../lib/drag.svelte.ts';
  import { asset, isPortrait } from '../lib/frames.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import { groupMenu, run } from '../lib/menus.ts';
  import Tree from './Tree.svelte';

  const open = new SvelteSet<string>();
  drag.onExpand = (path) => open.add(path);
  const nav = $derived([
    { view: 'home', label: tr('Startseite', 'Home'), icon: House, count: null },
    { view: 'all', label: tr('Alle Bilder', 'All photos'), icon: Images, count: app.stats?.total_images },
    { view: 'favorites', label: tr('Favoriten', 'Favourites'), icon: Heart, count: app.stats?.total_favorites },
    { view: 'recent', label: tr('Zuletzt angesehen', 'Recently viewed'), icon: Clock, count: app.stats?.total_recent },
    { view: 'unsorted', label: tr('Unsortiert', 'Unsorted'), icon: Inbox, count: app.stats?.total_unsorted },
    { view: 'duplicates', label: tr('Duplikate', 'Duplicates'), icon: CopyCheck, count: null }
  ] as { view: SessionTab['view']; label: string; icon: typeof House; count: number | null | undefined }[]);
  const step = (e: MouseEvent, frame: AuraFrame, direction: 1 | -1) => {
    e.stopPropagation();
    run(async () => { await api.aura.goto(frame.id, { direction }); await app.loadFrames(); });
  };
  const scan = $derived(app.scan);
  const progress = $derived(scan?.phase === 'thumbnails' && scan.thumbs_total ? scan.thumbs_done / scan.thumbs_total : null);
</script>

<aside>
  <button class="brand" onclick={() => app.open({ view: 'home' })}>
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="2" y="3" width="20" height="18" rx="3" fill="var(--accent)" /><rect x="5" y="6" width="14" height="12" rx="1" fill="var(--side)" /><path d="M5 18l5-6 3.2 3.6L15.500 13l3.500 5z" fill="var(--accent)" /></svg>
    {APP_NAME}
  </button>

  <nav>
    {#each nav as n}
      <button class={['line', { current: app.tab.view === n.view }]} onclick={() => app.open({ view: n.view })} onauxclick={(e) => e.button === 1 && app.open({ view: n.view }, true)}>
        <n.icon size={16} /><span class="cut grow">{n.label}</span>{#if n.count != null}<small>{num(n.count)}</small>{/if}
      </button>
    {/each}

    <header><h3>{tr('Gruppen', 'Groups')}</h3><button class="icon small" onclick={() => (app.groupForm = { id: null })} title={tr('Neue Gruppe', 'New group')} aria-label={tr('Neue Gruppe', 'New group')}><Plus size={15} /></button></header>
    {#each app.groups as g (g.id)}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class={['line group', { current: app.tab.view === 'collection' && app.tab.collection_id === g.id, target: drag.target?.type === 'group' && drag.target.id === String(g.id) }]} data-drop="group" data-drop-id={g.id} oncontextmenu={(e) => groupMenu(e, g)}>
        <button class="main" onclick={() => app.open({ view: 'collection', collection_id: g.id })} onauxclick={(e) => e.button === 1 && app.open({ view: 'collection', collection_id: g.id }, true)}
          title="{g.interval_seconds} s · {g.mode === 'shuffle' ? tr('zufällig', 'shuffled') : tr('sortiert', 'sorted')}{g.folders.length ? tr(` · ${g.folders.length} Ordner`, ` · ${g.folders.length} folders`) : ''}">
          <i style:background={g.color}></i><span class="cut">{g.name}</span>
        </button>
        <button class="icon small act" onclick={() => groupShow(g)} title={tr('Als Diashow starten', 'Start slideshow')} aria-label={tr(`${g.name} als Diashow`, `Slideshow of ${g.name}`)}><Play size={13} /></button>
        <button class="icon small act" onclick={() => (app.groupForm = { id: g.id })} title={tr('Bearbeiten', 'Edit')} aria-label={tr(`${g.name} bearbeiten`, `Edit ${g.name}`)}><Pencil size={13} /></button>
        {#if g.hotkey}<kbd title={tr(`Strg+${g.hotkey}`, `Ctrl+${g.hotkey}`)}>{g.hotkey}</kbd>{/if}<small>{num(g.image_count)}</small>
      </div>
    {:else}<p class="hint">{tr('Gruppen sammeln Bilder per Strg+1 bis 9.', 'Groups collect photos with Ctrl+1 to 9.')}</p>{/each}

    <header><h3>{tr('Bilderrahmen', 'Photo frames')}</h3><button class="icon small" onclick={() => (app.login = true)} title={tr('Konto', 'Account')} aria-label={tr('Rahmen-Konto', 'Frame account')}><Settings size={14} /></button></header>
    {#each app.frames as f (f.id)}
      {const now = $derived(asset(f))}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class={['line frame', { current: app.tab.view === 'aura' && app.tab.frame_id === f.id, target: drag.target?.type === 'frame' && drag.target.id === f.id }]} data-drop="frame" data-drop-id={f.id}>
        <button class="main" onclick={() => app.openFrame(f.id)} onauxclick={(e) => e.button === 1 && app.openFrame(f.id, true)}>
          <span class={['mini', { tall: isPortrait(f) }]}>{#if now?.thumb_url}<img src={now.thumb_url} alt="" />{/if}</span>
          <span class="two"><span class="cut">{f.name}</span>
            <small>{#if f.id === app.frame?.id}<Star size={11} fill="currentColor" aria-label={tr('Standard-Ziel', 'Default target')} />{/if}
              {app.aura?.session_expired ? tr('Anmeldung abgelaufen', 'Sign in again') : tr(`${num(Number(f['num_assets'] ?? 0))} Fotos`, `${num(Number(f['num_assets'] ?? 0))} photos`)}{app.aura?.mock_mode ? ' · Demo' : ''}</small></span>
        </button>
        <button class="icon small act" onclick={(e) => step(e, f, -1)} title={tr('Vorheriges Foto auf dem Rahmen', 'Previous photo on the frame')} aria-label={tr('Vorheriges Foto auf dem Rahmen', 'Previous photo on the frame')}><ChevronLeft size={15} /></button>
        <button class="icon small act" onclick={(e) => step(e, f, 1)} title={tr('Nächstes Foto auf dem Rahmen', 'Next photo on the frame')} aria-label={tr('Nächstes Foto auf dem Rahmen', 'Next photo on the frame')}><ChevronRight size={15} /></button>
      </div>
    {:else}<button class="hint link" onclick={() => (app.login = true)}>{app.aura?.authenticated ? tr('Kein Rahmen im Konto', 'No frame in this account') : tr('Aura-Rahmen verbinden oder Demo testen', 'Connect an Aura frame or try the demo')}</button>{/each}

    <header><h3>{tr('Ordner', 'Folders')}</h3><button class="icon small" onclick={() => addFolder()} title={tr('Ordner hinzufügen', 'Add folder')} aria-label={tr('Ordner hinzufügen', 'Add folder')}><Plus size={15} /></button></header>
    <Tree nodes={app.tree} {open} />
    {#if !app.tree.length}<button class="hint link" onclick={() => addFolder()}>{tr('Ersten Ordner hinzufügen', 'Add your first folder')}</button>{/if}
  </nav>

  <footer>
    {#if scan?.running}
      <div class="scan" role="status">
        <span class="cut">{scan.phase === 'thumbnails' ? tr(`Vorschaubilder ${num(scan.thumbs_done)} von ${num(scan.thumbs_total)}`, `Thumbnails ${num(scan.thumbs_done)} of ${num(scan.thumbs_total)}`) : tr(`Lese ein: ${num(scan.files_scanned)}`, `Reading: ${num(scan.files_scanned)}`)}</span>
        <button class="btn small" onclick={() => run(() => api.scan.stop())}>{tr('Stopp', 'Stop')}</button>
        <progress value={progress ?? undefined} max="1"></progress>
      </div>
    {:else}
      <button class="btn small grow" onclick={() => run(() => api.scan.start())} title={tr('Alle Ordner neu einlesen', 'Scan all folders again')}><RefreshCw size={14} />{tr('Neu einlesen', 'Scan again')}</button>
    {/if}
    <button class="icon" onclick={() => (app.settings = 'general')} title={tr('Einstellungen', 'Settings')} aria-label={tr('Einstellungen', 'Settings')}><Settings size={17} /></button>
  </footer>
</aside>

<style>
  aside { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); background: var(--side); }
  .brand { display: flex; align-items: center; gap: 10px; height: 52px; padding: 0 16px; border: 0; background: none; font-size: 15px; font-weight: 600; }
  nav { flex: 1; min-height: 0; overflow: auto; padding: 0 8px 12px; }
  header { display: flex; align-items: center; justify-content: space-between; margin: 18px 2px 4px 8px; }
  h3 { color: var(--muted); }
  .line { display: flex; align-items: center; gap: 9px; width: 100%; height: 32px; padding: 0 8px; border: 0; border-radius: 6px; background: none; text-align: left; }
  .line:hover { background: var(--raised); }
  .line.current { background: var(--accent-soft); color: var(--accent-text); }
  .line.target { outline: 2px solid var(--accent); outline-offset: -2px; }
  .line > :global(svg) { color: var(--faint); }
  .current > :global(svg) { color: inherit; }
  .group, .frame { gap: 4px; }
  .frame { height: 48px; }
  .main { display: flex; flex: 1; align-items: center; gap: 10px; min-width: 0; height: 100%; padding: 0; border: 0; background: none; text-align: left; }
  i { width: 10px; height: 10px; margin: 0 3px; border-radius: 50%; }
  small { display: inline-flex; align-items: center; gap: 4px; color: var(--faint); font-variant-numeric: tabular-nums; }
  .act { display: none; }
  .line:hover .act, .line:focus-within .act { display: grid; }
  .two { display: grid; min-width: 0; }
  .mini { flex: none; width: 40px; height: 28px; overflow: hidden; border: 2px solid var(--line-strong); border-radius: 3px; background: var(--bg); }
  .mini.tall { width: 28px; height: 36px; margin: 0 6px; }
  .mini img { display: block; width: 100%; height: 100%; object-fit: cover; }
  .hint { padding: 4px 8px; color: var(--faint); font-size: 12px; text-align: left; }
  .link { border: 0; background: none; color: var(--accent-text); }
  .link:hover { text-decoration: underline; }
  footer { display: flex; align-items: center; gap: 6px; padding: 8px; border-top: 1px solid var(--line); }
  .scan { display: grid; flex: 1; grid-template-columns: 1fr auto; align-items: center; gap: 4px 8px; min-width: 0; font-size: 12px; }
  progress { grid-column: 1 / -1; width: 100%; height: 4px; accent-color: var(--accent); }
</style>
