<script lang="ts">
  import { ClipboardCopy } from '@lucide/svelte';
  import type { FrameSettingsPatch } from '@shared/types.ts';
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { amount, text } from '../lib/frames.ts';
  import { tr } from '../lib/i18n.svelte.ts';
  import { run } from '../lib/menus.ts';
  import { attempt, overlay } from '../lib/overlay.svelte.ts';
  import Modal from './Modal.svelte';

  const id = app.cockpit!;
  const frame = $derived(app.frames.find((f) => f.id === id));
  let saved = $state(false);
  let version = $state(0);
  async function save(patch: FrameSettingsPatch) {
    const ok = await attempt(() => api.aura.updateFrame(id, patch));
    await attempt(() => app.loadFrames());
    version++; // Redraws the fields, so a refused value falls back to the real one.
    if (!ok) return;
    saved = true;
    setTimeout(() => (saved = false), 1600);
  }
  const close = () => (app.cockpit = null);
  const within = (v: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(Number(v) || lo)));
</script>

{#snippet flag(key: keyof FrameSettingsPatch, label: string, invert = false)}<label class="check"><input type="checkbox" checked={invert ? !frame![key] : !!frame![key]} onchange={(e) => save({ [key]: invert ? !e.currentTarget.checked : e.currentTarget.checked })} />{label}</label>{/snippet}

<Modal title={frame?.name ?? ''} side width={420} {close}>
  {#if frame}{#key version}
    <div class="stack">
      <h3>{tr('Wiedergabe', 'Playback')}</h3>
      {@render flag('slideshow_auto', tr('Fotos automatisch wechseln', 'Change photos automatically'))}
      <label class="set"><span>{tr('Anzeigedauer in Sekunden', 'Seconds per photo')}</span><input class="field" type="number" min="15" max="86400" value={amount(frame, 'slideshow_interval', 300)} onchange={(e) => save({ slideshow_interval: within(e.currentTarget.value, 15, 86400) })} /></label>
      <label class="set"><span>{tr('Reihenfolge', 'Order')}</span><select class="field" value={text(frame, 'sort_mode', 'shuffle') === 'shuffle' ? 'shuffle' : 'chronological'} onchange={(e) => save({ sort_mode: e.currentTarget.value })}><option value="shuffle">{tr('Zufällig', 'Shuffled')}</option><option value="chronological">{tr('Chronologisch', 'By date')}</option></select></label>
      {@render flag('live_photos_on', tr('Live-Fotos bewegen', 'Play live photos'))}
      {@render flag('portrait_pairing_off', tr('Zwei Hochformate nebeneinander zeigen', 'Pair two portrait photos'), true)}

      <h3>{tr('Darstellung', 'Look')}</h3>
      {@render flag('auto_brightness', tr('Helligkeit an den Raum anpassen', 'Adapt brightness to the room'))}
      {#each [['brightness', tr('Helligkeit', 'Brightness'), 70], ['min_brightness', tr('Mindestens', 'Minimum'), 10], ['max_brightness', tr('Höchstens', 'Maximum'), 95]] as [k, l, d]}
        <label class="set"><span>{l}</span><input type="range" min="0" max="100" value={amount(frame, k as string, d as number)} disabled={k === 'brightness' && !!frame['auto_brightness']} onchange={(e) => save({ [k as string]: Number(e.currentTarget.value) })} /><output>{amount(frame, k as string, d as number)} %</output></label>
      {/each}
      <label class="set"><span>{tr('Rand bei anderem Format', 'Border for other shapes')}</span><select class="field" value={text(frame, 'letterbox_style', 'blur')} onchange={(e) => save({ letterbox_style: e.currentTarget.value })}><option value="blur">{tr('Unscharfer Hintergrund', 'Blurred background')}</option><option value="black">{tr('Schwarz', 'Black')}</option><option value="mat">Passepartout</option></select></label>
      <label class="set"><span>{tr('Farbe des Passepartouts', 'Mat colour')}</span><select class="field" value={text(frame, 'matting_color', 'white')} onchange={(e) => save({ matting_color: e.currentTarget.value })}><option value="white">{tr('Weiß', 'White')}</option><option value="dark">{tr('Dunkel', 'Dark')}</option></select></label>

      <h3>{tr('Strom und Bedienung', 'Power and controls')}</h3>
      {@render flag('sense_motion', tr('Bei Bewegung einschalten', 'Wake on motion'))}
      {@render flag('gestures_on', tr('Gesten am Rahmen', 'Gestures on the frame'))}
      {@render flag('scheduled_display_sleep', tr('Nachts ausschalten', 'Turn off at night'))}
      <div class="row"><label class="row">{tr('An um', 'On at')}<input class="field" type="time" value={text(frame, 'scheduled_display_on_at', '07:30').slice(0, 5)} disabled={!frame['scheduled_display_sleep']} onchange={(e) => e.currentTarget.value && save({ scheduled_display_on_at: e.currentTarget.value })} /></label><label class="row">{tr('Aus um', 'Off at')}<input class="field" type="time" value={text(frame, 'scheduled_display_off_at', '23:00').slice(0, 5)} disabled={!frame['scheduled_display_sleep']} onchange={(e) => e.currentTarget.value && save({ scheduled_display_off_at: e.currentTarget.value })} /></label></div>

      <h3>{tr('Rahmen', 'Frame')}</h3>
      <form class="row" onsubmit={(e) => { e.preventDefault(); const v = (e.currentTarget.elements.namedItem('name') as HTMLInputElement).value.trim(); if (v) void save({ name: v }); }}><input class="field grow" name="name" value={frame.name} aria-label={tr('Name des Rahmens', 'Frame name')} /><button class="btn">{tr('Umbenennen', 'Rename')}</button></form>
      {@render flag('thanks_on', tr('Bei „Danke“ benachrichtigen', 'Notify me about thanks'))}
      <dl>
        <dt>E-Mail</dt><dd class="row"><span class="cut">{text(frame, 'email_address', '–')}</span>{#if frame['email_address']}<button class="icon small" onclick={() => run(async () => { await navigator.clipboard.writeText(text(frame, 'email_address')); overlay.toast(tr('Kopiert', 'Copied')); })} aria-label={tr('E-Mail-Adresse kopieren', 'Copy email address')} title={tr('Kopieren', 'Copy')}><ClipboardCopy size={14} /></button>{/if}</dd>
        <dt>{tr('WLAN', 'Wi-Fi')}</dt><dd>{text(frame, 'wifi_network', '–')}</dd>
        <dt>Firmware</dt><dd>{text(frame, 'software_version', '–')}</dd>
        <dt>{tr('Seriennummer', 'Serial number')}</dt><dd>{text(frame, 'hw_serial', '–')}</dd>
        <dt>{tr('Mitglieder', 'Members')}</dt><dd>{((frame['contributors'] as { name?: string }[] | undefined) ?? []).map((c) => c.name).join(', ') || '–'}</dd>
      </dl>
    </div>
  {/key}{/if}
  {#snippet footer()}<span class="grow muted" role="status">{saved ? tr('Gespeichert', 'Saved') : tr('Änderungen gelten sofort.', 'Changes apply at once.')}</span><button class="btn" onclick={close}>{tr('Schließen', 'Close')}</button>{/snippet}
</Modal>

<style>
  h3 { padding-top: 14px; border-top: 1px solid var(--line); }
  h3:first-child { padding-top: 0; border: 0; }
  .set { display: flex; align-items: center; gap: 10px; }
  .set span { flex: 1; }
  .set input[type='number'] { width: 100px; }
  .set input[type='range'] { width: 130px; }
  output { width: 42px; text-align: right; color: var(--muted); }
  dl { display: grid; grid-template-columns: 110px 1fr; gap: 6px 10px; margin: 0; user-select: text; }
  dt { color: var(--muted); }
  dd { min-width: 0; margin: 0; }
</style>
