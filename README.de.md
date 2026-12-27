# GalleryAura (inoffiziell)

*[English version](README.md)*

**Eine Fotogalerie für Windows, die mit deinen vorhandenen Ordnern arbeitet.** Fotos per Tastendruck sortieren, Diashows über anderen Fenstern schweben lassen, zu Hause alles am Handy ansehen und die Lieblingsbilder auf einen digitalen Bilderrahmen bringen.

Deine Fotos bleiben, wo sie sind. Kein Import, kein Konto, keine Cloud.

GalleryAura ist ein inoffizielles, privates Projekt. Es stammt nicht von Aura, dem Hersteller der Rahmen, und ist dort weder freigegeben noch unterstützt.

**[Für Windows herunterladen](../../releases/latest)** · [Erweiterung schreiben](docs/extensions.md) (Englisch) · [Fotos auf einen Aura-Rahmen bringen](docs/aura.md) (Englisch)

![Die Galerie mit Gruppen links, Fotos in der Mitte und drei ausgewählten Fotos](docs/images/gallery.webp)

## Warum es das gibt

Angefangen hat es als mein privates Werkzeug: Fotos verwalten, sortieren, anzeigen und zu Hause am Handy ansehen. Dann wollte ich dieselben Fotos auf einem digitalen Rahmen von Aura haben, direkt aus meiner Galerie. Das wurde der spannende Teil. Also habe ich aufgeschrieben, was ich herausgefunden habe, und den Rest so gebaut, dass auch andere etwas davon haben.

## Was du damit machen kannst

### Sortieren, ohne zur Maus zu greifen

Gib einer Gruppe eine Ziffer. Ab dann legt `Strg+1` die ausgewählten Fotos hinein, und noch einmal gedrückt nimmt es sie wieder heraus. `Alt+1` verschiebt die Dateien selbst in einen Ordner deiner Wahl. Ein Foto kann in mehreren Gruppen sein, ohne kopiert zu werden, und *Unsortiert* zeigt immer, was noch übrig ist.

### Diashows, die im Vordergrund bleiben

Drück `P`, und die Fotos, die du gerade ansiehst, laufen in einem kleinen Fenster über Browser, Spiel oder Tabelle. Du kannst beliebig viele davon öffnen. Jedes merkt sich seinen Platz, und nach einem Neustart holst du alle zusammen zurück.

![Ein Diashow-Fenster schwebt über anderen Fotos](docs/images/slideshow.webp)

### Fotos am Handy ansehen

Handyzugriff einschalten, QR-Code scannen, fertig. Eine App brauchst du nicht. Das Handy kann nur ansehen und nichts ändern, und alles bleibt in deinem Heimnetz.

![Drei Handyansichten: Ordner, alle Fotos und ein einzelnes Foto](docs/images/phone.webp)

### Einen digitalen Bilderrahmen füllen

Foto auf das Format des Rahmens zuschneiden, Bildunterschrift dazu, senden. Du siehst, was auf dem Rahmen läuft, was ausgeblendet ist und welche der Fotos auf deinem PC liegen. In der Demo mit zwei Beispielrahmen kannst du alles ausprobieren, auch ohne einen zu besitzen.

Aura bietet keine offizielle Schnittstelle für solche Programme. Was geht, was erlaubt ist und was ich empfehle, steht unter [Fotos auf einen Aura-Rahmen bringen](docs/aura.md).

![Die Rahmenansicht mit aktuellem Foto, Bedienung und allen Fotos auf dem Rahmen](docs/images/frame.webp)

### Ausprobieren ohne Angst

- Deine Dateien sind von Anfang an geschützt. Verschieben, Umbenennen und Löschen geht erst, wenn du es freigibst.
- Gelöschte Dateien landen im Windows-Papierkorb.
- `Strg+Z` nimmt Verschieben und Umbenennen zurück.
- Heißen zwei Dateien gleich, siehst du beide nebeneinander und entscheidest.
- Gruppen und Favoriten werden automatisch gesichert.

Dazu kommen: bis zu vier Fotos nebeneinander vergleichen, doppelte und ähnliche Bilder finden, Tabs, hell und dunkel, Deutsch und Englisch. Alle Tasten stehen unter *Einstellungen > Tastenkürzel*.

## Installieren

Du brauchst Windows 10 oder 11 (64 Bit), aber keine Administratorrechte.

1. `GalleryAura-Setup.exe` [herunterladen](../../releases/latest).
2. Doppelklick. Windows meldet vielleicht *„Der Computer wurde durch Windows geschützt“*, weil ich kein Zertifikat gekauft habe. Dann auf *Weitere Informationen* und *Trotzdem ausführen*. Zum Vergleichen stehen die Prüfsummen auf der Downloadseite.
3. Fotoordner auswählen. Das war es.

Der erste Start kann eine halbe Minute dauern, solange der Virenscanner prüft.

**Lieber nichts installieren?** `GalleryAura-Portable.exe` ist eine einzelne Datei, die du einfach startest, auch vom USB-Stick. Die Datenbank liegt trotzdem in deinem Windows-Profil (`%APPDATA%\GalleryAura`) und nicht auf dem Stick.

**Umzug auf einen anderen PC?** Dort installieren, Fotos kopieren und den Ordner hinzufügen. Dann Gruppen und Favoriten mitnehmen: auf dem alten PC *Einstellungen > Allgemein > Jetzt sichern*, auf dem neuen *Sicherung einlesen*. Fotos werden an ihrem Pfad erkannt, sie sollten also am selben Ort liegen, zum Beispiel auf beiden unter `D:\Fotos`.

**Entfernen** geht wie bei jedem Programm unter *Windows-Einstellungen > Apps*. Deine Fotos bleiben unberührt.

## Eigene Ideen einbauen

Eine Erweiterung ist eine kleine Datei in einem Ordner. Was sie kann, steht danach im Rechtsklickmenü, für ein Foto oder für hundert. Diese hier ist vollständig:

```js
// schwarz-weiss.mjs
export default {
  name: 'Schwarzweiß-Kopie',

  async run({ photos, sharp }) {
    for (const photo of photos) {
      await sharp(photo.path).rotate().grayscale().toFile(photo.path.replace(/\.\w+$/, ' sw.jpg'));
    }
    return `${photos.length} Kopien erstellt`;
  }
};
```

1. *Einstellungen > Erweiterungen > Ordner öffnen*
2. Datei hineinlegen.
3. Rechtsklick auf ein Foto.

Kein Bauen, kein Neustart. Speicherst du die Datei neu, gilt die Änderung sofort. [Die Anleitung](docs/extensions.md) zeigt alles, was eine Erweiterung bekommt, vom Verkleinern bis zum Ändern von Gruppen.

![Das Rechtsklickmenü mit einer Erweiterung](docs/images/extension.webp)

## Gut zu wissen

- Gelesen werden JPG, PNG, WebP, GIF und BMP. HEIC, Kamera-RAW und Videos gehen noch nicht.
- Es ist eine Beta. Die Hauptfunktionen sind mit automatischen Tests unter Windows 11 geprüft. Netzlaufwerke, sehr große Sammlungen und verschiedene Handys sind noch nicht ausprobiert.
- Für den Handyzugriff muss der PC an und im selben WLAN sein. Windows fragt vielleicht einmal nach der Firewall, dann nur *private Netzwerke* erlauben. Die Verbindung ist nicht verschlüsselt, also zu Hause nutzen und nicht im Café.
- Das Programm meldet nichts nach außen. Es geht nur dann ins Internet, wenn du selbst ein Aura-Konto verbindest.
- Die Landschaften auf den Bildern sind erzeugt, hier sind also keine privaten Fotos zu sehen.

## Selbst bauen

Mit [Node.js](https://nodejs.org) ab Version 24:

```sh
npm install
npm run dev
```

Alle Befehle und der Aufbau des Codes stehen in der [englischen Fassung](README.md#build-it-yourself).

## Lizenz

[MIT](LICENSE). Nutzen, ändern, weitergeben.

Das ist ein privates Projekt ohne Verbindung zu Aura Home, Inc. „Aura“ ist deren Marke und steht hier nur, damit klar ist, welche Rahmen gemeint sind.
