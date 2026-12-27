<script lang="ts">
  import { Wallpaper } from '@lucide/svelte';
  import type { QueueJob, QueueSummary } from '@shared/types.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { num, tr } from '../lib/i18n.svelte.ts';
  import { run } from '../lib/menus.ts';
  import { attempt } from '../lib/overlay.svelte.ts';
  import Popover from './Popover.svelte';

  let jobs = $state.raw<QueueJob[]>([]);
  const q = $derived(app.queue);
  const busy = $derived((q?.pending ?? 0) + (q?.uploading ?? 0));
  const load = () => attempt(async () => { jobs = (await api.aura.queue(25)).jobs; });
  const status = (j: QueueJob) => ({ pending: tr('Wartet', 'Waiting'), uploading: `${Number(j['progress'] ?? 0)} %`, done: tr('Fertig', 'Done'), skipped: tr('Schon da', 'Already there'), error: tr('Fehler', 'Failed'), canceled: tr('Abgebrochen', 'Cancelled') })[j.status] ?? j.status;
  const act = (work: () => Promise<QueueSummary>) => run(async () => { app.queue = await work(); await load(); });
</script>

{#if app.aura?.authenticated}
  <Popover right on={busy > 0} title={tr('Gesendete Fotos', 'Sent photos')} label={busy ? tr(`${busy} senden`, `${busy} sending`) : app.aura.session_expired ? tr('Neu anmelden', 'Sign in again') : tr('Rahmen', 'Frames')}>
    {#snippet icon()}<Wallpaper size={15} />{/snippet}
    {#snippet children()}
      {#key `${q?.pending}/${q?.uploading}/${q?.done}/${q?.failed}`}{(void load(), '')}{/key}
      <div class="row"><strong class="grow">{app.aura?.mock_mode ? tr('Demo-Modus', 'Demo mode') : app.aura?.user_name || app.aura?.email}</strong><button class="btn small" onclick={() => (app.login = true)}>{tr('Konto', 'Account')}</button>{#if app.frame}<button class="btn small" onclick={() => app.openFrame(app.frame!.id)}>{tr('Rahmen öffnen', 'Open frame')}</button>{/if}</div>
      <p class="muted small">{tr(`${num(busy)} offen, ${num(q?.done ?? 0)} fertig, ${num(Number(q?.['skipped'] ?? 0))} schon da, ${num(q?.failed ?? 0)} Fehler`, `${num(busy)} open, ${num(q?.done ?? 0)} done, ${num(Number(q?.['skipped'] ?? 0))} already there, ${num(q?.failed ?? 0)} failed`)}</p>
      {#if q?.['last_error']}<p class="error small">{q['last_error']}</p>{/if}
      <ul>{#each jobs as j (j.id)}<li title={j.error ?? j.local_path}><span class="cut">{j['filename'] ?? j.local_path}</span><small class={{ bad: j.status === 'error' }}>{status(j)}</small></li>{:else}<li class="muted">{tr('Noch nichts gesendet.', 'Nothing sent yet.')}</li>{/each}</ul>
      <div class="row wrap">
        {#if q?.paused}<button class="btn small" onclick={() => act(() => api.aura.resumeQueue())}>{tr('Fortsetzen', 'Resume')}</button>{:else}<button class="btn small" disabled={!busy} onclick={() => act(() => api.aura.pauseQueue())}>{tr('Pausieren', 'Pause')}</button>{/if}
        <button class="btn small" disabled={!q?.failed} onclick={() => act(() => api.aura.retryFailed())}>{tr('Fehler wiederholen', 'Retry failed')}</button>
        <button class="btn small" disabled={!q?.pending} onclick={() => act(() => api.aura.cancelUploads())}>{tr('Abbrechen', 'Cancel')}</button>
        <button class="btn small" disabled={!jobs.length} onclick={() => act(() => api.aura.clearFinished())}>{tr('Liste leeren', 'Clear list')}</button>
      </div>
    {/snippet}
  </Popover>
{/if}

<style>
  ul { display: grid; gap: 2px; width: 390px; max-width: 100%; max-height: 260px; margin: 0; padding: 0; overflow: auto; list-style: none; }
  li { display: flex; justify-content: space-between; gap: 12px; padding: 3px 0; }
  small { flex: none; color: var(--muted); font-variant-numeric: tabular-nums; }
  .bad, .error { color: var(--danger); }
</style>
