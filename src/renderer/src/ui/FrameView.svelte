<script lang="ts">
  import { ChevronLeft, ChevronRight, Eye, EyeOff, Link2, MessageSquare, MonitorPlay, RefreshCw, RotateCw, Settings2, Shuffle, Star, Trash2, Volume2 } from '@lucide/svelte';
  import type { AuraAsset, AuraFrame, FrameSettingsPatch } from '@shared/types.ts';
  import { SvelteSet } from 'svelte/reactivity';
  import { onMount } from 'svelte';
  import { unlocked } from '../lib/actions.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api, on } from '../lib/bridge.ts';
  import { amount, asleep, asset, frameRatio, INTERVALS, text } from '../lib/frames.ts';
  import { num, photos, tr } from '../lib/i18n.svelte.ts';
  import { attempt, overlay } from '../lib/overlay.svelte.ts';

  type User = { id?: string; name?: string };
  type Activity = { id: string; message?: string; type?: string; created_at?: string; user?: User; comments?: { user?: User; content?: string }[] };
  type Filter = 'selected' | 'excluded' | 'all' | 'activity';

  const id = $derived(app.tab.frame_id!);
  const frame = $derived(app.frames.find((f) => f.id === id));
  const now = $derived(asset(frame));
  let items = $state.raw<AuraAsset[]>([]);
  let counts = $state.raw({ selected: 0, excluded: 0, all: 0 });
  let activities = $state.raw<Activity[]>([]);
  let filter = $state<Filter>('selected');
  let q = $state(''), user = $state(''), shape = $state<'' | 'landscape' | 'portrait' | 'square'>('');
  let busy = $state(false), saved = $state(false);
  let limit = $state(120);
  const picked = new SvelteSet<string>();
  const members = $derived((frame?.['contributors'] as User[] | undefined) ?? []);
  const day = (v: unknown) => (v ? new Date(String(v)).toLocaleDateString(tr('de-DE', 'en-GB')) : '');

  let ticket = 0;
  async function load(refresh = false) {
    const mine = ++ticket, frameId = id;
    if (!frame) return;
    if (filter === 'activity') {
      const list = await attempt(() => api.aura.activities(frameId, 50));
      if (list && mine === ticket) activities = list as Activity[];
      return;
    }
    const opts = { filter, refresh, ...(q.trim() ? { q: q.trim() } : {}), ...(user ? { user_id: user } : {}), ...(shape ? { orientation: shape } : {}) };
    const r = await attempt(() => api.aura.assets(frameId, opts));
    if (r && mine === ticket) ({ items, counts } = r);
  }
  $effect(() => {
    void [id, filter, q, user, shape, frame?.id];
    limit = 120;
    const t = setTimeout(() => void load(), q ? 220 : 0);
    return () => clearTimeout(t);
  });
  $effect(() => { void id; picked.clear(); });
  onMount(() => on('aura-changed', ({ frame_id }) => (!frame_id || frame_id === id) && void load()));

  async function act(work: () => Promise<unknown>, done?: string) {
    busy = true;
    const ok = await attempt(async () => { await work(); return true; });
    busy = false;
    if (!ok) return;
    if (done) overlay.toast(done);
    await app.loadFrames();
    await load();
  }
  const save = (patch: FrameSettingsPatch) => act(async () => { await api.aura.updateFrame(id, patch); saved = true; setTimeout(() => (saved = false), 1600); });
  const show = (a: AuraAsset) => act(() => api.aura.goto(id, { assetId: a.id, direction: 0 }), tr('Wird jetzt auf dem Rahmen gezeigt', 'Now showing on the frame'));
  const visible = (ids: string[], onFrame: boolean) => act(async () => { await (onFrame ? api.aura.showAssets(id, ids) : api.aura.hideAssets(id, ids)); picked.clear(); });
  const rotate = (a: AuraAsset) => act(() => api.aura.rotateAsset(id, a.id, ((a.rotation_cw || 0) + 90) % 360));
  async function caption(a: AuraAsset) {
    const v = await overlay.prompt(tr('Bildunterschrift', 'Caption'), { value: a.caption ?? '', label: tr('Text, leer entfernt sie', 'Text, empty removes it'), optional: true });
    if (v !== null) await act(() => api.aura.setCaption(id, a.id, v));
  }
  async function redate(a: AuraAsset) {
    const v = await overlay.prompt(tr('Aufnahmedatum', 'Date taken'), { value: (a.taken_at ?? '').slice(0, 10), label: tr('Datum', 'Date'), type: 'date' });
    if (v) await act(() => api.aura.setTakenAt(id, a.id, v));
  }
  async function remove(ids: string[]) {
    if (!unlocked()) return;
    if (await overlay.confirm(tr('Vom Rahmen entfernen?', 'Remove from the frame?'), tr(`${photos(ids.length)} werden dauerhaft vom Rahmen gelöscht. Deine Dateien auf dem PC bleiben.`, `${photos(ids.length)} will be permanently deleted from the frame. Your files on this PC stay.`), tr('Entfernen', 'Remove'), true)) await act(async () => { await api.aura.removeAssets(id, ids); picked.clear(); });
  }
  async function comment(form: HTMLFormElement, activity: Activity) {
    const input = form.elements.namedItem('text') as HTMLInputElement;
    if (!input.value.trim()) return;
    await act(() => api.aura.comment(activity.id, input.value.trim()));
    input.value = '';
  }
  const night = (f: AuraFrame) => asleep(f);
</script>

{#if !app.aura?.authenticated}
  <div class="empty full"><p>{tr('Verbinde ein Konto oder probiere die Demo mit zwei Beispielrahmen.', 'Connect an account or try the demo with two sample frames.')}</p><button class="btn primary" onclick={() => (app.login = true)}>{tr('Rahmen verbinden', 'Connect frame')}</button></div>
{:else if !frame}
  <div class="empty full"><p>{tr('Dieser Rahmen ist im Konto nicht vorhanden.', 'This frame is not in the account.')}</p><button class="btn" onclick={() => app.loadFrames(true)}>{tr('Neu laden', 'Reload')}</button></div>
{:else}
  {const ratio = $derived(frameRatio(frame))}
  <div class="page">
    {#if app.aura.session_expired}<div class="note"><span class="grow">{tr('Die Anmeldung ist abgelaufen. Du siehst den letzten bekannten Stand.', 'Your sign-in has expired. You see the last known state.')}</span><button class="btn small" onclick={() => (app.login = true)}>{tr('Neu anmelden', 'Sign in again')}</button></div>
    {:else if app.aura.mock_mode}<div class="note"><span class="grow">{tr('Demo: Alles funktioniert wie mit echtem Rahmen, es wird aber nichts gesendet.', 'Demo: everything works like a real frame, but nothing is sent.')}</span><button class="btn small" onclick={() => (app.login = true)}>{tr('Echten Rahmen verbinden', 'Connect a real frame')}</button></div>{/if}
    {#if night(frame)}<div class="note"><span class="grow">{tr(`Der Rahmen schläft bis ${text(frame, 'scheduled_display_on_at')} Uhr.`, `The frame sleeps until ${text(frame, 'scheduled_display_on_at')}.`)}</span><button class="btn small" onclick={() => (app.cockpit = id)}>{tr('Zeitplan ändern', 'Change schedule')}</button></div>{/if}

    <section class="now">
      <div class="device" style:aspect-ratio={ratio.ratio} style={ratio.ratio > 1 ? 'width:340px' : 'height:300px'}>{#if now?.full_url || now?.thumb_url}<img src={now.full_url ?? now.thumb_url} alt={now.caption || now.original_file_name || ''} style:transform="rotate({now.rotation_cw || 0}deg)" />{/if}</div>
      <div class="panel">
        <div class="row"><h2 class="cut">{now?.caption || now?.original_file_name || tr('Kein Foto', 'No photo')}</h2>{#if saved}<span class="ok" role="status">{tr('Gespeichert', 'Saved')}</span>{/if}</div>
        <p class="muted">{[day(now?.taken_at), (now?.['user'] as User | undefined)?.name, ratio.label, text(frame, 'wifi_network'), photos(amount(frame, 'num_assets', 0))].filter(Boolean).join(' · ')}</p>
        <div class="row wrap">
          <button class="btn" disabled={busy} onclick={() => act(() => api.aura.goto(id, { direction: -1 }))}><ChevronLeft size={16} />{tr('Zurück', 'Previous')}</button>
          <button class="btn" disabled={busy} onclick={() => act(() => api.aura.goto(id, { direction: 1 }))}>{tr('Weiter', 'Next')}<ChevronRight size={16} /></button>
          {#if now}
            <button class="icon" disabled={busy} onclick={() => rotate(now)} title={tr('Um 90° drehen', 'Rotate 90°')} aria-label={tr('Um 90° drehen', 'Rotate 90°')}><RotateCw size={17} /></button>
            <button class="icon" disabled={busy} onclick={() => caption(now)} title={tr('Bildunterschrift', 'Caption')} aria-label={tr('Bildunterschrift', 'Caption')}><MessageSquare size={17} /></button>
            <button class="icon" disabled={busy} onclick={() => visible([now.id], false)} title={tr('Dieses Foto ausblenden', 'Hide this photo')} aria-label={tr('Dieses Foto ausblenden', 'Hide this photo')}><EyeOff size={17} /></button>
          {/if}
          <button class="icon" disabled={busy} onclick={() => act(() => api.aura.replay(id, true))} title={tr('Video mit Ton abspielen', 'Replay video with sound')} aria-label={tr('Video mit Ton abspielen', 'Replay video with sound')}><Volume2 size={17} /></button>
        </div>
        <div class="grid">
          <span>{tr('Reihenfolge', 'Order')}</span><div class="seg"><button class={{ on: frame['sort_mode'] === 'shuffle' }} disabled={busy} onclick={() => act(() => api.aura.resort(id, 'shuffle'))}><Shuffle size={13} /> {tr('Zufällig', 'Shuffled')}</button><button class={{ on: frame['sort_mode'] !== 'shuffle' }} disabled={busy} onclick={() => act(() => api.aura.resort(id, 'chronological'))}>{tr('Chronologisch', 'By date')}</button></div>
          <span>{tr('Wechsel alle', 'Change every')}</span><div class="seg">{#each INTERVALS as [s, l]}<button class={{ on: amount(frame, 'slideshow_interval', 300) === s }} disabled={busy} onclick={() => save({ slideshow_interval: s })}>{l}</button>{/each}</div>
          <label for="bright">{tr('Helligkeit', 'Brightness')}</label><div class="row"><input id="bright" type="range" min="0" max="100" value={amount(frame, 'brightness', 70)} disabled={!!frame['auto_brightness']} onchange={(e) => save({ brightness: Number(e.currentTarget.value) })} /><label class="check"><input type="checkbox" checked={!!frame['auto_brightness']} onchange={(e) => save({ auto_brightness: e.currentTarget.checked })} />{tr('automatisch', 'automatic')}</label></div>
        </div>
        <div class="row wrap">
          <button class="btn" onclick={() => (app.cockpit = id)}><Settings2 size={15} />{tr('Alle Einstellungen', 'All settings')}</button>
          <button class={['btn', { on: app.frame?.id === id }]} onclick={() => act(() => api.aura.setPreferences({ default_frame_id: id }))}><Star size={15} fill={app.frame?.id === id ? 'currentColor' : 'none'} />{app.frame?.id === id ? tr('Standard-Rahmen', 'Default frame') : tr('Als Standard festlegen', 'Make default')}</button>
          <button class="icon" disabled={busy} onclick={() => act(async () => { await app.loadFrames(true); await load(true); })} title={tr('Neu laden', 'Reload')} aria-label={tr('Neu laden', 'Reload')}><RefreshCw size={17} /></button>
        </div>
      </div>
    </section>

    <div class="row wrap tools">
      <div class="seg">{#each [['selected', tr(`Aktiv (${num(counts.selected)})`, `Active (${num(counts.selected)})`)], ['excluded', tr(`Ausgeblendet (${num(counts.excluded)})`, `Hidden (${num(counts.excluded)})`)], ['all', tr(`Alle (${num(counts.all)})`, `All (${num(counts.all)})`)], ['activity', tr('Aktivitäten', 'Activity')]] as [v, l]}<button class={{ on: filter === v }} onclick={() => { filter = v as Filter; picked.clear(); }}>{l}</button>{/each}</div>
      {#if filter !== 'activity'}
        <input class="field" style="width:190px" bind:value={q} placeholder={tr('Name, Text oder Datum', 'Name, text or date')} aria-label={tr('Fotos auf dem Rahmen suchen', 'Search photos on the frame')} />
        <select class="field" bind:value={shape} aria-label={tr('Format', 'Shape')}><option value="">{tr('Alle Formate', 'All shapes')}</option><option value="landscape">{tr('Querformat', 'Landscape')}</option><option value="portrait">{tr('Hochformat', 'Portrait')}</option><option value="square">{tr('Quadratisch', 'Square')}</option></select>
        {#if members.length > 1}<select class="field" bind:value={user} aria-label={tr('Mitglied', 'Member')}><option value="">{tr('Alle Mitglieder', 'All members')}</option>{#each members as m}<option value={m.id}>{m.name}</option>{/each}</select>{/if}
        <span class="grow"></span>
        <button class="btn" disabled={busy} title={tr('Ordnet Fotos auf dem Rahmen den Dateien auf diesem PC zu', 'Matches photos on the frame with files on this PC')} onclick={() => act(async () => { const r = await api.aura.reconcile(id); overlay.toast(tr(`${r.matched} von ${r.remote_total} Fotos auf diesem PC gefunden`, `${r.matched} of ${r.remote_total} photos found on this PC`)); })}><Link2 size={15} />{tr('Mit PC abgleichen', 'Match with PC')}</button>
      {/if}
    </div>
    {#if picked.size}<div class="note"><strong class="grow">{tr(`${num(picked.size)} ausgewählt`, `${num(picked.size)} selected`)}</strong><button class="btn small" onclick={() => visible([...picked], true)}>{tr('Einblenden', 'Show')}</button><button class="btn small" onclick={() => visible([...picked], false)}>{tr('Ausblenden', 'Hide')}</button><button class="btn small danger" onclick={() => remove([...picked])}>{tr('Vom Rahmen entfernen', 'Remove from frame')}</button><button class="btn small" onclick={() => picked.clear()}>{tr('Auswahl aufheben', 'Clear selection')}</button></div>{/if}

    {#if filter === 'activity'}
      {#each activities as a (a.id)}
        <article><p><strong>{a.user?.name}</strong> {a.message || a.type} <span class="faint">{day(a.created_at)}</span></p>
          {#each a.comments ?? [] as c}<p class="reply"><strong>{c.user?.name}</strong> {c.content}</p>{/each}
          <form class="row" onsubmit={(e) => { e.preventDefault(); void comment(e.currentTarget, a); }}><input class="field grow" name="text" placeholder={tr('Kommentar schreiben', 'Write a comment')} aria-label={tr('Kommentar', 'Comment')} autocomplete="off" /><button class="btn" disabled={busy}>{tr('Senden', 'Send')}</button></form></article>
      {:else}<p class="empty">{tr('Noch keine Aktivitäten.', 'No activity yet.')}</p>{/each}
    {:else}
      <div class="photos">
        {#each items.slice(0, limit) as a (a.id)}
          <div class={['card', { on: picked.has(a.id), off: !a.selected }]}>
            <button class="pic" ondblclick={() => show(a)} onclick={() => (picked.delete(a.id) ? 0 : picked.add(a.id))} aria-pressed={picked.has(a.id)} aria-label={tr(`${a.original_file_name ?? 'Foto'} auswählen, Doppelklick zeigt es`, `Select ${a.original_file_name ?? 'photo'}, double-click shows it`)}>{#if a.thumb_url}<img src={a.thumb_url} alt="" loading="lazy" draggable="false" style:transform="rotate({a.rotation_cw || 0}deg)" />{/if}</button>
            <div class="badges">{#if now?.id === a.id}<b>{tr('Läuft', 'Showing')}</b>{/if}{#if !a.selected}<b class="dim">{tr('Ausgeblendet', 'Hidden')}</b>{/if}{#if a.local_image_id}<b class="dim">{tr('Auf dem PC', 'On this PC')}</b>{/if}</div>
            <strong class="cut" title={a.original_file_name}>{a.caption || a.original_file_name || tr('Ohne Namen', 'Untitled')}</strong>
            <span class="muted cut">{[day(a.taken_at), (a['user'] as User | undefined)?.name].filter(Boolean).join(' · ')}</span>
            <div class="acts">
              <button class="icon small" onclick={() => show(a)} title={tr('Jetzt zeigen', 'Show now')} aria-label={tr('Jetzt zeigen', 'Show now')}><MonitorPlay size={15} /></button>
              <button class="icon small" onclick={() => visible([a.id], !a.selected)} title={a.selected ? tr('Ausblenden', 'Hide') : tr('Einblenden', 'Show again')} aria-label={a.selected ? tr('Ausblenden', 'Hide') : tr('Einblenden', 'Show again')}>{#if a.selected}<EyeOff size={15} />{:else}<Eye size={15} />{/if}</button>
              <button class="icon small" onclick={() => rotate(a)} title={tr('Um 90° drehen', 'Rotate 90°')} aria-label={tr('Um 90° drehen', 'Rotate 90°')}><RotateCw size={15} /></button>
              <button class="icon small" onclick={() => caption(a)} title={tr('Bildunterschrift', 'Caption')} aria-label={tr('Bildunterschrift', 'Caption')}><MessageSquare size={15} /></button>
              <button class="btn small" onclick={() => redate(a)}>{tr('Datum', 'Date')}</button>
              <span class="grow"></span><button class="icon small" onclick={() => remove([a.id])} title={tr('Vom Rahmen entfernen', 'Remove from frame')} aria-label={tr('Vom Rahmen entfernen', 'Remove from frame')}><Trash2 size={15} /></button>
            </div>
          </div>
        {/each}
      </div>
      {#if items.length > limit}<button class="btn" onclick={() => (limit += 120)}>{tr('Mehr anzeigen', 'Show more')}</button>{/if}
      {#if !items.length}<p class="empty">{tr('Keine Fotos in dieser Ansicht. Ziehe Bilder auf den Rahmen in der Seitenleiste, um sie zu senden.', 'No photos in this view. Drop photos on the frame in the sidebar to send them.')}</p>{/if}
    {/if}
  </div>
{/if}

<style>
  .full { height: 100%; }
  .page { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; justify-items: stretch; gap: 16px; height: 100%; padding: 20px 28px 40px; overflow: auto; }
  .note { display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 14px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--panel); }
  .now { display: flex; flex-wrap: wrap; align-items: center; gap: 20px 30px; }
  .device { flex: none; border: 12px solid #24211d; border-radius: 5px; background: #000; box-shadow: 0 0 0 1px var(--line-strong), 0 14px 30px rgb(0 0 0 / 0.35); overflow: hidden; }
  .device img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .panel { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1 1 360px; gap: 14px; min-width: 0; }
  .grid { display: grid; grid-template-columns: 110px minmax(0, 1fr); align-items: center; justify-items: start; gap: 8px 12px; }
  .grid input[type='range'] { width: 220px; }
  .seg button { display: inline-flex; align-items: center; gap: 5px; }
  .ok { color: var(--ok); font-weight: 600; }
  .tools { padding-top: 16px; border-top: 1px solid var(--line); }
  .photos { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 18px 14px; }
  .card { position: relative; display: grid; gap: 2px; min-width: 0; }
  .pic { height: 140px; margin-bottom: 5px; padding: 0; border: 0; border-radius: 6px; background: var(--raised); overflow: hidden; }
  .pic img { width: 100%; height: 100%; object-fit: cover; }
  .on .pic { outline: 3px solid var(--accent); }
  .off .pic img { opacity: 0.45; }
  .badges { position: absolute; top: 7px; left: 7px; display: flex; flex-wrap: wrap; gap: 4px; pointer-events: none; }
  .badges b { padding: 1px 7px; border-radius: 4px; background: #e8a33d; color: #1d1405; font-size: 11px; font-weight: 600; }
  .badges .dim { background: rgb(0 0 0 / 0.7); color: #fff; }
  .acts { display: flex; align-items: center; gap: 2px; }
  article { display: grid; gap: 8px; max-width: 640px; padding: 14px 0; border-bottom: 1px solid var(--line); user-select: text; }
  .reply { margin-left: 18px; }
</style>
