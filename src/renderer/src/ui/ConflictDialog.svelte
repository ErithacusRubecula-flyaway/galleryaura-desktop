<script lang="ts">
  import type { ConflictDefaults, ConflictResolution, DiskFile, MoveConflict } from '@shared/types.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api, media } from '../lib/bridge.ts';
  import { bytes, date, num, photos, tr } from '../lib/i18n.svelte.ts';
  import { attempt, fail } from '../lib/overlay.svelte.ts';
  import { onMount } from 'svelte';
  import Modal from './Modal.svelte';

  const { check, done } = app.conflict!;
  let choice = $state<Record<number, ConflictResolution>>({});
  let touched = $state<Partial<ConflictDefaults>>({});
  let ready = $state(false);
  const exact = check.conflicts.filter((c) => c.is_exact_duplicate).length;
  onMount(() => void attempt(async () => {
    const d = await api.settings.conflictDefaults();
    choice = Object.fromEntries(check.conflicts.map((c) => [c.image_id, c.is_exact_duplicate ? d.exact : d.diff]));
    ready = true;
  }));
  const options = [
    ['skip', tr('Überspringen', 'Skip')], ['replace', tr('Ersetzen, Zieldatei in den Papierkorb', 'Replace, bin the target file')],
    ['trash_source', tr('Nicht verschieben, diese Datei in den Papierkorb', 'Do not move, bin this file')], ['rename', tr('Beide behalten', 'Keep both')]
  ] as const;
  function set(c: MoveConflict, value: ConflictDefaults['exact']) {
    choice[c.image_id] = value;
    touched[c.is_exact_duplicate ? 'exact' : 'diff'] = value;
  }
  const setAll = (value: ConflictDefaults['exact'], onlyExact = false) => check.conflicts.forEach((c) => (!onlyExact || c.is_exact_duplicate) && set(c, value));
  function go() {
    if (Object.keys(touched).length) api.settings.setConflictDefaults($state.snapshot(touched)).catch(fail);
    done(check.conflicts.map((c) => ({ image_id: c.image_id, resolution: choice[c.image_id]! })));
  }
</script>

{#snippet file(f: DiskFile, title: string, src: string)}<div class="file"><img {src} alt="" loading="lazy" /><div><span class="faint">{title}</span><strong class="cut" title={f.path}>{f.filename}</strong><span class="muted">{f.width ? `${f.width} × ${f.height} · ` : ''}{bytes(f.size_bytes)}</span><span class="muted">{date(f.mtime)}</span></div></div>{/snippet}

<Modal title={tr('Dateien gibt es im Ziel schon', 'Files already exist at the target')} width={860} close={() => done(null)}>
  <div class="stack">
    <p class="muted">{check.target_folder}<br />{tr(`${photos(check.ready.length)} ohne Konflikt, ${num(exact)} identisch, ${num(check.conflicts.length - exact)} mit gleichem Namen und anderem Inhalt.`, `${photos(check.ready.length)} without conflict, ${num(exact)} identical, ${num(check.conflicts.length - exact)} same name with different content.`)}</p>
    <div class="row wrap"><span>{tr('Für alle:', 'For all:')}</span>
      {#if exact}<button class="btn small" onclick={() => setAll('trash_source', true)}>{tr('Identische in den Papierkorb', 'Bin identical files')}</button>{/if}
      <button class="btn small" onclick={() => setAll('skip')}>{tr('Überspringen', 'Skip')}</button><button class="btn small" onclick={() => setAll('replace')}>{tr('Ersetzen', 'Replace')}</button><button class="btn small" onclick={() => setAll('rename')}>{tr('Beide behalten', 'Keep both')}</button>
    </div>
    {#each check.conflicts as c (c.image_id)}
      <div class="conflict">
        {@render file(c.source, tr('Diese Datei', 'This file'), media.thumb({ id: c.image_id }))}
        {@render file(c.target, tr('Im Zielordner', 'At the target'), c.target.id ? media.thumb({ id: c.target.id }) : media.disk(c.target.path))}
        <div class="stack" style="gap:6px"><span class={{ same: c.is_exact_duplicate }}>{c.is_exact_duplicate ? tr('Identischer Inhalt', 'Identical content') : tr('Anderer Inhalt', 'Different content')}</span>
          <select class="field" value={choice[c.image_id]} onchange={(e) => set(c, e.currentTarget.value as ConflictDefaults['exact'])} aria-label={tr(`Aktion für ${c.source.filename}`, `Action for ${c.source.filename}`)}>{#each options as [v, l]}<option value={v}>{l}</option>{/each}</select></div>
      </div>
    {/each}
  </div>
  {#snippet footer()}<button class="btn" onclick={() => done(null)}>{tr('Abbrechen', 'Cancel')}</button><button class="btn primary" data-focus disabled={!ready} onclick={go}>{tr('Ausführen', 'Apply')}</button>{/snippet}
</Modal>

<style>
  .conflict { display: grid; grid-template-columns: 1fr 1fr 230px; align-items: center; gap: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
  .file { display: flex; gap: 10px; min-width: 0; }
  .file div { display: grid; align-content: center; min-width: 0; font-size: 12px; }
  img { flex: none; width: 92px; height: 70px; border-radius: 5px; background: var(--raised); object-fit: cover; }
  .same { color: var(--ok); font-weight: 600; }
</style>
