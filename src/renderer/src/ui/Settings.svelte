<script lang="ts">
  import { ClipboardCopy, FolderOpen, RefreshCw, Trash2 } from '@lucide/svelte';
  import type { AuraPreferences, ConflictDefaults, QuickTargets, Root } from '@shared/types.ts';
  import { onMount } from 'svelte';
  import { addFolder, removeRoot, setSafe } from '../lib/actions.ts';
  import { app, type Panel } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { date, foreign, i18n, num, photos, tr } from '../lib/i18n.svelte.ts';
  import { run } from '../lib/menus.ts';
  import { attempt, overlay } from '../lib/overlay.svelte.ts';
  import Modal from './Modal.svelte';

  const panels = $derived([['general', tr('Allgemein', 'General')], ['folders', tr('Ordner', 'Folders')], ['phone', tr('Handy', 'Phone')], ['frames', tr('Bilderrahmen', 'Photo frames')], ['extensions', tr('Erweiterungen', 'Extensions')], ['shortcuts', tr('Tastenkürzel', 'Shortcuts')]] as [Panel, string][]);
  let roots = $state.raw<Root[]>([]);
  let defaults = $state.raw<ConflictDefaults | null>(null);
  let about = $state.raw<{ version: string; dataDir: string; electron: string } | null>(null);
  let empties = $state.raw<string[] | null>(null);
  $effect(() => { void app.stats; void attempt(async () => (roots = await api.library.roots())); });
  onMount(() => void attempt(async () => { [defaults, about] = await Promise.all([api.settings.conflictDefaults(), api.desktop.appInfo()]); }));

  const backup = () => run(async () => {
    const { path } = await api.backup.save();
    overlay.toast(tr(`Gesichert: ${path}`, `Saved: ${path}`));
  });
  const restore = () => run(async () => {
    const path = await api.desktop.pickFile('backup');
    if (!path) return;
    const r = await api.backup.importPayload(await api.desktop.readBackupFile(path));
    overlay.toast(tr(`Übernommen: ${r.collections} Gruppen, ${r.links} Zuordnungen, ${r.favorites} Favoriten`, `Imported: ${r.collections} groups, ${r.links} assignments, ${r.favorites} favourites`));
  });
  const legacy = () => run(async () => {
    const path = await api.desktop.pickFile('legacy-db');
    if (!path) return;
    const r = await api.backup.importLegacyDb(path);
    overlay.toast(tr(`Übernommen: ${r.roots} Ordner, ${r.images} Bilder, ${r.collections} Gruppen, ${r.favorites} Favoriten. Rahmen-Anmeldung, offene Uploads und Tabs bitte neu einrichten.`, `Imported: ${r.roots} folders, ${r.images} photos, ${r.collections} groups, ${r.favorites} favourites. Please set up frame sign-in, open uploads and tabs again.`));
  });
  const phone = (work: () => Promise<typeof app.mobile>) => run(async () => (app.mobile = await work()));
  const target = (d: keyof QuickTargets, clear = false) => run(async () => {
    const folder = clear ? null : await api.desktop.pickFolder(tr(`Zielordner für Alt+${d}`, `Target folder for Alt+${d}`));
    if (clear || folder) app.targets = await api.settings.setQuickTarget(d, folder);
  });
  const pref = (patch: Partial<AuraPreferences>) => run(async () => { await api.aura.setPreferences(patch); await app.loadFrames(); });
  const direct = (on: boolean) => run(async () => { app.aura = await api.aura.setDirectEnabled(on); await app.loadFrames(); });
  const copy = (text: string) => run(async () => { await navigator.clipboard.writeText(text); overlay.toast(tr('Kopiert', 'Copied')); });

  const keys = $derived([
    [tr('Ansicht', 'Browse'), [[tr('Strg+T, Strg+W', 'Ctrl+T, Ctrl+W'), tr('Tab öffnen, schließen', 'Open, close tab')], [tr('Strg+Tab', 'Ctrl+Tab'), tr('Nächster Tab, mit Umschalt der vorherige', 'Next tab, with Shift the previous')], [tr('Strg+F', 'Ctrl+F'), tr('Suchen', 'Search')], ['F, F11', tr('Vollbild', 'Full screen')], ['P', tr('Aktuelle Ansicht als Diashow-Fenster', 'Current view as slideshow window')], ['Esc', tr('Zurück, Auswahl aufheben', 'Back, clear selection')]]],
    [tr('Sortieren', 'Sort'), [[tr('Strg+1 bis 9, 0', 'Ctrl+1 to 9, 0'), tr('Auswahl in Gruppe legen oder herausnehmen, ohne Auswahl Gruppe öffnen', 'Add selection to group or take it out, without selection open the group')], [tr('Alt+1 bis 9', 'Alt+1 to 9'), tr('In den Zielordner verschieben', 'Move to target folder')], [tr('Strg+A', 'Ctrl+A'), tr('Alles auswählen', 'Select all')], [tr('Umschalt+Klick', 'Shift+click'), tr('Bereich auswählen', 'Select range')], ['C', tr('2 bis 4 Bilder vergleichen', 'Compare 2 to 4 photos')], ['F2', tr('Umbenennen', 'Rename')], [tr('Entf', 'Del'), tr('In den Papierkorb', 'Move to recycle bin')], [tr('Strg+Z', 'Ctrl+Z'), tr('Verschieben oder Umbenennen rückgängig', 'Undo move or rename')], [tr('Strg+C', 'Ctrl+C'), tr('Dateien kopieren', 'Copy files')], ['A', tr('An den Rahmen senden oder zurückholen', 'Send to frame or take back')], [tr('Umschalt+A', 'Shift+A'), tr('Sofort auf dem Rahmen zeigen', 'Show on the frame now')]]],
    [tr('Großansicht', 'Viewer'), [['← →', tr('Blättern, auch Mausrad und Leertaste', 'Browse, also scroll wheel and space')], [tr('Pos1, Ende', 'Home, End'), tr('Erstes, letztes Bild', 'First, last photo')], ['Z', tr('Zufälliges Bild', 'Random photo')], [tr('Strg+Mausrad, + −', 'Ctrl+scroll, + −'), tr('Zoomen', 'Zoom')], ['1, 0', tr('Originalgröße, einpassen', 'Actual size, fit')], ['R, L', tr('Ansicht drehen', 'Rotate view')], ['V', tr('Favorit', 'Favourite')], ['I', 'Info'], ['H', tr('Nur das Bild zeigen', 'Photo only')]]]
  ] as [string, [string, string][]][]);
</script>

<Modal title={tr('Einstellungen', 'Settings')} width={820} close={() => (app.settings = null)}>
  <div class="layout">
    <div class="tabs" role="tablist">{#each panels as [id, label]}<button role="tab" aria-selected={app.settings === id} class={{ on: app.settings === id }} onclick={() => (app.settings = id)}>{label}</button>{/each}</div>
    <div class="panel" role="tabpanel">
      {#if app.settings === 'general'}
        <section class="set"><span>{tr('Sprache', 'Language')}</span><div class="seg"><button class={{ on: i18n.lang === 'de' }} onclick={() => app.setUi('lang', 'de')}>Deutsch</button><button class={{ on: i18n.lang === 'en' }} onclick={() => app.setUi('lang', 'en')}>English</button></div></section>
        <section class="set"><span>{tr('Darstellung', 'Appearance')}</span><div class="seg">{#each [['system', tr('Wie Windows', 'Like Windows')], ['light', tr('Hell', 'Light')], ['dark', tr('Dunkel', 'Dark')]] as [v, l]}<button class={{ on: app.theme === v }} onclick={() => app.setUi('theme', v!)}>{l}</button>{/each}</div></section>
        <section class="set"><span>{tr('Dateien schützen', 'Protect files')}<small>{tr('Sperrt Verschieben, Umbenennen und Löschen von Dateien und das Löschen in der Rahmenansicht.', 'Blocks moving, renaming and deleting files, and deleting in the frame view.')}</small></span><input type="checkbox" checked={app.safe} onchange={(e) => setSafe(e.currentTarget.checked)} aria-label={tr('Dateien schützen', 'Protect files')} /></section>
        {#if defaults}
          {#each [['exact', tr('Vorgabe bei identischer Datei im Ziel', 'Default for an identical file at the target')], ['diff', tr('Vorgabe bei gleichem Namen, anderem Inhalt', 'Default for same name, different content')]] as [k, l]}
            <section class="set"><span>{l}</span><select class="field" value={defaults[k as 'exact']} aria-label={l} onchange={(e) => { const v = e.currentTarget.value; run(async () => (defaults = await api.settings.setConflictDefaults({ [k!]: v }))); }}><option value="skip">{tr('Überspringen', 'Skip')}</option><option value="replace">{tr('Ersetzen', 'Replace')}</option><option value="trash_source">{tr('Quelle in den Papierkorb', 'Bin the source')}</option><option value="rename">{tr('Beide behalten', 'Keep both')}</option></select></section>
          {/each}
        {/if}
        <h3>{tr('Sicherung', 'Backup')}</h3>
        <p class="muted">{tr('Gruppen und Favoriten werden jeden Tag beim Start gesichert.', 'Groups and favourites are backed up at start every day.')}</p>
        <div class="row wrap"><button class="btn" onclick={backup}>{tr('Jetzt sichern', 'Back up now')}</button><button class="btn" onclick={restore}>{tr('Sicherung einlesen', 'Import backup')}</button><button class="btn" onclick={() => run(() => api.desktop.openBackupFolder())}>{tr('Ordner öffnen', 'Open folder')}</button><button class="btn" onclick={legacy}>{tr('Aus Version 2 übernehmen', 'Import from version 2')}</button></div>
        {#if app.stats}<p class="muted">{photos(app.stats.total_images)} · {num(app.stats.total_favorites)} {tr('Favoriten', 'favourites')} · {num(app.stats.total_collections)} {tr(app.stats.total_collections === 1 ? 'Gruppe' : 'Gruppen', app.stats.total_collections === 1 ? 'group' : 'groups')} · {num(app.stats.total_roots)} {tr('Ordner', 'folders')}</p>{/if}
        {#if about}<p class="faint small sel">Version {about.version} · Electron {about.electron}<br />{about.dataDir}</p>{/if}

      {:else if app.settings === 'folders'}
        <div class="row"><button class="btn primary" onclick={() => addFolder()}>{tr('Ordner hinzufügen', 'Add folder')}</button><button class="btn" onclick={() => run(() => api.scan.start())}><RefreshCw size={14} />{tr('Alle neu einlesen', 'Scan all again')}</button></div>
        {#each roots as r (r.id)}
          <section class="set"><span class="cut" title={r.path}>{r.path}<small>{photos(r.image_count)}, {r.last_scanned_at ? tr(`eingelesen ${date(r.last_scanned_at)}`, `scanned ${date(r.last_scanned_at)}`) : tr('noch nicht eingelesen', 'not scanned yet')}</small></span>
            <button class="icon" onclick={() => run(() => api.scan.start([r.id]))} aria-label={tr('Neu einlesen', 'Scan again')} title={tr('Neu einlesen', 'Scan again')}><RefreshCw size={16} /></button><button class="btn small danger" onclick={() => removeRoot(r.id, r.label)}>{tr('Entfernen', 'Remove')}</button></section>
        {:else}<p class="muted">{tr('Noch keine Ordner.', 'No folders yet.')}</p>{/each}
        <h3>{tr('Schnellziele', 'Quick targets')}</h3>
        <p class="muted">{tr('Alt+Ziffer verschiebt die Auswahl oder das gezeigte Bild direkt in diesen Ordner.', 'Alt+digit moves the selection or the shown photo straight to this folder.')}</p>
        {#each ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as d}
          {const path = $derived(app.targets[d as '1'])}
          <div class="row"><kbd>Alt+{d}</kbd><span class={['grow', 'cut', { faint: !path }]} title={path}>{path ?? tr('frei', 'free')}</span><button class="btn small" onclick={() => target(d as '1')}>{path ? tr('Ändern', 'Change') : tr('Festlegen', 'Set')}</button>{#if path}<button class="icon small" onclick={() => target(d as '1', true)} aria-label={tr('Leeren', 'Clear')} title={tr('Leeren', 'Clear')}><Trash2 size={14} /></button>{/if}</div>
        {/each}
        <h3>{tr('Leere Ordner', 'Empty folders')}</h3>
        <div><button class="btn small" onclick={() => run(async () => (empties = await api.files.emptyFolders()))}>{tr('Leere Ordner suchen', 'Find empty folders')}</button></div>
        {#if empties}{#each empties as e}<div class="row"><span class="grow cut" title={e}>{e}</span><button class="icon small" onclick={() => run(() => api.desktop.revealFolder(e))} aria-label={tr('Im Explorer öffnen', 'Open in Explorer')} title={tr('Im Explorer öffnen', 'Open in Explorer')}><FolderOpen size={14} /></button><button class="icon small" onclick={() => run(async () => { await api.files.trashFolder(e, true); empties = await api.files.emptyFolders(); })} aria-label={tr('In den Papierkorb', 'Move to recycle bin')} title={tr('In den Papierkorb', 'Move to recycle bin')}><Trash2 size={14} /></button></div>{:else}<p class="muted">{tr('Keine leeren Ordner.', 'No empty folders.')}</p>{/each}{/if}

      {:else if app.settings === 'phone' && app.mobile}
        {const m = $derived(app.mobile!)}
        <div class="row"><strong class="grow">{m.running ? tr(`An, erreichbar unter ${m.lan_ip}:${m.port}`, `On, reachable at ${m.lan_ip}:${m.port}`) : tr('Aus', 'Off')}</strong>{#if m.running}<button class="btn" onclick={() => phone(() => api.mobile.stop())}>{tr('Ausschalten', 'Turn off')}</button>{:else}<button class="btn primary" onclick={() => phone(() => api.mobile.start())}>{tr('Einschalten', 'Turn on')}</button>{/if}</div>
        {#if m.error}<p class="bad">{foreign(m.error)}</p>{/if}
        <p class="muted">{tr('Handy und PC müssen im selben WLAN sein. Das Handy kann Bilder nur ansehen, nichts ändern. Der Code gilt für ein Gerät und wird danach neu erzeugt.', 'Phone and PC must share the same Wi-Fi. The phone can only view photos and change nothing. The code works for one device and is renewed afterwards.')}</p>
        {#if m.running && m.qr_svg}
          <div class="qr"><div class="code" role="img" aria-label={tr('QR-Code zum Verbinden', 'QR code to connect')}>{@html m.qr_svg}</div>
            <div class="stack"><p>{tr('Mit der Handykamera scannen oder die Adresse öffnen:', 'Scan with the phone camera or open the address:')}</p><div class="row"><input class="field grow" readonly value={m.auth_url ?? m.url} onclick={(e) => e.currentTarget.select()} aria-label={tr('Adresse', 'Address')} /><button class="icon" onclick={() => copy(m.auth_url ?? m.url ?? '')} aria-label={tr('Kopieren', 'Copy')} title={tr('Kopieren', 'Copy')}><ClipboardCopy size={16} /></button></div><div><button class="btn small" onclick={() => phone(() => api.mobile.rotateToken())}>{tr('Neuen Code erzeugen', 'New code')}</button></div></div></div>
        {/if}
        <label class="check"><input type="checkbox" checked={m.auto_start} onchange={(e) => { const v = e.currentTarget.checked; phone(() => api.mobile.setOptions({ auto_start: v })); }} />{tr('Beim Programmstart einschalten', 'Turn on when the app starts')}</label>
        <label class="check"><input type="checkbox" checked={m.show_qr_on_start} onchange={(e) => { const v = e.currentTarget.checked; phone(() => api.mobile.setOptions({ show_qr_on_start: v })); }} />{tr('QR-Code beim Start anzeigen', 'Show the QR code at start')}</label>
        <div class="row"><h3 class="grow">{tr('Verbundene Geräte', 'Connected devices')}</h3>{#if m.devices.length}<button class="btn small" onclick={() => phone(() => api.mobile.revokeAll())}>{tr('Alle trennen', 'Disconnect all')}</button>{/if}</div>
        {#each m.devices as d (d.session_id)}<section class="set"><span>{d.label}<small>{d.ip}, {tr(`seit ${date(d.created_at)}, zuletzt ${date(d.last_seen_at)}, ${num(d.request_count)} Anfragen`, `since ${date(d.created_at)}, last ${date(d.last_seen_at)}, ${num(d.request_count)} requests`)}</small></span><button class="btn small" onclick={() => phone(() => api.mobile.revoke(d.session_id))}>{tr('Trennen', 'Disconnect')}</button></section>{:else}<p class="muted">{tr('Noch kein Gerät verbunden.', 'No device connected yet.')}</p>{/each}
        <p class="faint small">{tr(`Verbindet sich nichts, blockiert meist die Windows-Firewall: Erlaube die App dort für private Netzwerke (Port ${m.port}).`, `If nothing connects, Windows Firewall usually blocks it: allow the app there for private networks (port ${m.port}).`)}</p>

      {:else if app.settings === 'frames' && app.aura}
        {const a = $derived(app.aura!)}
        <h3>{tr('Offizielle Wege', 'Official ways')}</h3>
        <p class="muted">{tr('Funktionieren ohne Verbindung: Rechtsklick auf Bilder, dann „Bilderrahmen“. Die App legt passende Dateien für den Web-Uploader oder fertige E-Mail-Entwürfe in einen Ordner deiner Wahl.', 'Work without a connection: right-click photos, then “Photo frame”. The app puts matching files for the web uploader or ready email drafts into a folder of your choice.')}</p>
        <h3>{tr('Direkte Verbindung', 'Direct connection')}</h3>
        <section class="set"><span>{tr('Direkt mit dem Aura-Konto verbinden', 'Connect directly to the Aura account')}<small>{tr('Inoffiziell. Nutzt dieselbe Schnittstelle wie die Handy-App, ist vom Hersteller nicht freigegeben und kann jederzeit ausfallen.', 'Unofficial. Uses the same interface as the phone app, is not approved by the vendor and may stop working at any time.')}</small></span><input type="checkbox" checked={a.direct_enabled} onchange={(e) => { if (e.currentTarget.checked) { e.currentTarget.checked = false; app.settings = null; app.login = true; } else direct(false); }} aria-label={tr('Direkte Verbindung', 'Direct connection')} /></section>
        <section class="set"><span>{a.mock_mode ? tr('Demo-Modus mit zwei Beispielrahmen', 'Demo mode with two sample frames') : a.authenticated ? a.user_name || a.email : tr('Nicht angemeldet', 'Not signed in')}{#if a.session_expired}<small class="bad">{tr('Anmeldung abgelaufen', 'Session expired')}</small>{/if}</span><button class="btn small" onclick={() => { app.settings = null; app.login = true; }}>{tr('Konto', 'Account')}</button></section>
        {#if a.authenticated}
          <section class="set"><span>{tr('Standard-Rahmen', 'Default frame')}</span><select class="field" value={app.frame?.id} onchange={(e) => pref({ default_frame_id: e.currentTarget.value })} aria-label={tr('Standard-Rahmen', 'Default frame')}>{#each app.frames as f}<option value={f.id}>{f.name}</option>{/each}</select></section>
          <section class="set"><span>{tr('Bildqualität beim Senden', 'Photo quality when sending')}<small>{tr('Gesendet wird ein aufrecht gedrehtes JPEG in sRGB mit höchstens 9,2 MB.', 'Sends an upright JPEG in sRGB of at most 9.2 MB.')}</small></span><select class="field" value={a.preferences.upload_profile} onchange={(e) => pref({ upload_profile: e.currentTarget.value })} aria-label={tr('Bildqualität', 'Photo quality')}>{#each Object.entries(a.upload_profiles) as [k, p]}<option value={k}>{({ compact: tr('Kompakt', 'Compact'), balanced: tr('Ausgewogen', 'Balanced'), high: tr('Maximum', 'Maximum') })[k] ?? p.label}, {p.max_edge} px</option>{/each}</select></section>
          <section class="set"><span>{tr('Foto ist schon auf dem Rahmen', 'Photo is already on the frame')}</span><select class="field" value={a.preferences.duplicate_policy} onchange={(e) => pref({ duplicate_policy: e.currentTarget.value })} aria-label={tr('Verhalten bei vorhandenen Fotos', 'Handling of existing photos')}><option value="skip">{tr('Überspringen', 'Skip')}</option><option value="reselect">{tr('Wieder einblenden', 'Show again')}</option><option value="reupload">{tr('Neu hochladen', 'Upload again')}</option></select></section>
        {/if}

      {:else if app.settings === 'extensions'}
        <p class="muted">{tr('Eine Erweiterung ist eine einzelne .mjs-Datei. Sie erscheint im Rechtsklick-Menü der Bilder, sobald sie im Ordner liegt.', 'An extension is a single .mjs file. It shows up in the right-click menu of your photos as soon as it is in the folder.')}</p>
        <div class="row"><button class="btn primary" onclick={() => run(() => api.extensions.openFolder())}>{tr('Ordner öffnen', 'Open folder')}</button><button class="btn" onclick={() => run(async () => { await api.extensions.addExample(); await app.loadExtensions(); })}>{tr('Beispiel hinzufügen', 'Add the example')}</button></div>
        {#each app.extensions as e (e.file)}<section class="set"><span>{e.name}<small class={{ bad: e.error }}>{e.error ?? e.file}</small></span></section>{/each}
        <p class="faint small">{tr('Erweiterungen laufen mit deinen Rechten und können Dateien ändern, auch wenn der Schreibschutz an ist. Nimm nur solche, denen du vertraust.', 'Extensions run with your rights and can change files even while protection is on. Only use ones you trust.')}</p>

      {:else if app.settings === 'shortcuts'}
        {#each keys as [title, list]}<h3>{title}</h3><dl>{#each list as [k, l]}<dt><kbd>{k}</kbd></dt><dd>{l}</dd>{/each}</dl>{/each}
        <p class="muted">{tr('Bilder aus dem Fenster ziehen legt Kopien im Explorer oder in anderen Programmen ab. Mit Alt beginnt das sofort.', 'Dragging photos out of the window drops copies in Explorer or other apps. Holding Alt starts that at once.')}</p>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .layout { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 26px; min-height: 480px; }
  .tabs { display: grid; align-content: start; gap: 2px; }
  .tabs button { height: 32px; padding: 0 10px; border: 0; border-radius: 6px; background: none; text-align: left; }
  .tabs button:hover { background: var(--raised); }
  .tabs .on { background: var(--accent-soft); color: var(--accent-text); font-weight: 600; }
  .panel { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 12px; min-width: 0; }
  .panel > h3 { margin-top: 10px; }
  .set { display: flex; align-items: center; gap: 14px; min-height: 34px; }
  .set > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  small { display: block; color: var(--muted); font-size: 12px; }
  .qr { display: grid; grid-template-columns: 180px 1fr; align-items: center; gap: 20px; }
  .code { padding: 10px; border-radius: 8px; background: #fff; }
  .code :global(svg) { display: block; width: 100%; height: auto; }
  .bad { color: var(--danger); }
  .sel { user-select: text; overflow-wrap: anywhere; }
  dl { display: grid; grid-template-columns: 170px 1fr; gap: 6px 12px; margin: 0; }
  dd { margin: 0; }
</style>
