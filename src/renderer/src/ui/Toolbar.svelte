<script lang="ts">
  import { ArrowDownUp, LayoutGrid, Lock, LockOpen, Minimize, PictureInPicture2, Search, SlidersHorizontal, Smartphone, X } from '@lucide/svelte';
  import type { Orientation, SortBy, SortOrder } from '@shared/types.ts';
  import { currentShow, setSafe } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { photos, tr } from '../lib/i18n.svelte.ts';
  import { run } from '../lib/menus.ts';
  import Popover from './Popover.svelte';
  import Queue from './Queue.svelte';

  let timer: ReturnType<typeof setTimeout> | undefined;
  let text = $state('');
  $effect(() => { text = app.tab.q ?? ''; });
  function search(value: string, now = false) {
    text = value;
    clearTimeout(timer);
    const go = () => (app.listing ? app.change({ q: value }) : value.trim() && app.open({ view: 'all', q: value }));
    if (now) go();
    else timer = setTimeout(go, 200);
  }
  const sorts = $derived([
    ['name:asc', tr('Name A bis Z', 'Name A to Z')], ['name:desc', tr('Name Z bis A', 'Name Z to A')],
    ['mtime:desc', tr('Geändert, neueste zuerst', 'Modified, newest first')], ['mtime:asc', tr('Geändert, älteste zuerst', 'Modified, oldest first')],
    ['ctime:desc', tr('Erstellt, neueste zuerst', 'Created, newest first')], ['ctime:asc', tr('Erstellt, älteste zuerst', 'Created, oldest first')],
    ['size:desc', tr('Größte Dateien zuerst', 'Largest files first')], ['size:asc', tr('Kleinste Dateien zuerst', 'Smallest files first')],
    ['random:asc', tr('Zufällig', 'Random')], ...(app.tab.view === 'recent' ? [['recent:asc', tr('Zuletzt angesehen', 'Recently viewed')]] : [])
  ] as [string, string][]);
  const sort = $derived(`${app.tab.sort_by ?? 'name'}:${app.tab.sort_by === 'random' || app.tab.sort_by === 'recent' ? 'asc' : (app.tab.sort_order ?? 'asc')}`);
  function setSort(value: string) {
    const [by, order] = value.split(':') as [SortBy, SortOrder];
    app.change({ sort_by: by, sort_order: order, seed: Math.floor(Math.random() * 1e9) });
  }
  const filters = $derived([app.tab.orientation, app.tab.aura_filter, app.tab.min_edge].filter(Boolean).length);
  const formats = $derived([[null, tr('Alle', 'All')], ['landscape', tr('Quer', 'Landscape')], ['portrait', tr('Hoch', 'Portrait')], ['square', tr('Quadrat', 'Square')], ['gif', 'GIF']] as [Orientation | null, string][]);
  const states = $derived([[null, tr('Alle', 'All')], ['on_aura', tr('Auf dem Rahmen', 'On a frame')], ['not_on_aura', tr('Noch nicht', 'Not yet')]] as ['on_aura' | 'not_on_aura' | null, string][]);
</script>

<header>
  <div class="title"><h1 class="cut">{app.title(app.tab)}</h1>{#if app.listing}<span class="muted">{photos(app.total)}</span>{/if}</div>

  {#if app.fullscreen}<button class="btn" onclick={() => run(() => api.desktop.exitFullscreen())}><Minimize size={15} />{tr('Vollbild beenden (Esc)', 'Leave full screen (Esc)')}</button>{/if}

  <label class="search"><Search size={15} />
    <input id="search" class="field" value={text} oninput={(e) => search(e.currentTarget.value)} placeholder={tr('Datei oder Ordner suchen', 'Search file or folder')} spellcheck="false" aria-label={tr('Suchen', 'Search')} />
    {#if text}<button class="icon small" onclick={() => search('', true)} aria-label={tr('Suche leeren', 'Clear search')}><X size={14} /></button>{/if}
  </label>

  {#if app.listing}
    <Popover label={filters ? tr(`Filter (${filters})`, `Filter (${filters})`) : 'Filter'} on={filters > 0}>
      {#snippet icon()}<SlidersHorizontal size={15} />{/snippet}
      {#snippet children()}
        <div><h3>{tr('Format', 'Shape')}</h3><div class="seg">{#each formats as [v, l]}<button class={{ on: (app.tab.orientation ?? null) === v }} onclick={() => app.change({ orientation: v })}>{l}</button>{/each}</div></div>
        <div><h3>{tr('Bilderrahmen', 'Photo frame')}</h3><div class="seg">{#each states as [v, l]}<button class={{ on: (app.tab.aura_filter ?? null) === v }} onclick={() => app.change({ aura_filter: v })}>{l}</button>{/each}</div></div>
        <div><h3>{tr('Mindestgröße der langen Seite', 'Minimum long edge')}</h3><div class="seg">{#each [[null, tr('Alle', 'All')], [1920, 'Full HD'], [2560, 'QHD'], [3840, '4K']] as [v, l]}<button class={{ on: (app.tab.min_edge ?? null) === v }} onclick={() => app.change({ min_edge: v as number | null })}>{l}</button>{/each}</div></div>
        {#if app.tab.view === 'folder'}<label class="check"><input type="checkbox" checked={app.tab.recursive ?? true} onchange={(e) => app.change({ recursive: e.currentTarget.checked })} />{tr('Unterordner einbeziehen', 'Include subfolders')}</label>{/if}
        {#if filters}<button class="btn small" onclick={() => app.change({ orientation: null, aura_filter: null, min_edge: null })}>{tr('Filter zurücksetzen', 'Reset filters')}</button>{/if}
      {/snippet}
    </Popover>
    <label class="sort" title={tr('Sortierung', 'Sort order')}><ArrowDownUp size={15} />
      <select class="field" value={sort} onchange={(e) => setSort(e.currentTarget.value)} aria-label={tr('Sortierung', 'Sort order')}>{#each sorts as [v, l]}<option value={v}>{l}</option>{/each}</select>
    </label>
    <Popover label={tr('Ansicht', 'View')} right>
      {#snippet icon()}<LayoutGrid size={15} />{/snippet}
      {#snippet children()}
        <div class="seg"><button class={{ on: app.layout === 'grid' }} onclick={() => app.setUi('layout', 'grid')}>{tr('Gleichmäßig', 'Even grid')}</button><button class={{ on: app.layout === 'masonry' }} onclick={() => app.setUi('layout', 'masonry')}>{tr('Ganze Bilder', 'Full photos')}</button></div>
        <label><h3>{tr('Größe der Vorschau', 'Thumbnail size')}</h3><input type="range" min="120" max="340" step="10" value={app.size} oninput={(e) => app.setUi('size', Number(e.currentTarget.value))} style="width:100%" /></label>
      {/snippet}
    </Popover>
    <button class="btn" onclick={currentShow} title={tr('Diashow im schwebenden Fenster (P)', 'Slideshow in a floating window (P)')}><PictureInPicture2 size={15} />{tr('Diashow', 'Slideshow')}</button>
  {/if}

  <span class="sep"></span>
  <Queue />
  <button class={['icon phone', { on: app.mobile?.running }]} onclick={() => (app.settings = 'phone')} title={app.mobile?.running ? tr('Handy-Zugriff ist an', 'Phone access is on') : tr('Handy-Zugriff ist aus', 'Phone access is off')} aria-label={tr('Handy-Zugriff', 'Phone access')}><Smartphone size={17} />{#if app.mobile?.devices.length}<b>{app.mobile.devices.length}</b>{/if}</button>
  <button class={['btn lock', { on: !app.safe }]} onclick={() => setSafe(!app.safe)} aria-pressed={!app.safe} title={app.safe ? tr('Dateien sind geschützt. Klicken, um Verschieben, Umbenennen und Löschen zu erlauben.', 'Files are protected. Click to allow moving, renaming and deleting.') : tr('Dateien können geändert werden. Klicken zum Schützen.', 'Files can be changed. Click to protect them.')}>{#if app.safe}<Lock size={15} />{tr('Geschützt', 'Protected')}{:else}<LockOpen size={15} />{tr('Bearbeiten', 'Editing')}{/if}</button>
</header>

<style>
  header { display: flex; align-items: center; gap: 8px; min-height: 56px; padding: 10px 16px; border-bottom: 1px solid var(--line); }
  .title { display: flex; flex: 1; align-items: baseline; gap: 10px; min-width: 90px; white-space: nowrap; }
  .search { position: relative; display: flex; flex: 0 1 230px; align-items: center; min-width: 120px; }
  .search > :global(svg) { position: absolute; left: 10px; color: var(--faint); pointer-events: none; }
  .search input { width: 100%; padding: 0 28px 0 31px; }
  .search button { position: absolute; right: 4px; }
  .sort { position: relative; display: flex; align-items: center; }
  .sort > :global(svg) { position: absolute; left: 9px; color: var(--faint); pointer-events: none; }
  .sort select { width: 168px; padding-left: 28px; background: var(--panel); }
  .sep { width: 1px; height: 22px; background: var(--line-strong); }
  .phone { position: relative; }
  .phone b { position: absolute; top: 1px; right: 0; min-width: 14px; height: 14px; padding: 0 3px; border-radius: 7px; background: var(--accent); color: var(--on-accent); font-size: 10px; line-height: 14px; }
  h3 { margin-bottom: 6px; }
  @media (max-width: 1240px) { header :global(.btn:has(svg) > span) { display: none; } .sort select { width: 40px; color: transparent; } .sort option { color: var(--text); } }
</style>
