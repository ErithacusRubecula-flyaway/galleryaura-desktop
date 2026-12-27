<script lang="ts">
  import { app } from '../lib/app.svelte.ts';
  import { api } from '../lib/bridge.ts';
  import { tr } from '../lib/i18n.svelte.ts';
  import Modal from './Modal.svelte';

  let email = $state(app.aura?.email ?? '');
  let password = $state('');
  let agreed = $state(app.aura?.direct_enabled ?? false);
  let busy = $state(false);
  let error = $state('');
  const close = () => (app.login = false);
  const signedIn = $derived(app.aura?.authenticated && !app.aura.session_expired);

  async function go(work: () => Promise<unknown>) {
    busy = true;
    error = '';
    try {
      await work();
      password = '';
      await app.loadFrames(true);
      close();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
  const login = () => {
    if (!email.trim() || !password) return void (error = tr('Bitte E-Mail und Passwort eingeben.', 'Please enter email and password.'));
    void go(async () => {
      if (!app.aura?.direct_enabled) await api.aura.setDirectEnabled(true);
      await api.aura.login(email.trim(), password);
    });
  };
  const logout = () => go(async () => {
    await api.aura.logout();
    for (const [n, tab] of app.tabs.entries()) if (tab.view === 'aura') app.tabs[n] = app.newTab();
    await app.reload();
  });
</script>

<Modal title={tr('Bilderrahmen-Konto', 'Photo frame account')} width={480} {close}>
  <div class="stack">
    {#if signedIn}
      <div class="row"><span class="grow">{app.aura?.mock_mode ? tr('Der Demo-Modus ist an. Nichts verlässt diesen PC.', 'Demo mode is on. Nothing leaves this PC.') : tr(`Angemeldet als ${app.aura?.user_name || app.aura?.email}`, `Signed in as ${app.aura?.user_name || app.aura?.email}`)}</span><button class="btn small" onclick={logout} disabled={busy}>{app.aura?.mock_mode ? tr('Demo beenden', 'Leave demo') : tr('Abmelden', 'Sign out')}</button></div>
      <hr />
    {:else}
      <div class="row"><span class="grow">{tr('Erst ausprobieren? Die Demo hat zwei Beispielrahmen und sendet nichts.', 'Want to try first? The demo has two sample frames and sends nothing.')}</span><button class="btn" onclick={() => go(() => api.aura.enableDemo())} disabled={busy}>{tr('Demo starten', 'Start demo')}</button></div>
      <hr />
    {/if}
    <h3>{signedIn ? tr('Anderes Aura-Konto verbinden', 'Connect another Aura account') : tr('Mit Aura-Konto verbinden', 'Connect an Aura account')}</h3>
    <div class="note">
      <p>{tr('Diese Verbindung ist inoffiziell. Aura hat sie nicht freigegeben, und die Nutzungsbedingungen untersagen automatisierte Zugriffe ohne Zustimmung. Sie kann ausfallen, und Aura könnte das Konto sperren.', 'This connection is unofficial. Aura has not approved it, and the terms of use forbid automated access without consent. It may stop working, and Aura could suspend the account.')}</p>
      <p>{tr('Gesendete Fotos liegen auf den Servern von Aura und sind dort für jeden abrufbar, der den Link kennt.', 'Photos you send are stored on Aura’s servers, where anyone who has the link can open them.')}</p>
      <label class="check"><input type="checkbox" bind:checked={agreed} />{tr('Verstanden, ich möchte sie trotzdem nutzen', 'Understood, I want to use it anyway')}</label>
    </div>
    <form id="login" class="stack" onsubmit={(e) => { e.preventDefault(); login(); }}>
      <label class="stack" style="gap:5px">E-Mail<input class="field" type="email" autocomplete="username" bind:value={email} disabled={!agreed} /></label>
      <label class="stack" style="gap:5px">{tr('Passwort', 'Password')}<input class="field" type="password" autocomplete="current-password" bind:value={password} disabled={!agreed} /></label>
      <p class="faint small">{tr('Das Passwort wird nicht gespeichert, nur der Zugang, verschlüsselt durch Windows.', 'The password is not stored, only the access token, encrypted by Windows.')}</p>
      {#if error}<p class="bad" role="alert">{error}</p>{/if}
    </form>
  </div>
  {#snippet footer()}<button class="btn" onclick={close}>{tr('Schließen', 'Close')}</button><button class="btn primary" form="login" disabled={!agreed || busy}>{busy ? tr('Verbinde', 'Connecting') : tr('Verbinden', 'Connect')}</button>{/snippet}
</Modal>

<style>
  hr { width: 100%; margin: 2px 0; border: 0; border-top: 1px solid var(--line); }
  .note { display: grid; gap: 8px; padding: 12px 14px; border: 1px solid var(--line-strong); border-radius: 8px; background: var(--raised); }
  .bad { color: var(--danger); }
</style>
