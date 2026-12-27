<script lang="ts">
  import type { CollectionInput, FolderNode } from '@shared/types.ts';
  import { groupShow } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import { attempt, overlay } from '../lib/overlay.svelte.ts';
  import Modal from './Modal.svelte';

  const COLORS = ['#e8a33d', '#e26d5c', '#c86fc9', '#7c83db', '#4aa3df', '#3fb8a5', '#74b85a', '#a9a294'];
  const form = app.groupForm!;
  const group = app.groups.find((g) => g.id === form.id);
  let name = $state(group?.name ?? form.name ?? '');
  let color = $state(group?.color ?? COLORS[app.groups.length % COLORS.length]!);
  let hotkey = $state(group?.hotkey ?? '');
  let interval = $state(group?.interval_seconds ?? 5);
  let mode = $state(group?.mode ?? 'shuffle');
  let sort = $state(`${group?.sort_by ?? 'name'}:${group?.sort_order ?? 'asc'}`);
  let folders = $state<string[]>([...(group?.folders ?? form.folders ?? [])]);
  let sub = $state(group?.include_subfolders ?? true);
  let filter = $state('');

  const flat = (nodes: FolderNode[], depth = 0): { node: FolderNode; depth: number }[] => nodes.flatMap((node) => [{ node, depth }, ...flat(node.children, depth + 1)]);
  const all = $derived(flat(app.tree));
  const known = $derived(new Set(all.map((f) => f.node.path.toLowerCase())));
  const listed = $derived(all.filter((f) => !filter || f.node.path.toLowerCase().includes(filter.toLowerCase())));
  const has = (path: string) => folders.some((f) => f.toLowerCase() === path.toLowerCase());
  const flip = (path: string) => (folders = has(path) ? folders.filter((f) => f.toLowerCase() !== path.toLowerCase()) : [...folders, path]);
  const owner = (d: string) => app.groups.find((g) => g.hotkey === d && g.id !== group?.id)?.name;
  const close = () => (app.groupForm = null);

  async function save(play: boolean) {
    if (!name.trim()) return overlay.toast(tr('Bitte einen Namen eingeben', 'Please enter a name'), { error: true });
    const [by, order] = sort.split(':') as [NonNullable<CollectionInput['sort_by']>, 'asc' | 'desc'];
    const input: CollectionInput = { name: name.trim(), color, hotkey: hotkey || null, folders, include_subfolders: sub, interval_seconds: Math.min(3600, Math.max(0.5, Number(interval) || 5)), mode, sort_by: by, sort_order: order };
    const saved = await attempt(() => (group ? api.groups.update(group.id, input) : api.groups.create(input)));
    if (!saved) return;
    // The key must work the moment the dialog is gone.
    await attempt(() => app.loadSide());
    close();
    if (play) await groupShow(saved);
  }
</script>

<Modal title={group ? tr('Gruppe bearbeiten', 'Edit group') : tr('Neue Gruppe', 'New group')} width={600} {close}>
  <form id="group" class="stack" onsubmit={(e) => { e.preventDefault(); void save(false); }}>
    <div class="two">
      <label>{tr('Name', 'Name')}<input class="field" data-focus bind:value={name} maxlength="120" /></label>
      <label>{tr('Taste zum Zuordnen', 'Key to assign photos')}
        <select class="field" bind:value={hotkey}><option value="">{tr('Keine', 'None')}</option>{#each '1234567890' as d}<option value={d}>{tr('Strg', 'Ctrl')}+{d} {owner(d) ? tr(`(bisher ${owner(d)})`, `(now ${owner(d)})`) : ''}</option>{/each}</select>
      </label>
    </div>
    <div class="colors" role="radiogroup" aria-label={tr('Farbe', 'Colour')}>{#each [...new Set([...COLORS, color])] as c}<button type="button" role="radio" aria-checked={color === c} aria-label={c} class={{ on: color === c }} style:background={c} onclick={() => (color = c)}></button>{/each}</div>

    <fieldset>
      <legend>{tr('Diashow', 'Slideshow')}</legend>
      <div class="row wrap">
        <div class="seg">{#each [2, 3, 5, 10, 30] as s}<button type="button" class={{ on: Number(interval) === s }} onclick={() => (interval = s)}>{s} s</button>{/each}</div>
        <label class="row">{tr('oder', 'or')}<input class="field" type="number" min="0.5" max="3600" step="0.5" bind:value={interval} style="width:80px" />{tr('Sekunden', 'seconds')}</label>
      </div>
      <div class="row wrap">
        <div class="seg"><button type="button" class={{ on: mode === 'shuffle' }} onclick={() => (mode = 'shuffle')}>{tr('Zufällig', 'Shuffled')}</button><button type="button" class={{ on: mode === 'sorted' }} onclick={() => (mode = 'sorted')}>{tr('Sortiert', 'Sorted')}</button></div>
        {#if mode === 'sorted'}<select class="field" bind:value={sort} aria-label={tr('Sortierung', 'Sort order')}>
          <option value="name:asc">{tr('Name A bis Z', 'Name A to Z')}</option><option value="name:desc">{tr('Name Z bis A', 'Name Z to A')}</option>
          <option value="mtime:desc">{tr('Geändert, neueste zuerst', 'Modified, newest first')}</option><option value="mtime:asc">{tr('Geändert, älteste zuerst', 'Modified, oldest first')}</option>
          <option value="ctime:desc">{tr('Erstellt, neueste zuerst', 'Created, newest first')}</option><option value="ctime:asc">{tr('Erstellt, älteste zuerst', 'Created, oldest first')}</option>
          <option value="size:desc">{tr('Größte zuerst', 'Largest first')}</option><option value="size:asc">{tr('Kleinste zuerst', 'Smallest first')}</option>
        </select>{/if}
      </div>
    </fieldset>

    <fieldset>
      <legend>{tr('Verknüpfte Ordner', 'Linked folders')} <span class="muted">{num(folders.length)}</span></legend>
      <p class="muted">{tr('Alle Bilder dieser Ordner gehören automatisch zur Gruppe, auch neue.', 'Every photo in these folders belongs to the group, new ones too.')}</p>
      <div class="row"><input class="field grow" bind:value={filter} placeholder={tr('Ordner suchen', 'Search folders')} aria-label={tr('Ordner suchen', 'Search folders')} /><label class="check"><input type="checkbox" bind:checked={sub} />{tr('mit Unterordnern', 'with subfolders')}</label></div>
      <div class="list">
        {#each folders.filter((f) => !known.has(f.toLowerCase())) as f}<label class="check"><input type="checkbox" checked onchange={() => flip(f)} /><span class="cut grow">{f}</span><span class="muted">{tr('nicht in der Bibliothek', 'not in the library')}</span></label>{/each}
        {#each listed.slice(0, 400) as { node, depth } (node.path)}<label class="check" title={node.path} style:padding-left="{depth * 16 + 8}px"><input type="checkbox" checked={has(node.path)} onchange={() => flip(node.path)} /><span class="cut grow">{node.name}</span><span class="faint">{num(node.total_count)}</span></label>{/each}
      </div>
    </fieldset>
  </form>
  {#snippet footer()}
    <button class="btn" onclick={close}>{tr('Abbrechen', 'Cancel')}</button>
    <button class="btn" onclick={() => save(true)}>{tr('Speichern und Diashow starten', 'Save and start slideshow')}</button>
    <button class="btn primary" form="group">{tr('Speichern', 'Save')}</button>
  {/snippet}
</Modal>

<style>
  .two { display: grid; grid-template-columns: 1fr 200px; gap: 12px; }
  .two label { display: grid; gap: 5px; }
  .colors { display: flex; gap: 8px; }
  .colors button { width: 26px; height: 26px; padding: 0; border: 0; border-radius: 50%; }
  .colors .on { outline: 2px solid var(--text); outline-offset: 2px; }
  fieldset { display: grid; gap: 10px; margin: 6px 0 0; padding: 14px 0 0; border: 0; border-top: 1px solid var(--line); }
  legend { float: left; padding: 0; font-weight: 600; }
  .list { max-height: 210px; overflow: auto; border: 1px solid var(--line); border-radius: 6px; }
  .list label { padding: 2px 10px 2px 8px; }
  .list label:hover { background: var(--raised); }
</style>
